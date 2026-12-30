"""Outils intégrés. Chacun déclare ses paramètres, ses permissions et son niveau de risque."""

import ast
import asyncio
import base64
import operator
import re
import smtplib
import uuid
from collections.abc import Callable
from dataclasses import replace
from email.message import EmailMessage
from html.parser import HTMLParser
from pathlib import Path
from textwrap import shorten
from typing import Any

import httpx
from sqlalchemy import select

from app.core.config import get_settings
from app.core.errors import AiraError
from app.database.session import session_maker
from app.documents import tables
from app.documents.render import clean_name, render
from app.documents.service import read_document, search_documents
from app.memory.service import search_memories
from app.models import Document
from app.providers.registry import http_client
from app.services import google
from app.tools.base import Risk, ToolContext, ToolSpec
from app.tools.device import device_call, window_call
from app.tools.home import ACTIONS, COLORS, KINDS, READINGS, home_act, home_camera, home_status, home_unavailable
from app.tools.net import safe_get
from app.tools.weather import weather

RESEARCH, DEV, ANALYST, CHECKER, PLANNER = (
    "recherche", "developpeur", "analyste", "verificateur", "planificateur",
)  # fmt: skip
EVERYONE = frozenset({RESEARCH, DEV, ANALYST, CHECKER, PLANNER, "assistant"})


def schema(required: list[str], **props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


def string(description: str, max_length: int = 4000) -> dict[str, Any]:
    return {"type": "string", "description": description, "minLength": 1, "maxLength": max_length}


# --- Recherche Web -----------------------------------------------------------------------------------


def search_unavailable() -> str | None:
    s = get_settings()
    if s.search_provider == "none":
        return "la recherche Web est désactivée sur ce serveur"
    if s.search_provider == "openrouter":
        return None
    if s.search_provider == "searxng":
        return None if s.searxng_url else "SEARXNG_URL n'est pas défini"
    return None if s.search_api_key else "SEARCH_API_KEY n'est pas défini"


async def web_results(query: str, count: int = 6) -> list[dict[str, str]]:
    s, client = get_settings(), http_client()
    key = s.search_api_key.get_secret_value() if s.search_api_key else ""
    try:
        if s.search_provider == "tavily":
            r = await client.post(
                "https://api.tavily.com/search", json={"query": query, "max_results": count},
                headers={"Authorization": f"Bearer {key}"}, timeout=30,
            )  # fmt: skip
            r.raise_for_status()
            items = [(i["title"], i["url"], i.get("content", "")) for i in r.json()["results"]]
        elif s.search_provider == "brave":
            r = await client.get(
                "https://api.search.brave.com/res/v1/web/search", params={"q": query, "count": count},
                headers={"X-Subscription-Token": key}, timeout=30,
            )  # fmt: skip
            r.raise_for_status()
            found = (r.json().get("web") or {}).get("results", [])
            items = [(i["title"], i["url"], i.get("description", "")) for i in found]
        else:
            r = await client.get(
                f"{(s.searxng_url or '').rstrip('/')}/search", params={"q": query, "format": "json"}, timeout=30
            )
            r.raise_for_status()
            items = [(i["title"], i["url"], i.get("content", "")) for i in r.json()["results"][:count]]
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        raise AiraError("Le moteur de recherche ne répond pas correctement.") from exc
    return [{"title": t, "url": u, "excerpt": re.sub(r"<[^>]+>", "", c)[:1200]} for t, u, c in items]


async def web_search(ctx: ToolContext, a: dict[str, Any]) -> str:
    summary = ""
    if get_settings().search_provider == "openrouter":
        from app.services import llm, web

        call = ctx.call or llm.CallContext(ctx.user_id, ctx.privacy, mission_id=ctx.mission_id, agent=ctx.agent)
        found, cost = await web.search(call, a["query"])
        ctx.costs.append(cost)
        results, summary = found.results, f"Synthèse du moteur : {found.text.strip()}\n\n" if found.text.strip() else ""
    else:
        results = await web_results(a["query"])
    if not results:
        return "Aucun résultat."
    ctx.known_urls.update(r["url"] for r in results)
    ctx.sources += [r["url"] for r in results]
    return summary + "\n\n".join(f"[{i}] {r['title']}\n{r['url']}\n{r['excerpt']}" for i, r in enumerate(results, 1))


async def mail_search(ctx: ToolContext, a: dict[str, Any]) -> str:
    return await google.search_mail(ctx.user_id, a["query"], a.get("limit", 8))


async def mail_read(ctx: ToolContext, a: dict[str, Any]) -> str:
    return await google.read_mail(ctx.user_id, a["id"])


async def agenda_list(ctx: ToolContext, a: dict[str, Any]) -> str:
    return await google.read_agenda(ctx.user_id, a["start"], a["end"], a.get("query", ""))


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "form"}

    def __init__(self) -> None:
        super().__init__()
        self.depth, self.parts = 0, []  # type: ignore[var-annotated]

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        self.depth += tag in self.SKIP
        if tag in ("p", "br", "li", "tr", "h1", "h2", "h3", "h4", "div"):
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self.SKIP and self.depth:
            self.depth -= 1

    def handle_data(self, data: str) -> None:
        if not self.depth:
            self.parts.append(data)


def html_text(html: str) -> str:
    parser = _Text()
    parser.feed(html)
    return re.sub(r"[ \t]+", " ", re.sub(r"\s*\n\s*\n\s*", "\n\n", "".join(parser.parts))).strip()


async def web_fetch(ctx: ToolContext, a: dict[str, Any]) -> str:
    url, ctype, body = await safe_get(a["url"])
    if "pdf" in ctype:
        from app.documents.extract import extract

        _, sections = await asyncio.to_thread(extract, "page.pdf", body)
        text = "\n".join(f"[{s.location}] {s.text}" for s in sections)
    elif ctype and not re.search(r"text|json|xml", ctype):
        raise AiraError("Ce type de contenu n'est pas lisible.")
    else:
        text = body.decode("utf-8", "replace")
        if "html" in ctype or "<html" in text[:500].lower():
            text = html_text(text)
    ctx.sources.append(a["url"])
    text = re.sub(r"[ \t]+", " ", re.sub(r"\s*\n\s*\n\s*", "\n\n", text)).strip()
    return f"Source : {url}\n\n{text}"


