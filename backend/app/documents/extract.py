"""Extraction de texte, entièrement locale. Le fichier d'origine n'est pas conservé, seuls ses tableaux (tables.py)."""

import csv
import io
import re
import zipfile
from dataclasses import dataclass
from itertools import islice

from app.core.errors import AiraError

CODE = {
    "py", "js", "ts", "tsx", "jsx", "java", "kt", "c", "h", "cpp", "hpp", "cs", "go", "rs", "rb", "php",
    "swift", "sql", "sh", "ps1", "html", "css", "scss", "json", "yaml", "yml", "toml", "xml", "ini", "gradle",
    "dart", "lua", "r", "vue", "svelte",
}  # fmt: skip
IMAGES = {"png": b"\x89PNG", "jpg": b"\xff\xd8\xff", "jpeg": b"\xff\xd8\xff", "gif": b"GIF8", "webp": b"RIFF"}
IMAGE_MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"}
TEXT = {"txt", "md", "markdown", "log"}
MAX_CHARS = 3_000_000
MAX_UNZIPPED = 200 * 1024 * 1024


class UnsupportedDocument(AiraError):
    status, code = 415, "document_non_pris_en_charge"


@dataclass(slots=True)
class Section:
    location: str
    text: str


def file_kind(name: str) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in ("pdf", "docx", "csv", "xlsx", "pptx"):
        return ext
    if ext in IMAGES:
        return "image"
    if ext in TEXT:
        return "markdown" if ext in ("md", "markdown") else "text"
    if ext in CODE:
        return "code"
    raise UnsupportedDocument(f"Le format « .{ext or '?'} » n'est pas pris en charge.")


def _decode(data: bytes) -> str:
    if b"\x00" in data[:4096] and not data.startswith((b"\xff\xfe", b"\xfe\xff")):
        raise UnsupportedDocument("Ce fichier est binaire, pas du texte.")
    for enc in ("utf-8-sig", "utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def separator(content: str) -> str:
    """Séparateur d'un CSV : celui qui découpe le plus de lignes de la même façon. « 1 234,50 ; 12,5 » trompe csv.Sniffer."""

    def regular(sep: str) -> int:
        lines = [len(r) for r in islice(csv.reader(io.StringIO(content), delimiter=sep), 50) if r]
        return max((lines.count(n) for n in set(lines) if n > 1), default=0)

    return max(";\t|,", key=regular)  # à égalité, le premier de la liste


def _check_zip(data: bytes) -> None:
    """Refuse les bombes de décompression."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNZIPPED:
                raise UnsupportedDocument("Le fichier décompressé est trop volumineux.")
    except zipfile.BadZipFile as exc:
        raise UnsupportedDocument("Le fichier est endommagé.") from exc


def _pdf(data: bytes) -> list[Section]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise UnsupportedDocument("Ce PDF est protégé par un mot de passe.")
    return [Section(f"page {i}", p.extract_text() or "") for i, p in enumerate(reader.pages, 1)]


def _docx(data: bytes) -> list[Section]:
    from docx import Document
    from docx.table import Table

    _check_zip(data)
    sections, title, lines = [], "début", []
    for block in Document(io.BytesIO(data)).iter_inner_content():
        if isinstance(block, Table):
            lines += [" | ".join(c.text.strip() for c in row.cells) for row in block.rows]
        elif (block.style and block.style.name or "").startswith(("Heading", "Titre")) and block.text.strip():
            sections.append(Section(title, "\n".join(lines)))
            title, lines = block.text.strip()[:100], [block.text]
        else:
            lines.append(block.text)
    return [*sections, Section(title, "\n".join(lines))]


def _pptx(data: bytes) -> list[Section]:
    from app.documents.slides import Presentation

    _check_zip(data)
    out = []
    for i, slide in enumerate(Presentation(io.BytesIO(data)).slides, 1):
        lines = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                lines.append(shape.text_frame.text)
            elif shape.has_table:
                lines += [" | ".join(c.text.strip() for c in row.cells) for row in shape.table.rows]
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            lines.append(slide.notes_slide.notes_text_frame.text)
        out.append(Section(f"diapositive {i}", "\n".join(x for x in lines if x.strip())))
    return out


def _table(rows: list[list[str]], label: str) -> list[Section]:
    """Chaque bloc rappelle les en-têtes, pour rester lisible isolément."""
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        return []
    header, body = " | ".join(rows[0]), rows[1:]
    if not body:
        return [Section(label, header)]
    return [
        Section(
            f"{label}, lignes {i + 2}-{min(i + 41, len(rows))}",
            "\n".join([header, *(" | ".join(r) for r in body[i : i + 40])]),
        )
        for i in range(0, len(body), 40)
    ]


def _xlsx(data: bytes) -> list[Section]:
    from openpyxl import load_workbook

    _check_zip(data)
    out = []
    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    for ws in wb.worksheets:
        rows = [["" if c is None else str(c) for c in row] for row in ws.iter_rows(values_only=True, max_row=20000)]
        out += _table(rows, f"feuille {ws.title}")
    return out


def extract(name: str, data: bytes) -> tuple[str, list[Section]]:
    kind = file_kind(name)
    if not data:
        raise UnsupportedDocument("Le fichier est vide.")
    try:
        if kind == "pdf":
            sections = _pdf(data)
        elif kind == "docx":
            sections = _docx(data)
        elif kind == "pptx":
            sections = _pptx(data)
        elif kind == "xlsx":
            sections = _xlsx(data)
        elif kind == "csv":
            content = _decode(data)
            sections = _table([list(r) for r in csv.reader(io.StringIO(content), delimiter=separator(content))], "tableau")
        elif kind == "image":
            check_image(name, data)
            return kind, []
        else:
            sections = [Section("", _decode(data))]
    except AiraError:
        raise
    except Exception as exc:
        raise UnsupportedDocument("Le fichier est illisible ou endommagé.") from exc
    sections = [Section(s.location, s.text.replace("\x00", "")) for s in sections if s.text.strip()]
    if not sections:
        raise UnsupportedDocument("Aucun texte à extraire. S'il s'agit d'un scan, importe-le en image.")
    if sum(len(s.text) for s in sections) > MAX_CHARS:
        raise UnsupportedDocument("Le texte extrait est trop long.")
    return kind, sections


def check_image(name: str, data: bytes) -> str:
    ext = name.rsplit(".", 1)[-1].lower()
    if ext not in IMAGES or not data.startswith(IMAGES[ext]):
        raise UnsupportedDocument("Cette image est invalide ou son extension ne correspond pas.")
    return IMAGE_MIME[ext]


def chunk(sections: list[Section], size: int = 1400, overlap: int = 180) -> list[Section]:
    """Découpe aux paragraphes, puis aux lignes, puis aux phrases, avec un léger recouvrement."""
    out: list[Section] = []
    for s in sections:
        pieces: list[str] = []
        for para in re.split(r"\n\s*\n", s.text):
            for unit in [para] if len(para) <= size else re.split(r"(?<=\n)|(?<=[.!?…])\s+", para):
                pieces += [unit[i : i + size] for i in range(0, len(unit), size)] or []
            pieces.append("\n\n")
        current = ""
        for p in pieces:
            if len(current) + len(p) > size and current.strip():
                out.append(Section(s.location, current.strip()))
                current = current[-overlap:].split(" ", 1)[-1] if len(current) > overlap else ""
            current += p if p == "\n\n" or p.endswith("\n") else p + " "
        if current.strip():
            out.append(Section(s.location, current.strip()))
    return out
