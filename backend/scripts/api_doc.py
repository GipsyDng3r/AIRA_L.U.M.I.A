"""Écrit la liste des routes de docs/API.md à partir du code : uv run python scripts/api_doc.py"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
START, END = "<!-- routes:début -->", "<!-- routes:fin -->"


def table() -> str:
    from app.main import create_app

    groups: dict[str, list[str]] = {}
    for path, methods in create_app().openapi()["paths"].items():
        for method, spec in methods.items():
            tag = (spec.get("tags") or ["système"])[0]
            note = (spec.get("description") or "").strip().split("\n")[0]
            groups.setdefault(tag, []).append(f"| `{method.upper()}` | `{path}` | {note} |")
    return "\n\n".join(
        f"### {tag.capitalize()}\n\n| Méthode | Chemin | Remarque |\n|---|---|---|\n" + "\n".join(rows)
        for tag, rows in sorted(groups.items())
    )


def render(text: str) -> str:
    return text.split(START)[0] + f"{START}\n\n{table()}\n\n{END}" + text.split(END)[1]


if __name__ == "__main__":
    os.environ.setdefault("SECRET_KEY", "documentation-" + "x" * 32)
    os.environ.setdefault("DATABASE_URL", "postgresql://localhost/inutilise")
    doc = ROOT / "docs" / "API.md"
    doc.write_text(render(doc.read_text(encoding="utf-8")), encoding="utf-8")
