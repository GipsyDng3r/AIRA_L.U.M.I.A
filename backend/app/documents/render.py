"""Fabrication de fichiers à partir de texte : PDF, Word, Excel, PowerPoint, archives et formats texte.

Aucun code n'est exécuté : le modèle fournit du Markdown ou du CSV, et la mise en forme est faite ici.
"""

import base64
import binascii
import csv
import io
import re
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from app.core.errors import AiraError

MAX_BYTES = 20 * 1024 * 1024
FONTS = Path(__file__).parent / "fonts"
ACCENT = (109, 61, 240)
DARK = (26, 24, 51)
SOFT = (238, 234, 253)
MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "zip": "application/zip",
}
PROGRAMS = {"exe", "dll", "msi", "scr", "com", "apk", "dmg", "deb", "rpm", "jar", "so", "elf", "sys"}
BINARY = {
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "mp3", "wav", "ogg", "flac", "m4a", "mp4", "webm",
    "avi", "mov", "gz", "tar", "7z", "rar", "doc", "xls", "ppt", "odt", "ods", "odp", "epub", "ttf", "otf", "woff",
    "woff2", "sqlite", "db", "bin", "parquet",
}  # fmt: skip


class RenderError(AiraError):
    code = "fichier_impossible"


@dataclass(slots=True)
class Run:
    text: str
    bold: bool = False
    italic: bool = False
    code: bool = False


@dataclass(slots=True)
class Block:
    kind: str  # titre, texte, puce, code, citation, tableau, trait
    runs: list[Run] = field(default_factory=list)
    level: int = 0
    marker: str = ""
    rows: list[list[str]] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "".join(r.text for r in self.runs)


def clean_name(name: str) -> str:
    name = re.sub(r'[\x00-\x1f\x7f<>:"|?*]', "", name.replace("\\", "/").split("/")[-1]).strip(". ")
    if "." not in name:
        raise RenderError("Le nom du fichier doit avoir une extension, par exemple « rapport.pdf ».")
    stem, ext = name.rsplit(".", 1)
    return f"{stem[:120]}.{ext[:12]}"