def fetch_risk(ctx: ToolContext, a: dict[str, Any]) -> Risk:
    # Une URL forgée par le modèle peut servir à exfiltrer des données dans ses paramètres.
    return "low" if a.get("url") in ctx.known_urls else "medium"


# --- Documents et mémoire ----------------------------------------------------------------------------


async def documents_search(ctx: ToolContext, a: dict[str, Any]) -> str:
    async with session_maker()() as db:
        hits = await search_documents(
            db, ctx.user_id, a["query"], privacy=ctx.privacy, project_id=ctx.project_id, limit=8, elsewhere=True
        )
        await db.commit()
    return (
        "\n\n".join(
            f"[{h['document']}, {h['location'] or 'extrait'} {h['position']}] (id {h['document_id']})\n{h['content']}"
            for h in hits
        )
        or "Aucun passage pertinent dans la bibliothèque."
    )


async def document_read(ctx: ToolContext, a: dict[str, Any]) -> str:
    try:
        doc_id = uuid.UUID(a["document_id"])
    except ValueError as exc:
        raise AiraError("Identifiant de document invalide.") from exc
    async with session_maker()() as db:
        from app.documents.service import get_document, reserved
        from app.privacy.policy import rules

        doc = await get_document(db, ctx.user_id, doc_id)
        if doc.local_only and rules(ctx.privacy).external_models:
            raise AiraError("Ce document est réservé au mode 100 % local.")
        if rules(ctx.privacy).external_models and await db.scalar(
            select(Document.id).where(Document.id == doc_id, reserved())
        ):
            raise AiraError("Ce document contient des données réservées à sa conversation.")
        parts = await read_document(db, ctx.user_id, doc_id, a.get("offset", 0), 10)
    return "\n\n".join(f"[{p.position}] {p.content}" for p in parts) or "Fin du document."


async def memory_search(ctx: ToolContext, a: dict[str, Any]) -> str:
    async with session_maker()() as db:
        found = await search_memories(
            db, ctx.user_id, a["query"], privacy=ctx.privacy, include_sensitive=False, project_id=ctx.project_id
        )
        await db.commit()
    return "\n".join(f"- ({m.category}) {m.content}" for m in found) or "Aucun souvenir pertinent."


# --- Calcul ------------------------------------------------------------------------------------------

OPS: dict[type, Any] = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.USub: operator.neg, ast.UAdd: operator.pos,
}  # fmt: skip


def evaluate(expression: str) -> float:
    def walk(n: ast.AST) -> float:
        if isinstance(n, ast.Expression):
            return walk(n.body)
        if isinstance(n, ast.Constant) and type(n.value) in (int, float):
            return n.value  # type: ignore[return-value]
        if isinstance(n, ast.BinOp) and type(n.op) is ast.Pow:
            base, exp = walk(n.left), walk(n.right)
            if abs(exp) > 200 or abs(base) > 1e6:
                raise AiraError("Puissance trop grande.")
            return base**exp
        if isinstance(n, ast.BinOp) and type(n.op) in OPS:
            return OPS[type(n.op)](walk(n.left), walk(n.right))
        if isinstance(n, ast.UnaryOp) and type(n.op) in OPS:
            return OPS[type(n.op)](walk(n.operand))
        raise AiraError("Seules les opérations arithmétiques sont acceptées.")

    try:
        return walk(ast.parse(expression, mode="eval"))
    except (SyntaxError, ZeroDivisionError, OverflowError, RecursionError) as exc:
        raise AiraError("Calcul impossible.") from exc


async def data_query(ctx: ToolContext, a: dict[str, Any]) -> str:
    return await tables.query(a["sql"], ctx.tables)


async def calculator(_: ToolContext, a: dict[str, Any]) -> str:
    return str(evaluate(a["expression"]))


# --- Espace de travail de la mission -----------------------------------------------------------------


def inside(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root) or path == root:
        raise AiraError("Chemin hors de l'espace de travail.")
    return path


def workspace_files(root: Path) -> dict[str, Path]:
    return {str(p.relative_to(root)): p for p in sorted(root.rglob("*")) if p.is_file() and not p.is_symlink()}


async def workspace_list(ctx: ToolContext, _: dict[str, Any]) -> str:
    files = workspace_files(ctx.workspace)
    return "\n".join(f"{n} ({p.stat().st_size} o)" for n, p in files.items()) or "Espace de travail vide."


async def workspace_read(ctx: ToolContext, a: dict[str, Any]) -> str:
    path = inside(ctx.workspace, a["path"])
    if not path.is_file():
        raise AiraError("Fichier introuvable.")
    if path.suffix.lower() in (".pdf", ".docx", ".xlsx", ".pptx"):
        from app.documents.extract import extract

        _, sections = await asyncio.to_thread(extract, path.name, path.read_bytes())
        return "\n\n".join(s.text for s in sections)
    return path.read_text(errors="replace")


async def file_create(ctx: ToolContext, a: dict[str, Any]) -> str:
    name, files = clean_name(a["name"]), a.get("files")
    content = a.get("content", "")
    data = await asyncio.to_thread(render, name, content, encoding=a.get("encoding", "text"), files=files)
    if ctx.outbox is None:
        root = ctx.workspace
        if sum(p.stat().st_size for p in workspace_files(root).values()) + len(data) > 50_000_000:
            raise AiraError("L'espace de travail est plein.")
        inside(root, name).write_bytes(data)
        return f"{name} créé ({len(data)} octets). Il sera joint au rapport."
    if len(ctx.outbox) >= MAX_FILES:
        raise AiraError(f"{MAX_FILES} fichiers au maximum par réponse. Regroupe-les dans un zip.")
    if files:
        source = "\n".join(f["name"] for f in files)
    else:
        source = "" if a.get("encoding") == "base64" else content
    ctx.outbox[:] = [f for f in ctx.outbox if f[0] != name] + [(name, data, source)]
    return f"{name} créé ({len(data)} octets) et joint à ta réponse. L'utilisateur a déjà le bouton pour l'ouvrir."


