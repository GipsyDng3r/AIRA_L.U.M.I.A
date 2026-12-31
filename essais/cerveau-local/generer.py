"""Recopie dans l'essai les consignes et les outils actuels d'Aira. Depuis backend/ :

PYTHONPATH=. uv run python ../essais/cerveau-local/generer.py
"""

import json
from pathlib import Path

from app.services import chat
from app.tools.builtin import BUILTIN, HOME_TOOLS, PC_TOOLS

SCRIPT = Path(__file__).with_name("essai-cerveau-local.ps1")


def raw(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def main() -> None:
    everything = BUILTIN | HOME_TOOLS | PC_TOOLS
    solid = [n for n in PC_TOOLS if n.startswith("pc_3d_")]
    usual = ["weather", "web_search", "web_fetch", *(n for n in PC_TOOLS if n not in solid), *HOME_TOOLS]
    pc = chat.PC_PROMPT.format(folders="Dossiers autorisés : Documents, Téléchargements.", hands=chat.PC_HANDS)
    prompt = [chat.WEB_PROMPT, pc]

    def tools(names: list[str]) -> str:
        found = [everything[n] for n in names]
        return raw(
            [
                {"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}}
                for t in found
            ]
        )

    values = {
        "CONSIGNES": raw(chat.system_prompt(*prompt, chat.HOME_PROMPT)),
        "OUTILS": tools(usual),
        "CONSIGNES_3D": raw(chat.system_prompt(*prompt, chat.OBJECT_PROMPT, chat.HOME_PROMPT)),
        "OUTILS_3D": tools(usual + solid),
    }
    # Une chaîne « here-string » de PowerShell ne finit qu'à une ligne commençant par '@ : le JSON tient sur une ligne.
    block = "\n".join(f"${name} = @'\n{value}\n'@" for name, value in values.items())
    text = SCRIPT.read_text(encoding="utf-8-sig")
    head, rest = text.split("# DEBUT\n", 1)
    tail = rest.split("# FIN\n", 1)[1]
    # Windows PowerShell 5.1 ne lit les accents que si le fichier porte la marque UTF-8.
    SCRIPT.write_text(f"{head}# DEBUT\n{block}\n# FIN\n{tail}", encoding="utf-8-sig")


if __name__ == "__main__":
    main()
