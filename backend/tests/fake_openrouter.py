"""OpenRouter simulé sur HTTP, réservé aux tests de bout en bout : python -m tests.fake_openrouter [port]"""

import asyncio
import json
import sys
from typing import Any

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse

from tests.upstream import CATALOG, Reply, Upstream

ANSWER = """Voici une fonction qui convient :

```python
def carre(n: int) -> int:
    return n * n
```

| Entrée | Sortie |
|---|---|
| 3 | 9 |

Elle fonctionne aussi avec les nombres négatifs."""
PLAN = {
    "taches": [
        {"id": "1", "titre": "Rassembler les chiffres", "description": "Lister les chiffres utiles", "agent": "recherche",
         "depend_de": [], "critere": "Au moins trois chiffres"},
        {"id": "2", "titre": "Écrire la synthèse", "description": "Écrire synthese.md", "agent": "analyste",
         "depend_de": ["1"], "critere": "Le fichier existe"},
    ]
}  # fmt: skip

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


def reply(body: dict[str, Any]) -> Reply:
    system, last = str(body["messages"][0]["content"]), body["messages"][-1]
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
    if "PANNE" in str(last["content"]):
        return Reply(status=500)
    return Reply(ANSWER)


@app.post("/api/v1/chat/completions", dependencies=[Depends(check_key)])
async def chat(request: Request) -> StreamingResponse:
    raw = Upstream().openai(reply(await request.json()))
    if raw.status_code != 200:
        raise HTTPException(raw.status_code)

    async def slow():
        for block in raw.text.split("\n\n"):
            yield block + "\n\n"
            await asyncio.sleep(0.02)

    return StreamingResponse(slow(), media_type="text/event-stream")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8099, log_level="warning")