async def image_create(ctx: ToolContext, a: dict[str, Any]) -> str:
    if ctx.painter is None or ctx.outbox is None:
        raise AiraError("Les images se créent dans une conversation.")
    if len(ctx.outbox) >= MAX_IMAGES:
        raise AiraError(f"{MAX_IMAGES} images au maximum par réponse.")
    data, ext = await ctx.painter(a["prompt"], a.get("format", "1:1"), a.get("edit", False), a.get("aira"))
    stem = clean_name(re.sub(r"[./\\]", " ", a.get("title", "image")) + ".png")[:-4]
    taken = {f[0].rsplit(".", 1)[0] for f in ctx.outbox}
    name = next(n for n in [stem, *(f"{stem} {i}" for i in range(2, 99))] if n not in taken) + f".{ext}"
    ctx.outbox.append((name, data, ""))
    return f"Image « {name} » créée. Elle est déjà affichée à l'utilisateur sous ta réponse."


async def mission_propose(ctx: ToolContext, a: dict[str, Any]) -> str:
    """Ne lance rien : la conversation affiche la proposition et attend l'accord de l'utilisateur."""
    # Un modèle bavard ne doit pas faire échouer la proposition : l'affichage est abrégé, l'équipe reçoit tout.
    steps = [" ".join(s.split()) for s in a["steps"]]
    ctx.proposal = {
        "title": shorten(a["title"], 100, placeholder="…"),
        "objective": a["objective"] + "\n\nÉtapes annoncées :\n" + "\n".join(f"- {s}" for s in steps),
        "steps": [shorten(s, 140, placeholder="…") for s in steps],
    }
    return "Proposition affichée. Attends la réponse de l'utilisateur."


async def workspace_write(ctx: ToolContext, a: dict[str, Any]) -> str:
    root = ctx.workspace
    path = inside(root, a["path"])
    if sum(p.stat().st_size for p in workspace_files(root).values()) + len(a["content"]) > 20_000_000:
        raise AiraError("L'espace de travail est plein.")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(a["content"])
    return f"{a['path']} écrit ({len(a['content'])} caractères)."


async def workspace_delete(ctx: ToolContext, a: dict[str, Any]) -> str:
    path = inside(ctx.workspace, a["path"])
    if not path.is_file():
        raise AiraError("Fichier introuvable.")
    path.unlink()
    return f"{a['path']} supprimé."


async def terminal_run(ctx: ToolContext, a: dict[str, Any]) -> str:
    """Délègue à un conteneur séparé, sans réseau ni accès à l'hôte. Les fichiers font l'aller-retour."""
    s, root = get_settings(), ctx.workspace
    files = {n: base64.b64encode(p.read_bytes()).decode() for n, p in workspace_files(root).items()}
    timeout = min(a.get("timeout", 60), 120)
    try:
        r = await http_client().post(
            f"{(s.sandbox_url or '').rstrip('/')}/run",
            json={"command": a["command"], "files": files, "timeout": timeout},
            headers={"Authorization": f"Bearer {s.sandbox_token.get_secret_value() if s.sandbox_token else ''}"},
            timeout=timeout + 150,
        )
        r.raise_for_status()
        out = r.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise AiraError("Le bac à sable ne répond pas.") from exc
    for name, content in out.get("files", {}).items():
        path = inside(root, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(content))
    for name in out.get("deleted", []):
        inside(root, name).unlink(missing_ok=True)
    return f"Code de sortie : {out['exit_code']}\n--- stdout\n{out['stdout']}\n--- stderr\n{out['stderr']}"


# --- Services externes -------------------------------------------------------------------------------


def github_unavailable() -> str | None:
    return None if get_settings().github_token else "GITHUB_TOKEN n'est pas défini"


async def _github(method: str, path: str, **kw: Any) -> httpx.Response:
    token = get_settings().github_token
    try:
        r = await http_client().request(
            method, f"https://api.github.com/{path}", timeout=30,
            headers={"Authorization": f"Bearer {token.get_secret_value() if token else ''}",
                     "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}, **kw,
        )  # fmt: skip
    except httpx.HTTPError as exc:
        raise AiraError("GitHub est injoignable.") from exc
    if r.status_code >= 400:
        raise AiraError(f"GitHub a répondu {r.status_code}.")
    return r


REPO = {"type": "string", "pattern": r"^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", "description": "propriétaire/dépôt"}


async def github_read(_: ToolContext, a: dict[str, Any]) -> str:
    path = a.get("path", "").strip("/")
    if ".." in path.split("/") or re.search(r"[?#%]", path):
        raise AiraError("Chemin invalide.")
    params = {"ref": a["ref"]} if a.get("ref") else {}
    data = (await _github("GET", f"repos/{a['repository']}/contents/{path}", params=params)).json()
    if isinstance(data, list):
        return "\n".join(f"{i['type']:5} {i['path']} ({i['size']} o)" for i in data)
    if data.get("encoding") != "base64":
        raise AiraError("Fichier trop volumineux ou illisible.")
    return base64.b64decode(data["content"]).decode(errors="replace")


async def github_create_issue(_: ToolContext, a: dict[str, Any]) -> str:
    r = await _github("POST", f"repos/{a['repository']}/issues", json={"title": a["title"], "body": a["body"]})
    return f"Ticket créé : {r.json()['html_url']}"


def smtp_unavailable() -> str | None:
    s = get_settings()
    return None if s.smtp_host and s.smtp_from else "l'envoi d'e-mails (SMTP) n'est pas configuré"


async def email_send(_: ToolContext, a: dict[str, Any]) -> str:
    s = get_settings()
    msg = EmailMessage()
    try:
        msg["From"], msg["To"], msg["Subject"] = s.smtp_from, a["to"], a["subject"]
    except ValueError as exc:
        raise AiraError("Destinataire ou objet invalide.") from exc
    msg.set_content(a["body"])

    def send() -> None:
        with smtplib.SMTP(s.smtp_host or "", s.smtp_port, timeout=30) as smtp:
            smtp.starttls()
            if s.smtp_username and s.smtp_password:
                smtp.login(s.smtp_username, s.smtp_password.get_secret_value())
            smtp.send_message(msg)

    try:
        await asyncio.to_thread(send)
    except (OSError, smtplib.SMTPException) as exc:
        raise AiraError("L'e-mail n'a pas pu être envoyé.") from exc
    return f"E-mail envoyé à {a['to']}."


def sandbox_unavailable() -> str | None:
    s = get_settings()
    return None if s.sandbox_url and s.sandbox_token else "le bac à sable n'est pas démarré"


PATH = string("Chemin relatif dans l'espace de travail", 300)
WORKERS = frozenset({DEV, ANALYST})
MAX_FILES = 10
MAX_IMAGES = 4
IMAGE_FORMATS = ["1:1", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"]
ENCODING = {"type": "string", "enum": ["text", "base64"], "description": "base64 pour un contenu binaire"}
PC_PATH = string("Chemin donné par le PC, qui commence par le nom du dossier autorisé : Documents/Factures/mai.pdf", 1000)
PC_CONSENT = "Dans les dossiers autorisés. Ton accord est demandé sur le PC à chaque fois."


def pc_tool(
    name: str, label: str, description: str, parameters: dict[str, Any], permission: str, conditions: str,
    dynamic_risk: Callable[[ToolContext, dict[str, Any]], Risk] | None = None,
) -> ToolSpec:  # fmt: skip
    """Risque « low » : le contrôle et l'accord ont lieu sur le PC, là où l'utilisateur voit ce qui va changer."""
    return ToolSpec(
        name, label, description, parameters, [permission], "low", device_call, conditions,
        agents=frozenset({"assistant"}), dynamic_risk=dynamic_risk,
    )  # fmt: skip


def numbers(count: int, description: str) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "number"}, "minItems": count, "maxItems": count, "description": description}


