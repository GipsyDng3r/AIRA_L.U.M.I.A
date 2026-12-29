"""Tableaux d'une conversation : gardés en SQLite sur le serveur, pour qu'Aira calcule au lieu d'estimer."""

import asyncio
import contextlib
import csv
import datetime as dt
import io
import json
import re
import sqlite3
import sys
import unicodedata
import uuid
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.core.errors import OriaError
from app.documents.extract import _decode, separator

RUNNER = Path(__file__).with_name("sql_runner.py")
TIMEOUT = 20  # secondes, lancement compris
MAX_ROWS, MAX_COLUMNS, MAX_SHEETS = 300_000, 200, 20
MAX_FILES = 8  # SQLite joint 10 bases au plus
Cell = str | int | float | None

EMPTY = {"", "-", "--", "–", "—", "n/a", "na", "nd", "nc", "null", "none", "#n/a", "#div/0!", "#ref!", "#value!"}
UNITS = re.compile(r"[\s\u00a0\u202f€$£%]|EUR\b|USD\b")
DATES = (("%Y-%m-%d", "%Y/%m/%d"), ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y"))


def tables_path(user_id: uuid.UUID, document_id: uuid.UUID) -> Path:
    return get_settings().data_dir / "tables" / str(user_id) / f"{document_id}.db"


def slug(text: str, used: set[str], fallback: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "_", plain).strip("_")[:40] or fallback
    if base[0].isdigit():
        base = f"{fallback}_{base}"
    name, n = base, 2
    while name in used:
        name, n = f"{base}_{n}", n + 1
    used.add(name)
    return name


# --- Lecture des valeurs -----------------------------------------------------------------------------


def _number(text: str, decimal: str) -> float | int | None:
    thousands = "," if decimal == "." else "."
    raw = UNITS.sub("", text).replace("\u2212", "-").replace("'", "")
    shape = rf"[+-]?(?=\{decimal}?\d)(\d+|\d{{1,3}}(\{thousands}\d{{3}})+)?(\{decimal}\d+)?([eE][+-]?\d+)?"
    if not re.fullmatch(shape, raw):
        return None
    value = raw.replace(thousands, "").replace(decimal, ".")
    try:
        return int(value)
    except ValueError:
        return float(value)


def _decimal(values: list[str], comma: bool) -> str:
    """Virgule ou point ? Une valeur qui porte les deux tranche, sinon l'usage du fichier."""
    for v in values:
        if "," in v and "." in v:
            return "," if v.rfind(",") > v.rfind(".") else "."
    commas = [UNITS.sub("", v) for v in values if "," in v]
    # « 12,5 » ne peut pas être un séparateur de milliers, même dans un fichier à l'anglaise.
    return "," if commas and (comma or any(not re.fullmatch(r"[+-]?\d{1,3}(,\d{3})+", v) for v in commas)) else "."


def _date(text: str, formats: tuple[str, ...]) -> str | None:
    for f in formats:
        with contextlib.suppress(ValueError):
            return dt.datetime.strptime(text, f).date().isoformat()  # noqa: DTZ007 : une date sans heure
    return None


def convert(column: list[Cell], comma: bool) -> tuple[list[Cell], str]:
    """Colonne typée, avec ce que le modèle doit en savoir. Une cellule illisible devient vide, et c'est dit."""
    texts = [c.strip() for c in column if isinstance(c, str) and c.strip().lower() not in EMPTY]
    numbers = sum(isinstance(c, int | float) for c in column)
    if not texts:
        return [None if isinstance(c, str) else c for c in column], "nombre" if numbers else "vide"
    # Un zéro en tête est un code (postal, téléphone, référence), pas une quantité.
    coded = any(re.fullmatch(r"0\d+", t) for t in texts)
    readers: list[tuple[str, Any]] = [("date AAAA-MM-JJ", lambda t, f=f: _date(t, f)) for f in DATES if not numbers]
    if not coded:
        decimal = _decimal(texts, comma)
        readers.insert(0, ("nombre", lambda t: _number(t, decimal)))
    for label, read in readers:
        if sum(read(t) is not None for t in texts[:200]) < 0.5 * len(texts[:200]):
            continue
        cells = [read(c.strip()) if isinstance(c, str) else c for c in column]
        kept = sum(c is not None for c in cells) - numbers
        if kept >= 0.9 * len(texts) and kept:
            lost = len(texts) - kept
            unit = next((u for u in "%€$£" if label == "nombre" and sum(u in t for t in texts) > len(texts) / 2), "")
            missing = f", {lost} cellules illisibles laissées vides" if lost else ""
            return cells, label + (f" en {unit}" if unit else "") + missing
    return [None if c is None or (isinstance(c, str) and not c.strip()) else str(c).strip() for c in column], "texte"


def _sheets(kind: str, data: bytes) -> Iterator[tuple[str, Iterable[Iterable[Any]], bool]]:
    if kind == "csv":
        content = _decode(data)
        sep = separator(content)
        yield "", csv.reader(io.StringIO(content), delimiter=sep), sep != ","
        return
    from openpyxl import load_workbook

    book = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        for sheet in book.worksheets[:MAX_SHEETS]:
            yield sheet.title, sheet.iter_rows(values_only=True), True
    finally:
        book.close()


def _cell(value: Any) -> Cell:
    if isinstance(value, bool):
        return int(value)
    if value is None or isinstance(value, int | float):
        return value
    if isinstance(value, dt.datetime):
        return value.date().isoformat() if value.time() == dt.time() else value.isoformat(" ", "seconds")
    if isinstance(value, dt.date):
        return value.isoformat()
    return str(value).replace("\x00", "")


def build(name: str, kind: str, data: bytes, path: Path) -> bool:
    """Range les tableaux d'un fichier CSV ou Excel dans une base SQLite. Faux s'il n'y a rien à calculer."""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.unlink(missing_ok=True)
    used: set[str] = set()
    stem = name.rsplit(".", 1)[0]
    notes = []
    with contextlib.closing(sqlite3.connect(path)) as db:
        for title, rows, comma in _sheets(kind, data):
            grid: list[list[Cell]] = []
            cut = False
            for row in rows:
                cells = [_cell(v) for v in list(row)[:MAX_COLUMNS]]
                if all(c is None or (isinstance(c, str) and not c.strip()) for c in cells):
                    continue
                if len(grid) > MAX_ROWS:
                    cut = True
                    break
                grid.append(cells)
            filled = [sum(c not in (None, "") for c in r) for r in grid[:20]]
            if not filled or max(filled) < 1:
                continue
            # Un titre ou une date au-dessus du tableau ne remplit pas toutes les colonnes : ce n'est pas l'en-tête.
            top = next(i for i, n in enumerate(filled) if n >= 0.6 * max(filled))
            width = max(len(r) for r in grid[top:])
            header, body = grid[top], grid[top + 1 :]
            if not body:
                continue
            columns: set[str] = set()
            made, described = [], []
            for i in range(width):
                label = str(header[i]).strip() if i < len(header) and header[i] is not None else ""
                values, note = convert([r[i] if i < len(r) else None for r in body], comma)
                if note == "vide" and not label:
                    continue
                column = slug(label, columns, "colonne")
                made.append((column, values))
                described.append({"nom": column, "titre": label[:80], "type": note})
            table = slug(title or stem, used, "tableau")
            db.execute(f'CREATE TABLE "{table}" ({", ".join(f'"{c}"' for c, _ in made)})')
            db.executemany(
                f'INSERT INTO "{table}" VALUES ({", ".join("?" * len(made))})',  # noqa: S608 : noms filtrés par slug
                zip(*(v for _, v in made), strict=True),
            )
            notes.append({"table": table, "lignes": len(body), "tronque": cut, "colonnes": described,
                          "exemples": [[v[k] for _, v in made] for k in range(min(2, len(body)))]})  # fmt: skip
        if notes:
            db.execute("CREATE TABLE _aira (description TEXT)")
            db.execute("INSERT INTO _aira VALUES (?)", (json.dumps(notes, ensure_ascii=False),))
            db.commit()
    if not notes:
        path.unlink(missing_ok=True)
    return bool(notes)


# --- Consultation ------------------------------------------------------------------------------------


@dataclass(slots=True)
class Tables:
    """Tableaux proposés au modèle : bases à joindre, et leur description."""

    files: list[dict[str, Any]]
    description: str


def join(known: Tables | None, shown: str, path: Path) -> Tables:
    """Ajoute un fichier aux tableaux déjà proposés, sans changer leurs noms. Seul le nouveau est décrit."""
    kept = known.files[: MAX_FILES - 1] if known else []
    added = gather([(shown, path)], {n for f in kept for n in f["names"].values()})
    return Tables([*kept, *added.files], added.description)


def gather(files: list[tuple[str, Path]], taken: set[str] | None = None) -> Tables:
    """`files` : nom affiché et base de chaque fichier. Les plus récents d'abord."""
    used = set(taken or ())
    joined, parts = [], []
    for shown, path in files[:MAX_FILES]:
        try:
            with contextlib.closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as db:
                notes = json.loads(db.execute("SELECT description FROM _aira").fetchone()[0])
        except (sqlite3.Error, TypeError, ValueError):
            continue
        names = {}
        for t in notes:
            name = names[t["table"]] = slug(t["table"], used, "tableau")
            columns = "; ".join(
                f"{c['nom']} ({c['type']}" + (f", titre « {c['titre']} »)" if c["titre"] not in ("", c["nom"]) else ")")
                for c in t["colonnes"]
            )
            limit = f", limitées aux {MAX_ROWS} premières" if t["tronque"] else ""
            examples = "\n".join(json.dumps([str(v)[:40] if v is not None else None for v in r], ensure_ascii=False)
                                 for r in t["exemples"])  # fmt: skip
            parts.append(f"Table {name}, fichier « {shown} », {t['lignes']} lignes{limit}.\nColonnes : {columns}\n"
                         f"Premières lignes :\n{examples}")  # fmt: skip
        joined.append({"path": str(path.resolve()), "names": names})
    return Tables(joined, "\n\n".join(parts)[:12_000])


def _show(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:.10g}"
    return re.sub(r"[\t\r\n]+", " ", str(value))[:300]


async def query(sql: str, tables: Tables | None) -> str:
    """Résultat en texte tabulé. Le calcul se fait dans un processus à part, borné en temps et en mémoire."""
    order = json.dumps({"sql": sql, "tables": tables.files if tables else []}).encode()
    process = await asyncio.create_subprocess_exec(
        sys.executable, "-I", "-S", str(RUNNER), env={}, cwd="/",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )  # fmt: skip
    try:
        out, _ = await asyncio.wait_for(process.communicate(order), TIMEOUT)
    except TimeoutError:
        raise OriaError("Le calcul est trop long : simplifie la requête.") from None
    finally:
        if process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            await process.wait()
    try:
        answer = json.loads(out)
    except ValueError:  # arrêté par sa limite de temps ou de mémoire
        raise OriaError("Le calcul est trop long ou trop lourd : simplifie la requête.") from None
    if "error" in answer:
        raise OriaError(f"Requête refusée : {answer['error']}")
    lines = ["\t".join(answer["columns"]), *("\t".join(_show(v) for v in r) for r in answer["rows"])]
    if not answer["rows"]:
        lines.append("(aucune ligne)")
    if answer["more"]:
        lines.append(f"(seules les {len(answer['rows'])} premières lignes sont rendues : regroupe ou filtre)")
    return "\n".join(lines)