def extension(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower()


def render(name: str, content: str = "", *, encoding: str = "text", files: list[dict[str, Any]] | None = None) -> bytes:
    """Contenu binaire du fichier `name`, dont l'extension décide du format."""
    ext = extension(name)
    if ext in PROGRAMS:
        raise RenderError("Les programmes exécutables ne peuvent pas être joints.")
    if ext == "zip" and files:
        data = _zip(files)
    elif not content:
        raise RenderError("Le contenu du fichier est vide.")
    elif encoding == "base64":
        try:
            data = base64.b64decode(re.sub(r"\s+", "", content), validate=True)
        except (binascii.Error, ValueError) as exc:
            raise RenderError("Le contenu base64 est invalide.") from exc
        if data.startswith((b"MZ", b"\x7fELF")):
            raise RenderError("Les programmes exécutables ne peuvent pas être joints.")
    elif ext in WRITERS:
        try:
            data = WRITERS[ext](content)
        except AiraError:
            raise
        except Exception as exc:
            raise RenderError(f"La mise en forme du fichier .{ext} a échoué. Simplifie le contenu.") from exc
    elif ext == "zip" or ext in BINARY:
        raise RenderError(f"Le format .{ext} est binaire : fournis « files » pour un zip, sinon du base64.")
    else:
        # Excel n'affiche les accents d'un CSV que s'il commence par cette marque.
        data = content.encode("utf-8-sig" if ext == "csv" else "utf-8")
    if len(data) > MAX_BYTES:
        raise RenderError("Le fichier dépasse 20 Mo.")
    return data


def _zip(files: list[dict[str, Any]]) -> bytes:
    out, used = io.BytesIO(), set()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            parts = [p for p in f["name"].replace("\\", "/").split("/") if p not in ("", ".", "..")]
            if not parts:
                raise RenderError("Un fichier de l'archive n'a pas de nom.")
            path = "/".join([*parts[:-1], parts[-1]])[:240]
            if path in used:
                raise RenderError(f"« {path} » figure deux fois dans l'archive.")
            used.add(path)
            if extension(path) == "zip":
                raise RenderError("Une archive ne peut pas en contenir une autre.")
            text = f.get("content", "")
            z.writestr(path, render(path, text, encoding=f.get("encoding", "text")) if text else b"")
    return out.getvalue()


# --- Markdown ----------------------------------------------------------------------------------------


def _runs(token: Any) -> list[Run]:
    runs: list[Run] = []
    bold, italic, link, start = 0, 0, "", 0
    for t in token.children or []:
        if t.type in ("strong_open", "strong_close"):
            bold += t.nesting
        elif t.type in ("em_open", "em_close"):
            italic += t.nesting
        elif t.type == "link_open":
            link, start = t.attrGet("href") or "", len(runs)
        elif t.type == "link_close":
            if link and link not in "".join(r.text for r in runs[start:]) and not link.startswith("#"):
                runs.append(Run(f" ({link})"))
        elif t.type in ("softbreak", "hardbreak"):
            runs.append(Run(" " if t.type == "softbreak" else "\n"))
        elif t.type == "image":
            runs.append(Run(f"[{t.content}]"))
        elif t.type == "html_inline":
            if re.fullmatch(r"<br\s*/?>", t.content, re.I):
                runs.append(Run("\n"))
        elif t.content:
            runs.append(Run(t.content, bold > 0, italic > 0, t.type == "code_inline"))
    return runs


def blocks(markdown: str) -> Iterator[Block]:
    from markdown_it import MarkdownIt

    tokens = MarkdownIt("commonmark").enable(["table", "strikethrough"]).parse(markdown)
    lists: list[int | None] = []  # numéro courant, None pour des puces
    marker, quote, heading, table = "", 0, 0, None
    for t in tokens:
        if t.type == "heading_open":
            heading = int(t.tag[1])
        elif t.type == "heading_close":
            heading = 0
        elif t.type in ("blockquote_open", "blockquote_close"):
            quote += t.nesting
        elif t.type == "bullet_list_open":
            lists.append(None)
        elif t.type == "ordered_list_open":
            lists.append(int(t.attrGet("start") or 1))
        elif t.type in ("bullet_list_close", "ordered_list_close"):
            lists.pop()
        elif t.type == "list_item_open":
            number = lists[-1]
            marker = "•" if number is None else f"{number}."
            if number is not None:
                lists[-1] = number + 1
        elif t.type == "table_open":
            table = Block("tableau")
        elif t.type == "table_close" and table:
            yield table
            table = None
        elif t.type == "tr_open" and table:
            table.rows.append([])
        elif t.type == "hr":
            yield Block("trait")
        elif t.type in ("fence", "code_block"):
            yield Block("code", [Run(t.content.rstrip("\n"), code=True)])
        elif t.type == "inline":
            runs = _runs(t)
            if table:
                table.rows[-1].append("".join(r.text for r in runs))
            elif heading:
                yield Block("titre", runs, heading)
            elif lists:
                yield Block("puce", runs, len(lists), marker)
                marker = ""
            else:
                yield Block("citation" if quote else "texte", runs)


# --- Word --------------------------------------------------------------------------------------------


def _docx(markdown: str) -> bytes:
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    doc = Document()
    doc.styles["Normal"].font.name = "Calibri"
    doc.styles["Normal"].font.size = Pt(11)
    for s in doc.sections:
        s.left_margin = s.right_margin = Cm(2.2)
        s.top_margin = s.bottom_margin = Cm(2)
    for level in range(1, 7):
        style = doc.styles[f"Heading {level}"]
        style.font.name = "Calibri"
        style.font.color.rgb = RGBColor(*(ACCENT if level < 3 else DARK))
        # Sans cela, la police du thème l'emporte sur celle du style.
        for theme in ("asciiTheme", "hAnsiTheme"):
            style.element.rPr.rFonts.attrib.pop(qn(f"w:{theme}"), None)

    def fill(p: Any, runs: list[Run]) -> None:
        for r in runs:
            run = p.add_run(r.text)
            run.bold, run.italic = r.bold or None, r.italic or None
            if r.code:
                run.font.name, run.font.size = "Consolas", Pt(10)

    def shade(element: Any, color: str) -> None:
        shd = OxmlElement("w:shd")
        shd.set(qn("w:val"), "clear")
        shd.set(qn("w:fill"), color)
        element.append(shd)

    for b in blocks(markdown):
        if b.kind == "titre":
            fill(doc.add_heading(level=b.level), b.runs)
        elif b.kind == "tableau" and b.rows:
            width = max(len(r) for r in b.rows)
            table = doc.add_table(rows=0, cols=width, style="Table Grid")
            for i, row in enumerate(b.rows):
                cells = table.add_row().cells
                for j, value in enumerate(row):
                    run = cells[j].paragraphs[0].add_run(value)
                    if i == 0:
                        run.bold = True
                        shade(cells[j]._tc.get_or_add_tcPr(), "EEEAFD")
            doc.add_paragraph()
        elif b.kind == "trait":
            doc.add_paragraph("⎯" * 12).paragraph_format.alignment = 1
        else:
            p = doc.add_paragraph()
            if b.kind == "puce":
                p.paragraph_format.left_indent = Cm(0.7 * b.level)
                p.paragraph_format.first_line_indent = Cm(-0.6) if b.marker else None
                p.paragraph_format.space_after = Pt(3)
                p.paragraph_format.tab_stops.add_tab_stop(Cm(0.7 * b.level))
                if b.marker:
                    p.add_run(f"{b.marker}\t")
            elif b.kind == "citation":
                p.paragraph_format.left_indent = Cm(1)
                b.runs = [Run(r.text, r.bold, True, r.code) for r in b.runs]
            elif b.kind == "code":
                shade(p._p.get_or_add_pPr(), "F3F2FA")
            fill(p, b.runs)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


# --- PDF ---------------------------------------------------------------------------------------------


def _pdf(markdown: str) -> bytes:
    from fpdf import FPDF
    from fpdf.fonts import FontFace

    class Pdf(FPDF):
        def footer(self) -> None:
            self.set_y(-14)
            self.set_font("texte", size=8)
            self.set_text_color(130, 130, 150)
            self.cell(0, 8, f"{self.page_no()} / {{nb}}", align="C")

    pdf = Pdf(format="A4")
    pdf.set_margins(20, 18, 20)
    pdf.set_auto_page_break(True, 20)
    for style, file in (("", ""), ("B", "-Bold"), ("I", "-Oblique"), ("BI", "-Bold")):
        pdf.add_font("texte", style, FONTS / f"DejaVuSans{file}.ttf")
    pdf.add_font("code", "", FONTS / "DejaVuSansMono.ttf")
    pdf.add_page()
    known = set(getattr(pdf.fonts["texte"], "cmap", ()))

    def safe(text: str) -> str:
        """Retire les caractères absents de la police (émojis), plutôt que d'imprimer des carrés vides."""
        return "".join(c for c in text.replace("\t", "    ") if c == "\n" or ord(c) in known)

    def write(runs: list[Run], size: float, color: tuple[int, int, int] = DARK, *, bold: bool = False) -> None:
        pdf.set_text_color(*color)
        for r in runs:
            if r.code:
                pdf.set_font("code", size=size - 0.5)
            else:
                pdf.set_font("texte", ("B" if r.bold or bold else "") + ("I" if r.italic else ""), size)
            pdf.write(size * 0.53, safe(r.text))
        pdf.ln(size * 0.53)

    left = pdf.l_margin
    for b in blocks(markdown):
        if b.kind == "titre":
            size = {1: 21, 2: 15.5, 3: 12.5}.get(b.level, 11)
            if pdf.get_y() > pdf.h - 45:
                pdf.add_page()
            pdf.ln(0 if pdf.get_y() < 20 else 3)
            write(b.runs, size, ACCENT if b.level < 3 else DARK, bold=True)
            if b.level == 1:
                pdf.set_draw_color(*ACCENT)
                pdf.set_line_width(0.7)
                pdf.line(left, pdf.get_y() + 1.5, left + 28, pdf.get_y() + 1.5)
                pdf.ln(3)
            pdf.ln(2)
        elif b.kind == "tableau" and b.rows:
            pdf.set_font("texte", size=9)
            pdf.set_text_color(*DARK)
            pdf.set_draw_color(205, 200, 225)
            pdf.set_line_width(0.2)
            width = max(len(r) for r in b.rows)
            # Colonnes proportionnelles au contenu, sans écraser les plus courtes.
            sizes = [min(max(len(r[j]) if j < len(r) else 0 for r in b.rows), 40) + 6 for j in range(width)]
            with pdf.table(
                col_widths=tuple(sizes), line_height=5.2, padding=1.4, text_align="LEFT",
                headings_style=FontFace(emphasis="BOLD", fill_color=SOFT),
            ) as table:  # fmt: skip
                for row in b.rows:
                    cells = table.row()
                    for value in [*row, *[""] * (width - len(row))]:
                        cells.cell(safe(value))
            pdf.ln(4)
        elif b.kind == "trait":
            pdf.set_draw_color(205, 200, 225)
            pdf.set_line_width(0.3)
            pdf.line(left, pdf.get_y() + 1, pdf.w - left, pdf.get_y() + 1)
            pdf.ln(5)
        elif b.kind == "code":
            pdf.set_font("code", size=8.5)
            pdf.set_text_color(*DARK)
            pdf.set_fill_color(245, 243, 252)
            pdf.multi_cell(0, 4.6, safe(b.text), fill=True, padding=2, new_x="LMARGIN", new_y="NEXT")
            pdf.ln(3)
        else:
            indent = 6.0 * b.level if b.kind == "puce" else 7.0 if b.kind == "citation" else 0
            pdf.set_left_margin(left + indent)
            if b.kind == "puce" and b.marker:
                pdf.set_x(left + indent - 6)
                pdf.set_font("texte", size=10.5)
                pdf.set_text_color(*ACCENT)
                pdf.cell(6, 10.5 * 0.53, b.marker)
            else:
                pdf.set_x(left + indent)
            if b.kind == "citation":
                b.runs = [Run(r.text, r.bold, True, r.code) for r in b.runs]
            write(b.runs, 10.5, (95, 92, 125) if b.kind == "citation" else DARK)
            pdf.set_left_margin(left)
            pdf.set_x(left)
            pdf.ln(1 if b.kind == "puce" else 2.6)
    return bytes(pdf.output())


# --- Excel -------------------------------------------------------------------------------------------

SHEET = re.compile(r"^#\s*(?:feuille|sheet)?\s*:?\s*(.+)$", re.I)
# Fonctions qui appellent l'extérieur ou lancent un programme depuis un classeur.
UNSAFE = re.compile(r"WEBSERVICE|HYPERLINK|IMPORT|RTD\(|CALL\(|DDE|EXEC|\||\[|://", re.I)


def _cell(value: str, comma: bool) -> tuple[Any, str | None]:
    v = value.strip()
    if v.startswith("="):
        return v, "" if UNSAFE.search(v) else None
    m = re.fullmatch(r"(-?)((?:0|[1-9]\d*)(?:[ \u00a0\u202f]\d{3})*)(?:([.,])(\d+))?\s*([%€$]?)", v)
    if m and not (m[3] == "," and comma) and len(m[2]) < 16:
        number = float(f"{m[1]}{re.sub(r'\D', '', m[2])}.{m[4] or 0}")
        whole = m[3] is None
        if m[5] == "%":
            return number / 100, "0%" if whole else "0.00%"
        return (int(number) if whole else number), {"€": '#,##0.00 "€"', "$": '"$"#,##0.00'}.get(m[5])
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        try:
            return date.fromisoformat(v), "dd/mm/yyyy"
        except ValueError:
            pass
    return value, None


def _xlsx(content: str) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    sheets: list[tuple[str, list[str]]] = []
    for line in content.strip().splitlines():
        if (m := SHEET.match(line)) and not re.search(r"[;,\t|]", line):
            sheets.append((m[1], []))
        else:
            if not sheets:
                sheets.append(("Feuille 1", []))
            sheets[-1][1].append(line)
    wb, used = Workbook(), set()
    wb.remove(wb.worksheets[0])
    for title, lines in sheets:
        text = "\n".join(lines).strip()
        first = text.split("\n", 1)[0]
        delimiter = max(";,\t|", key=first.count)
        if delimiter == "|":  # tableau Markdown
            text = "\n".join(
                x.strip().strip("|") for x in text.split("\n") if not re.fullmatch(r"[\s|:-]+", x) or "-" not in x
            )
        rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text), delimiter=delimiter, skipinitialspace=True)]
        name = base = re.sub(r"[\[\]:*?/\\']", " ", title).strip()[:28] or "Feuille"
        n = 1
        while name.lower() in used:
            name = f"{base} {(n := n + 1)}"
        used.add(name.lower())
        ws = wb.create_sheet(name)
        for i, row in enumerate(rows, 1):
            for j, raw in enumerate(row, 1):
                value, fmt = _cell(raw, delimiter == ",") if i > 1 else (raw, None)
                cell = ws.cell(i, j, value if value != "" else None)
                if value and isinstance(value, str) and (fmt == "" or i == 1 or not value.startswith("=")):
                    cell.data_type = "s"
                elif fmt:
                    cell.number_format = fmt
                if i == 1:
                    cell.font = Font(bold=True, color="FFFFFF")
                    cell.fill = PatternFill("solid", fgColor="6D3DF0")
                    cell.alignment = Alignment(vertical="center")
        if rows and rows[0]:
            ws.freeze_panes = "A2"
            ws.auto_filter.ref = ws.dimensions
            for j in range(1, ws.max_column + 1):
                longest = max((len(r[j - 1]) for r in rows if len(r) >= j and not r[j - 1].startswith("=")), default=8)
                ws.column_dimensions[get_column_letter(j)].width = min(max(longest + 4, 10), 60)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# --- PowerPoint --------------------------------------------------------------------------------------