# Une forme d'un objet 3D. Le compagnon contrôle les mesures et explique au modèle ce qu'il doit corriger.
PART = schema(
    ["shape"],
    shape={"type": "string", "enum": ["box", "cylinder", "sphere", "torus", "extrude", "lathe", "text"],
           "description": "box : size. cylinder : radius, height, radius_top pour un cône, sides pour un prisme. "
                          "sphere : size, trois diamètres. torus : radius, tube. extrude : contour points [x, y] "
                          "monté sur height. lathe : profil points [rayon, z] tourné autour de l'axe z. "
                          "text : text, letter, height"},
    op={"type": "string", "enum": ["add", "cut", "keep"],
        "description": "add ajoute, cut creuse ce qui précède, keep ne garde que la partie commune"},
    at=numbers(3, "Centre de la forme [x, y, z]. Pour extrude et lathe, origine des points. z monte, l'avant est vers -y"),
    rotate=numbers(3, "Angles en degrés autour de x, y puis z, autour de at"),
    size=numbers(3, "Largeur x, profondeur y, hauteur z"),
    radius={"type": "number"}, radius_top={"type": "number"}, tube={"type": "number", "description": "Rayon du boudin"},
    height={"type": "number", "description": "Hauteur selon z, ou épaisseur d'un texte"},
    sides={"type": "integer", "description": "6 pour un hexagone"},
    round={"type": "number", "description": "Arrondi des arêtes (box, cylinder, extrude)"},
    points={"type": "array", "maxItems": 400, "items": {"type": "array", "items": {"type": "number"}}},
    text={"type": "string", "maxLength": 60},
    letter={"type": "number", "description": "Hauteur des majuscules. Le texte est à plat, lisible du dessus : rotate "
                                             "[90, 0, 0] le met sur une face avant"},
    repeat={"type": "object", "additionalProperties": False, "description": "Copies régulières",
            "properties": {"count": {"type": "integer", "description": "Nombre total"},
                           "step": numbers(3, "Décalage entre deux copies"),
                           "turn": {"type": "number", "description": "Degrés autour de l'axe z, entre deux copies"}}},
)  # fmt: skip


