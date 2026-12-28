"""OpenRouter simulé sur HTTP, réservé aux tests de bout en bout : python -m tests.fake_openrouter [port]"""

import asyncio
import base64
import json
import sys
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse

from tests.upstream import CATALOG, Reply, Upstream, image_offer, is_search, search_result

ANSWER = """Voici une fonction qui convient :

```python
def carre(n: int) -> int:
    return n * n
```

| Entrée | Sortie |
|---|---|
| 3 | 9 |

Elle fonctionne aussi avec les nombres négatifs."""
PICTURE = (Path(__file__).resolve().parents[2] / "docs/images/aira.webp").read_bytes()
PLAN = {
    "taches": [
        {"id": "1", "titre": "Rassembler les chiffres", "description": "Lister les chiffres utiles", "agent": "recherche",
         "depend_de": [], "critere": "Au moins trois chiffres"},
        {"id": "2", "titre": "Écrire la synthèse", "description": "Écrire synthese.md", "agent": "analyste",
         "depend_de": ["1"], "critere": "Le fichier existe"},
    ]
}  # fmt: skip

PAGE = (Path(__file__).parent / "prototype.html").read_text(encoding="utf-8")

app = FastAPI()


def check_key(request: Request) -> None:
    if request.headers.get("authorization") != "Bearer cle-de-demonstration":
        raise HTTPException(401)


@app.get("/api/v1/key", dependencies=[Depends(check_key)])
async def key() -> dict[str, Any]:
    return {"data": {}}


@app.get("/api/v1/models")
async def models() -> dict[str, Any]:
    return {"data": CATALOG}


@app.get("/api/v1/images/models/{maker}/{model}/endpoints")
async def image_endpoints(maker: str, model: str) -> dict[str, Any]:
    return {"data": {"endpoints": [image_offer()]}}


@app.post("/api/v1/images", dependencies=[Depends(check_key)])
async def draw() -> dict[str, Any]:
    await asyncio.sleep(1.5)
    return {"data": [{"b64_json": base64.b64encode(PICTURE).decode()}], "usage": {"cost": 0.021}}


def reply(body: dict[str, Any]) -> Reply:
    system, last = str(body["messages"][0]["content"]), body["messages"][-1]
    offered = {t["function"]["name"] for t in body.get("tools") or []}
    if "Tu tiens le résumé" in system:
        return Reply("**Projet** : un jeu de cartes, 54 cartes, livraison en mars.\n\n**En cours** : choisir le papier.")
    if "agent planificateur" in system:
        return Reply(json.dumps(PLAN))
    if "agent vérificateur" in system:
        return Reply(json.dumps({"conforme": True, "problemes": []}))
    if "Tu es l'orchestrateur" in system:
        return Reply("## Synthèse\n\nLes deux tâches sont terminées. Le fichier `synthese.md` contient le résultat.")
    if "agent analyste" in system and last["role"] != "tool":
        return Reply("", tools=[("workspace_write", {"path": "synthese.md", "content": "# Synthèse\n"})])
    if "budget en Excel" in str(last["content"]):
        sheet = "Poste;Montant\nLoyer;700\nCourses;320\nTotal;=SUM(B2:B3)"
        return Reply("", tools=[("file_create", {"name": "budget.xlsx", "content": sheet})])
    if last["role"] == "tool" and last["content"].startswith("budget.xlsx"):
        return Reply("Ton budget est prêt : loyer, courses et total calculé par une formule.")
    if str(last["content"]).startswith("Dessine"):
        drawing = {"prompt": "A young mage with indigo hair", "title": "Mage aux anneaux", "format": "3:4"}
        return Reply("", tools=[("image_create", drawing)])
    if last["role"] == "tool" and last["content"].startswith("Image «"):
        return Reply("Voici ta magicienne, entourée de ses deux anneaux.")
    if "POC" in str(last["content"]):
        page = PAGE.replace("COULEUR", "#4a2bc2").replace("SUITE", "")
        return Reply("", tools=[("file_create", {"name": "compteur.html", "content": page})])
    if str(last["content"]).startswith("Passe le fond en vert"):
        assert "Compteur</h1>" in system, "la page à modifier doit être relue en entier"
        page = PAGE.replace("COULEUR", "#0f7a4a").replace("SUITE", "\nfonctionInconnue();")
        return Reply("", tools=[("file_create", {"name": "compteur.html", "content": page})])
    if last["role"] == "tool" and last["content"].startswith("compteur.html"):
        return Reply("Voilà ton prototype. Touche le bouton pour compter.")
    if "version de Python" in str(last["content"]) and last["role"] == "user":
        return Reply("", tools=[("web_search", {"query": "dernière version stable de Python"})])
    if last["role"] == "tool" and "web_search" in last["content"]:
        return Reply("La dernière version est **Python 3.15.3**, d'après [python.org](https://www.python.org/downloads/).")
    if "business plan" in str(last["content"]) and last["role"] == "user" and "mission_propose" in offered:
        steps = ["Étudier le marché local", "Chiffrer le lancement", "Rédiger le business plan"]
        return Reply("", tools=[("mission_propose", {"title": "Business plan du café", "objective": "Un café-lecture.",
                                                     "steps": steps})])  # fmt: skip
    if "PANNE" in str(last["content"]):
        return Reply(status=500)
    return Reply(ANSWER)


@app.post("/api/v1/chat/completions", dependencies=[Depends(check_key)])
async def chat(request: Request) -> Any:
    body = await request.json()
    if is_search(body):
        await asyncio.sleep(1.5)
        return search_result()
    raw = Upstream().openai(reply(body))
    if raw.status_code != 200:
        raise HTTPException(raw.status_code)

    async def slow():
        for block in raw.text.split("\n\n"):
            yield block + "\n\n"
            await asyncio.sleep(0.02)

    return StreamingResponse(slow(), media_type="text/event-stream")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8099, log_level="warning")