PER_SLIDE = 13  # lignes de texte qui tiennent sur une diapositive


def _slides(markdown: str) -> Iterator[tuple[Block | None, list[Block]]]:
    """Une diapositive par titre de niveau 1 ou 2, ou à chaque trait horizontal."""
    title: Block | None = None
    body: list[Block] = []
    room = PER_SLIDE
    for b in blocks(markdown):
        if b.kind == "trait" or (b.kind == "titre" and b.level < 3):
            if title or body:
                yield title, body
            title, body, room = (b if b.kind == "titre" else None), [], PER_SLIDE
            continue
        lines = len(b.rows) + 1 if b.kind == "tableau" else sum(1 + len(x) // 75 for x in b.text.split("\n"))
        # Un tableau occupe sa propre diapositive : son placement ne dépend pas du texte voisin.
        if body and (lines > room or b.kind == "tableau" or body[-1].kind == "tableau"):
            yield title, body
            title = Block("titre", [*title.runs, Run(" (suite)")], 2) if title and "(suite)" not in title.text else title
            body, room = [], PER_SLIDE
        body.append(b)
        room -= lines
    if title or body:
        yield title, body


def _pptx(markdown: str) -> bytes:
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR
    from pptx.util import Cm, Pt

    from app.documents.slides import Presentation  # avant tout autre import de pptx

    deck: Any = Presentation()
    deck.slide_width, deck.slide_height = Cm(33.867), Cm(19.05)

    def paragraph(frame: Any, runs: list[Run], size: float, color: tuple[int, int, int], *, bold: bool = False) -> Any:
        p = frame.paragraphs[0] if not frame.paragraphs[0].runs and len(frame.paragraphs) == 1 else frame.add_paragraph()
        for r in runs:
            for i, line in enumerate(r.text.split("\n")):
                if i:
                    p.add_line_break()
                run = p.add_run()
                run.text = line
                run.font.size, run.font.bold, run.font.italic = Pt(size), r.bold or bold, r.italic
                run.font.name = "Consolas" if r.code else "Calibri"
                run.font.color.rgb = RGBColor(*color)
        return p

    for index, (title, body) in enumerate(_slides(markdown)):
        cover = index == 0 and title is not None and title.level == 1
        slide = deck.slides.add_slide(deck.slide_layouts[5])  # titre seul : garde un vrai titre pour le plan
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor(*(DARK if cover else (255, 255, 255)))
        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, Cm(0.5), deck.slide_height)
        bar.fill.solid()
        bar.fill.fore_color.rgb = RGBColor(*ACCENT)
        bar.line.fill.background()
        head = slide.shapes.title
        ink = (255, 255, 255) if cover else DARK
        if title:
            head.left, head.top, head.width = Cm(2), Cm(5.2 if cover else 0.9), Cm(29.8)
            head.height = Cm(4.5 if cover else 2.4)
            head.text_frame.word_wrap = True
            head.text_frame.vertical_anchor = MSO_ANCHOR.BOTTOM if cover else MSO_ANCHOR.MIDDLE
            paragraph(head.text_frame, title.runs, 44 if cover else 30, ink, bold=True).alignment = 1
        else:
            head._element.getparent().remove(head._element)
        top = 10.2 if cover else 3.8 if title else 1.5
        if body and body[0].kind == "tableau" and body[0].rows:
            rows = body[0].rows
            width = max(len(r) for r in rows)
            grid = slide.shapes.add_table(len(rows), width, Cm(2), Cm(top), Cm(29.8), Cm(min(1.1 * len(rows), 13.5))).table
            for i, row in enumerate(rows):
                for j in range(width):
                    cell = grid.cell(i, j)
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = RGBColor(*(ACCENT if i == 0 else SOFT if i % 2 == 0 else (255, 255, 255)))
                    text = [Run(row[j] if j < len(row) else "")]
                    size, color = 14 if len(rows) < 11 else 11, (255, 255, 255) if i == 0 else DARK
                    paragraph(cell.text_frame, text, size, color, bold=i == 0)
        elif body:
            box = slide.shapes.add_textbox(Cm(2), Cm(top), Cm(29.8), Cm(18 - top)).text_frame
            box.word_wrap = True
            size = 20 if sum(1 + len(b.text) // 75 for b in body) <= 9 else 16
            for b in body:
                indent = "      " * (b.level - 1) if b.kind == "puce" else ""
                lead = [Run(f"{indent}{b.marker or ' '}  ")] if b.kind == "puce" else []
                shown = 13 if b.kind == "code" else size + 2 if b.kind == "titre" else size
                section = b.kind == "titre"
                p = paragraph(box, [*lead, *b.runs], shown, ACCENT if section else ink, bold=section)
                p.space_after = Pt(8)
    if not len(deck.slides):
        raise RenderError("La présentation est vide.")
    out = io.BytesIO()
    deck.save(out)
    return out.getvalue()


WRITERS = {"pdf": _pdf, "docx": _docx, "xlsx": _xlsx, "pptx": _pptx}