PC_TOOLS: dict[str, ToolSpec] = {
    t.name: t
    for t in [
        pc_tool(
            "pc_access", "PC : accès à un dossier", "Demande à l'utilisateur d'autoriser un dossier de son PC.",
            schema(["folder", "reason"], folder=string("Dossier souhaité, par exemple Documents ou Téléchargements", 120),
                   reason=string("Pourquoi, en une phrase courte adressée à l'utilisateur", 300)),
            "pc:demander", "Tu choisis toi-même le dossier sur ton PC.",
        ),
        pc_tool(
            "pc_search", "PC : recherche de fichiers", "Cherche des fichiers du PC par leur nom et leur texte.",
            schema(["query"], query=string("Mots à trouver, tous exigés", 200),
                   folder={"type": "string", "maxLength": 1000, "description": "Dossier où chercher, sinon tous"}),
            "pc:lire", "Dans les dossiers autorisés, hors fichiers sensibles.",
        ),
        pc_tool(
            "pc_list", "PC : contenu d'un dossier", "Liste un dossier autorisé du PC.", schema(["path"], path=PC_PATH),
            "pc:lire", "Dans les dossiers autorisés, hors fichiers sensibles.",
        ),
        pc_tool(
            "pc_read", "PC : lecture d'un fichier", "Lit un fichier du PC : texte, PDF, Word, Excel ou PowerPoint.",
            schema(["path"], path=PC_PATH, start={"type": "integer", "minimum": 0, "description": "Caractère de départ"}),
            "pc:lire", "Dans les dossiers autorisés, hors fichiers sensibles. Le texte lu est envoyé au modèle.",
        ),
        pc_tool(
            "pc_write", "PC : écriture d'un fichier", "Crée un fichier texte sur le PC, ou remplace tout son contenu.",
            schema(["path", "content"], path=PC_PATH, content={"type": "string", "maxLength": 200_000}),
            "pc:ecrire", PC_CONSENT,
        ),
        pc_tool(
            "pc_move", "PC : déplacement d'un fichier", "Déplace ou renomme un fichier ou un dossier du PC.",
            schema(["path", "to"], path=PC_PATH, to=string("Nouveau chemin complet, nom compris", 1000)),
            "pc:ecrire", PC_CONSENT,
        ),
        pc_tool(
            "pc_delete", "PC : mise à la corbeille", "Met un fichier ou un dossier du PC à la corbeille.",
            schema(["path"], path=PC_PATH), "pc:supprimer", PC_CONSENT,
        ),
        pc_tool(
            "pc_open", "PC : ouverture d'un dossier",
            "Ouvre un dossier dans l'Explorateur Windows, devant l'utilisateur, ou y montre un fichier sans le lancer.",
            schema(["path"], path=string(
                "Dossier utilisateur, Bureau, Documents, Téléchargements, Images, Musique ou Vidéos, même non autorisés. "
                "Sinon, un chemin donné par le PC, dans un dossier autorisé", 1000)),
            "pc:montrer", "Affiche une fenêtre sur ton PC. Aucun programme n'est lancé, et Aira n'en lit rien.",
        ),
        pc_tool(
            "pc_launch", "PC : lancement d'une application", "Lance une application installée sur le PC, par son nom.",
            schema(["app"], app=string("Nom dans le menu Démarrer, sans chemin ni argument : Bloc-notes, Spotify…", 120)),
            "pc:lancer", "Applications du menu Démarrer seulement, sans commande. Aira dit ce qu'elle ouvre.",
        ),
        pc_tool(
            "pc_music", "PC : musique",
            "Lance un artiste, un titre ou un album dans Amazon Music sur le PC, ou commande la musique en cours. Rend ce "
            "qui joue vraiment.",
            schema(["action"],
                   action={"type": "string", "enum": ["play", "resume", "pause", "next", "previous", "now"], "description":
                           "play : chercher artist, title ou album et le jouer. resume : reprendre. now : dire ce qui joue"},
                   artist=string("Pour play : nom de l'artiste, bien écrit (The Weeknd, pas the weekend)", 80),
                   title=string("Pour play : titre du morceau, seulement s'il est demandé", 80),
                   album=string("Pour play : nom de l'album, seulement si un album est demandé", 80)),
            "pc:musique", "Amazon Music passe devant pendant la recherche. Aira ne change ni ton compte ni tes playlists.",
        ),
        pc_tool(
            "pc_browse", "PC : ouverture d'une page Web", "Ouvre une page Web dans le navigateur du PC.",
            schema(["url"], url={**string("Adresse exacte, telle que web_search ou l'utilisateur l'a donnée", 2000),
                                 "pattern": "^https?://"}),
            "pc:montrer", "Seulement une adresse trouvée par une recherche ou donnée par toi. Aira n'en lit rien.",
            fetch_risk,
        ),
        pc_tool(
            "pc_apps", "PC : logiciels installés",
            "Liste les logiciels installés sur le PC, et rend ce que tu as déjà appris de celui que tu nommes.",
            schema([], query=string("Nom ou début du nom d'un logiciel, sinon tous", 120)),
            "pc:logiciels", "Les noms du menu Démarrer sont envoyés au modèle.",
        ),
        pc_tool(
            "pc_learn", "PC : apprendre un logiciel",
            "Retient comment se servir d'un logiciel du PC. Remplace la note précédente.",
            schema(["app", "note"], app=string("Nom exact du logiciel installé", 120),
                   note=string("Ce qui servira ensuite : version, menus, raccourcis, réglages, page officielle", 3000)),
            "pc:apprendre", "La note est gardée avec tes souvenirs. Ton accord est demandé à chaque fois.",
        ),
        pc_tool(
            "pc_type", "PC : saisie de texte",
            "Saisit un texte là où se trouve le curseur dans une fenêtre du PC, sans appuyer sur Entrée.",
            schema(["text"], text=string("Texte exact à saisir", 5000),
                   window={"type": "string", "maxLength": 200, "description":
                           "Mot du titre de la fenêtre ou nom de l'application, sinon la dernière fenêtre utilisée"}),
            "pc:saisir",
            "Jamais dans un terminal ni un champ de mot de passe. Ton accord est demandé sur le PC à chaque fois.",
        ),
        replace(pc_tool(
            "pc_look", "PC : lecture d'une fenêtre",
            "Prend la main sur une application ouverte et lit ce que montre sa fenêtre : éléments numérotés et valeurs.",
            schema([], window=string("Mot du titre ou nom de l'application. À omettre si elle est déjà en main", 200),
                   picture={"type": "boolean", "description": "true pour recevoir aussi l'image si le texte ne suffit pas"}),
            "pc:controler", "Une fenêtre à la fois. Navigateurs, terminaux et coffres de mots de passe restent fermés.",
        ), handler=window_call),
        replace(pc_tool(
            "pc_act", "PC : geste dans une fenêtre",
            "Fait un seul geste dans la fenêtre lue par pc_look, puis rend ce qu'elle montre ensuite.",
            schema(["gesture"],
                   gesture={"type": "string", "enum": ["click", "fill", "choose", "scroll"], "description":
                            "click : cliquer. fill : remplacer la valeur d'un champ ou d'un curseur par text. choose : "
                            "ouvrir une liste ou un menu et y prendre l'entrée nommée text. scroll : faire défiler"},
                   item={"type": "integer", "minimum": 0, "description": "Numéro de l'élément, d'après la dernière lecture"},
                   x={"type": "integer", "minimum": 0, "description": "Sans numéro : position dans l'image, en pixels"},
                   y={"type": "integer", "minimum": 0},
                   text=string("Valeur ou nom exact de l'entrée", 2000),
                   direction={"type": "string", "enum": ["up", "down"]},
                   change={"type": "string", "maxLength": 300, "description":
                           "Ce que ce geste modifie, en une phrase pour l'utilisateur. Vide s'il ne fait que naviguer"},
                   picture={"type": "boolean", "description": "true pour recevoir aussi l'image ensuite"}),
            "pc:controler", "Changer un réglage demande ton accord. Ni mot de passe, ni paiement.",
        ), handler=window_call),
        pc_tool(
            "pc_3d_create", "PC : objet 3D dans Blender",
            "Construit un objet 3D imprimable dans Blender, montre son aperçu à l'utilisateur et l'enregistre en STL s'il "
            "accepte. Les formes s'assemblent dans l'ordre de parts, en millimètres.",
            schema(["name", "parts"], name=string("Nom court de l'objet. Le même nom remplace le brouillon précédent", 60),
                   parts={"type": "array", "minItems": 1, "maxItems": 80, "items": PART},
                   soften={"type": "number", "minimum": 0, "maximum": 10,
                           "description": "Fond les formes entre elles, pour un personnage ou un animal : 1 à 4. Sinon 0"},
                   separate={"type": "boolean", "description": "true si l'objet doit avoir plusieurs morceaux séparés"}),
            "pc:objets", "Blender n'exécute aucun code écrit par le modèle. Rien n'est enregistré sans ton accord.",
        ),
        pc_tool(
            "pc_character", "PC : personnage 3D avec ComfyUI",
            "Crée une figurine imprimable d'un personnage, d'un animal ou d'une créature que tu inventes : ComfyUI la "
            "dessine sur le PC, l'utilisateur choisit l'image, puis elle est sculptée en 3D. Le travail commence après ta "
            "réponse et dure plusieurs minutes. Jamais un personnage connu (jeu, film, dessin animé, marque).",
            schema(["name"], name=string("Nom court et original de la figurine", 60),
                   look=string("En anglais, par petits groupes de mots : espèce, forme du corps, couleurs, visage, tenue. "
                               "Aucun nom de personnage, de série, de marque ni d'artiste. À omettre avec own_picture", 600),
                   own_picture={"type": "boolean", "description":
                                "true si l'utilisateur veut partir de son propre dessin : il choisira le fichier sur le PC"},
                   height={"type": "number", "minimum": 20, "maximum": 250, "description": "Hauteur en mm, sinon 80"}),
            "pc:objets", "Tout se fait sur ton PC. Rien n'est sculpté ni enregistré sans ton accord.",
        ),
        pc_tool(
            "pc_3d_read", "PC : objets 3D déjà faits",
            "Relit la description d'un objet déjà fait, pour le modifier avec pc_3d_create. Sans nom, liste les objets.",
            schema([], name={"type": "string", "maxLength": 60}), "pc:objets", "Seulement les objets faits par Aira.",
        ),
        pc_tool(
            "pc_3d_print", "PC : préparation d'une impression 3D",
            "Règle une pièce dans OrcaSlicer, avec les profils de l'utilisateur et les réglages donnés ici, annonce la "
            "durée et le filament, puis ouvre OrcaSlicer. Sert aux objets d'Aira et aux pièces de l'utilisateur (STL, 3MF, "
            "OBJ) : sans name ni path, il choisit lui-même son fichier. L'utilisateur lance lui-même l'impression.",
            schema([], name={"type": "string", "maxLength": 60, "description": "Objet d'Aira, ou pièce déjà préparée"},
                   path={"type": "string", "maxLength": 1000,
                         "description": "Fichier de l'utilisateur, seulement si pc_list ou pc_search a donné son chemin"},
                   filament={"type": "string", "maxLength": 120, "description": "Matière ou profil : PLA, PETG, TPU…"},
                   quality={"type": "string", "maxLength": 120, "description": "Profil de qualité, s'il est précisé"},
                   printer={"type": "string", "maxLength": 120, "description": "Profil d'imprimante, si plusieurs"},
                   infill={"type": "integer", "minimum": 0, "maximum": 100, "description": "Remplissage, en %"},
                   pattern={"type": "string", "description": "Motif du remplissage",
                            "enum": ["cubic", "adaptivecubic", "gyroid", "grid", "honeycomb", "3dhoneycomb", "triangles",
                                     "tri-hexagon", "rectilinear", "crosshatch", "concentric", "lightning"]},
                   walls={"type": "integer", "minimum": 1, "maximum": 30, "description": "Contours (parois)"},
                   top_layers={"type": "integer", "minimum": 0, "maximum": 50},
                   bottom_layers={"type": "integer", "minimum": 0, "maximum": 50},
                   layer_height={"type": "number", "minimum": 0.04, "maximum": 1, "description": "mm"},
                   supports={"type": "boolean"},
                   brim={"type": "number", "minimum": 0, "maximum": 50, "description": "Bordure en mm, 0 pour aucune"}),
            "pc:objets", "Ton accord est demandé sur le PC. L'impression ne démarre jamais seule.",
        ),
    ]
}

