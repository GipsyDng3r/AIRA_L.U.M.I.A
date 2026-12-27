from pathlib import Path

from scripts.api_doc import render


def test_api_documentation_matches_the_code():
    doc = (Path(__file__).resolve().parents[2] / "docs" / "API.md").read_text(encoding="utf-8")
    assert render(doc) == doc, "Lancer : uv run python scripts/api_doc.py"