HOME_NAME = {"type": "string", "maxLength": 120, "description":
             "Appareil, scène ou script, avec les mots de l'utilisateur. À omettre s'il n'en nomme pas"}  # fmt: skip
HOME_ROOM = {"type": "string", "maxLength": 80, "description": "Pièce, étage ou zone, si l'utilisateur la donne"}
HOME_TOOLS: dict[str, ToolSpec] = {
    t.name: t
    for t in [
        ToolSpec(
            "home_act", "Maison : commandes",
            "Agit dans la maison par Home Assistant : lumières, chauffage, volets, prises, musique, scènes, serrures, "
            "alarme. Un ordre par action et par pièce.",
            schema(["orders"], orders={"type": "array", "minItems": 1, "maxItems": 12, "items": schema(
                ["action"],
                action={"type": "string", "enum": list(ACTIONS), "description":
                        "start lance une scène, un script ou l'aspirateur. dock le renvoie à sa base. close baisse un "
                        "volet, open le monte"},
                kind={"type": "string", "enum": list(KINDS), "description": "Genre d'appareil"},
                name=HOME_NAME, room=HOME_ROOM,
                everywhere={"type": "boolean", "description": "true s'il dit « tout » ou « partout »"},
                value={"type": "number", "description":
                       "brightness, volume, position (100 = ouvert) en %, temperature en °C"},
                color={"type": "string", "enum": list(COLORS)},
            )}),
            ["maison:agir"], "low", home_act,
            "Réservé à l'administrateur. Aira demande ton accord pour les serrures, l'alarme, le portail, le garage et les "
            "scripts. Les appareils et leur état ne sont pas envoyés aux fournisseurs d'IA.",
            untrusted_output=False, agents=frozenset({"assistant"}), unavailable=home_unavailable,
        ),
        ToolSpec(
            "home_status", "Maison : état",
            "Affiche à l'utilisateur l'état d'appareils ou de capteurs de la maison.",
            schema([], kind={"type": "string", "enum": [*(k for k in KINDS if k not in ("scene", "script")), *READINGS],
                             "description": "opening : portes et fenêtres. air : fumée, gaz, CO2"},
                   name=HOME_NAME, room=HOME_ROOM,
                   only={"type": "string", "enum": ["active", "inactive"], "description":
                         "active : seulement ce qui est allumé, ouvert ou en marche. inactive : l'inverse"}),
            ["maison:lire"], "low", home_status,
            "Réservé à l'administrateur. Le serveur répond lui-même : l'état n'est pas envoyé aux fournisseurs d'IA.",
            untrusted_output=False, agents=frozenset({"assistant"}), unavailable=home_unavailable,
        ),
        ToolSpec(
            "home_camera", "Maison : caméras",
            "Montre à l'utilisateur l'image actuelle d'une caméra de la maison, ou règle son mode confidentiel. Toi, tu ne "
            "la vois pas.",
            schema([], name=HOME_NAME, room=HOME_ROOM,
                   privacy={"type": "string", "enum": ["on", "off"], "description":
                            "Mode confidentiel : off pour l'enlever, on pour l'activer. À omettre pour voir l'image"}),
            ["maison:cameras"], "low", home_camera,
            "Réservé à l'administrateur. L'image reste sur ton serveur : aucun fournisseur d'IA ne la reçoit. Enlever le "
            "mode confidentiel demande ton accord.",
            untrusted_output=False, agents=frozenset({"assistant"}), unavailable=home_unavailable,
        ),
    ]
}

GOOGLE_RULE = (
    "Lecture seule, dans tes conversations. Le contenu ne va qu'à Gemini, directement chez Google. Aira ne peut ni envoyer, "
    "ni supprimer, ni modifier."
)
BUILTIN: dict[str, ToolSpec] = {
    t.name: t
    for t in [
        ToolSpec(
            "web_search", "Recherche Web", "Cherche sur le Web et renvoie titres, adresses et extraits.",
            schema(["query"], query=string("Requête", 400)), ["reseau"], "low", web_search,
            "Passe par ta clé OpenRouter, quelques centimes au plus par recherche.", True, True,
            frozenset({RESEARCH, DEV, "assistant"}), search_unavailable,
        ),
        ToolSpec(
            "web_fetch", "Lecture d'une page Web", "Lit le texte d'une page Web ou d'un PDF public.",
            schema(["url"], url=string("Adresse complète", 2000)), ["reseau"], "low", web_fetch,
            "Validation requise si l'adresse ne vient ni de toi ni d'une recherche.", True, True,
            frozenset({RESEARCH, DEV, "assistant"}), dynamic_risk=fetch_risk,
        ),
        ToolSpec(
            "weather", "Météo", "Donne le temps actuel et les prévisions à 7 jours d'une ville.",
            schema([], place={"type": "string", "maxLength": 120,
                              "description": "Ville, puis région ou pays s'il y a un doute. "
                                             "À omettre sans lieu précisé : la ville enregistrée est alors utilisée"},
                   home={"type": "boolean", "description": "true si l'utilisateur dit habiter ou se trouver dans cette "
                                                           "ville, pour la retenir"}),
            ["reseau"], "low", weather, "Données d'Open-Meteo, sans compte. Seul le nom de la ville est envoyé.", True, True,
            frozenset({RESEARCH, "assistant"}),
        ),
        ToolSpec(
            "documents_search", "Recherche documentaire", "Cherche des passages dans les documents importés.",
            schema(["query"], query=string("Question ou mots-clés", 1000)), ["documents:lire"], "low",
            documents_search, agents=EVERYONE,
        ),
        ToolSpec(
            "document_read", "Lecture d'un document", "Lit un document par tranches de 10 passages.",
            schema(["document_id"], document_id=string("Identifiant", 36),
                   offset={"type": "integer", "minimum": 0}), ["documents:lire"], "low", document_read,
            agents=frozenset({RESEARCH, ANALYST, CHECKER}),
        ),
        ToolSpec(
            "memory_search", "Consultation de la mémoire", "Cherche dans les souvenirs non sensibles.",
            schema(["query"], query=string("Sujet", 500)), ["memoire:lire"], "low", memory_search,
            agents=frozenset({RESEARCH, ANALYST, PLANNER}),
        ),
        ToolSpec(
            "calculator", "Calculatrice", "Évalue une expression arithmétique (+ - * / // % **).",
            schema(["expression"], expression=string("Expression", 300)), [], "low", calculator,
            untrusted_output=False, agents=EVERYONE,
        ),
        ToolSpec(
            "data_query", "Calcul sur des données", "Exécute une requête SQL SQLite de lecture sur les tableaux de la "
            "conversation, ou sans tableau pour une simulation. En plus de SQLite : median(x), stddev(x), quantile(x, 0.9), "
            "corr(x, y), pow, sqrt, exp, ln, growth(départ, pourcentage, périodes), loan_payment(capital, taux_annuel_en_%, "
            "mois), rand_uniform(min, max), rand_normal(moyenne, écart_type). 200 lignes au plus.",
            schema(["sql"], sql=string("Une seule requête SELECT ou WITH … SELECT", 8000)), [], "low", data_query,
            "Calcul fait sur ton serveur, en lecture seule. Le résultat est envoyé au modèle.",
            agents=frozenset({"assistant"}),
        ),
        ToolSpec(
            "workspace_list", "Liste des fichiers", "Liste les fichiers de la mission.", schema([]),
            ["fichiers:lire"], "low", workspace_list, agents=frozenset({DEV, ANALYST, CHECKER}),
        ),
        ToolSpec(
            "workspace_read", "Lecture d'un fichier", "Lit un fichier de la mission.", schema(["path"], path=PATH),
            ["fichiers:lire"], "low", workspace_read, agents=frozenset({DEV, ANALYST, CHECKER}),
        ),
        ToolSpec(
            "workspace_write", "Écriture d'un fichier", "Crée ou remplace un fichier de la mission.",
            schema(["path", "content"], path=PATH, content={"type": "string", "maxLength": 400_000}),
            ["fichiers:ecrire"], "low", workspace_write, "Limité au dossier isolé de la mission.",
            untrusted_output=False, agents=WORKERS,
        ),
        ToolSpec(
            "file_create", "Création d'un fichier", "Crée un vrai fichier et le joint pour l'utilisateur. "
            "L'extension du nom décide du format. pdf et docx : écris du Markdown complet. pptx : du Markdown, un "
            "titre « # » pour la couverture puis un « ## » par diapositive, avec des puces courtes. xlsx : du CSV "
            "séparé par des points-virgules, première ligne d'en-têtes, formules Excel en anglais acceptées "
            "(=SUM(B2:B9)), et une ligne « # Feuille: Nom » avant chaque feuille. zip : la liste « files ». Autres "
            "extensions (txt, md, csv, html, svg, json, py…) : le texte exact du fichier.",
            schema(["name"], name=string("Nom avec extension, par exemple rapport.pdf", 150),
                   content={"type": "string", "maxLength": 400_000, "description": "Contenu intégral du fichier"},
                   encoding=ENCODING,
                   files={"type": "array", "maxItems": 60, "description": "Fichiers d'une archive zip", "items": schema(
                       ["name", "content"], name=string("Chemin dans l'archive", 240),
                       content={"type": "string", "maxLength": 200_000}, encoding=ENCODING)}),
            ["fichiers:ecrire"], "low", file_create, "Aucun programme exécutable n'est accepté.",
            untrusted_output=False, agents=WORKERS | {RESEARCH, "assistant"},
        ),
        ToolSpec(
            "mission_propose", "Proposition d'une mission", "Propose de confier une grosse demande à une équipe d'agents "
            "(recherche, code, analyse, vérification). Rien ne démarre sans l'accord de l'utilisateur.",
            schema(["title", "objective", "steps"],
                   title=string("Titre court de la mission", 300),
                   objective=string("Tout ce que l'équipe doit savoir : but, contraintes, résultat attendu", 6000),
                   steps={"type": "array", "minItems": 2, "maxItems": 10, "items": {"type": "string", "maxLength": 1000},
                          "description": "3 à 5 grandes étapes de 12 mots au plus, compréhensibles par l'utilisateur"}),
            ["missions:proposer"], "low", mission_propose, "Une mission consomme plus de crédits qu'une réponse.",
            untrusted_output=False, agents=frozenset({"assistant"}),
        ),
        ToolSpec(
            "image_create", "Création d'une image", "Dessine une image ou retouche la précédente, et l'affiche à "
            "l'utilisateur. Un appel par image. Refuse les images sexuelles, et celles qui montrent une personne réelle "
            "dans une situation trompeuse ou dégradante.",
            schema(["prompt", "title"],
                   prompt=string("Description détaillée en anglais : sujet, style, décor, lumière, cadrage. Pour une "
                                 "retouche, seulement ce qui change et ce qui doit rester identique."),
                   title=string("Titre court, sans extension", 80),
                   format={"type": "string", "enum": IMAGE_FORMATS, "description": "Largeur:hauteur, 1:1 par défaut"},
                   edit={"type": "boolean", "description": "true pour partir de l'image que l'utilisateur vient de "
                         "joindre ou, à défaut, de la dernière image de la conversation"},
                   aira={"type": "boolean", "description": "true si l'image te montre, toi, Aira : ton apparence est "
                         "alors ajoutée d'office. Décris seulement la scène, l'action et le cadrage"}),
            ["images:creer"], "low", image_create, "La description part chez OpenRouter. Compte dans le budget.",
            untrusted_output=False, agents=frozenset({"assistant"}),
        ),
        ToolSpec(
            "workspace_delete", "Suppression d'un fichier", "Supprime un fichier de la mission.",
            schema(["path"], path=PATH), ["fichiers:supprimer"], "high", workspace_delete,
            "Validation obligatoire.", untrusted_output=False, agents=WORKERS,
        ),
        ToolSpec(
            "terminal_run", "Terminal isolé", "Exécute une commande sh sur les fichiers de la mission, sans "
            "réseau, dans un conteneur jetable (Python et outils Unix de base).",
            schema(["command"], command=string("Commande", 4000),
                   timeout={"type": "integer", "minimum": 1, "maximum": 120}),
            ["terminal"], "medium", terminal_run, "Le bac à sable Docker doit être démarré.",
            agents=frozenset({DEV, CHECKER}), unavailable=sandbox_unavailable,
        ),
        ToolSpec(
            "github_read", "Lecture GitHub", "Lit un fichier ou liste un dossier d'un dépôt GitHub.",
            schema(["repository"], repository=REPO, path={"type": "string", "maxLength": 500},
                   ref={"type": "string", "maxLength": 200}), ["github:lire"], "low", github_read,
            "GITHUB_TOKEN doit être défini.", True, True, frozenset({RESEARCH, DEV}), github_unavailable,
        ),
        ToolSpec(
            "github_create_issue", "Création d'un ticket GitHub", "Publie un ticket dans un dépôt GitHub.",
            schema(["repository", "title", "body"], repository=REPO, title=string("Titre", 250),
                   body=string("Contenu", 20000)), ["github:ecrire"], "high", github_create_issue,
            "Validation obligatoire.", True, True, frozenset({DEV}), github_unavailable,
        ),
        ToolSpec(
            "email_send", "Envoi d'un e-mail", "Envoie un e-mail en texte simple.",
            schema(["to", "subject", "body"],
                   to={"type": "string", "pattern": r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$"},
                   subject=string("Objet", 200), body=string("Message", 20000)),
            ["email:envoyer"], "high", email_send, "Validation obligatoire.", True, False,
            frozenset({DEV, ANALYST}), smtp_unavailable,
        ),
        ToolSpec(
            "mail_search", "Mails : recherche",
            "Cherche dans la boîte Gmail de l'utilisateur et renvoie expéditeur, objet, date et début de chaque mail, du "
            "plus récent au plus ancien.",
            schema(["query"],
                   query={"type": "string", "maxLength": 300, "description":
                          "Syntaxe de recherche Gmail : is:unread, from:nom, subject:mot, after:2026/12/01, in:inbox, "
                          "has:attachment. Vide : les derniers mails"},
                   limit={"type": "integer", "minimum": 1, "maximum": 15}),
            ["mails:lire"], "low", mail_search, GOOGLE_RULE, True, True, frozenset({"assistant"}),
        ),
        ToolSpec(
            "mail_read", "Mails : lecture", "Lit un mail en entier, à partir de l'id donné par mail_search.",
            schema(["id"], id={"type": "string", "pattern": "^[0-9a-zA-Z_-]{4,64}$"}),
            ["mails:lire"], "low", mail_read, GOOGLE_RULE, True, True, frozenset({"assistant"}),
        ),
        ToolSpec(
            "agenda_list", "Agenda : lecture",
            "Liste les évènements de Google Agenda entre deux jours inclus, tous agendas affichés.",
            schema(["start", "end"], start=string("Premier jour, AAAA-MM-JJ", 10),
                   end=string("Dernier jour, AAAA-MM-JJ", 10),
                   query=string("Mot à chercher, facultatif", 100)),
            ["agenda:lire"], "low", agenda_list, GOOGLE_RULE, True, True, frozenset({"assistant"}),
        ),
        *PC_TOOLS.values(),
        *HOME_TOOLS.values(),
    ]
}  # fmt: skip
