import io
import json

import pytest

from app.documents.extract import Section, UnsupportedDocument, chunk, extract
from tests.conftest import event
from tests.upstream import Reply


async def remember(c, content, category="technique", **kw):
    r = await c.post("/api/v1/memories", json={"content": content, "category": category, **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def upload(c, name, data, **params):
    return await c.post("/api/v1/documents", content=data, headers={"X-File-Name": name}, params=params)


async def test_memory_crud_and_isolation(alice, bob):
    m = await remember(alice, "Préfère Python")
    assert {"id", "category", "content", "created_at", "updated_at", "source", "sensitivity", "status"} <= m.keys()
    url = f"/api/v1/memories/{m['id']}"
    for r in (await bob.patch(url, json={"content": "x"}), await bob.delete(url)):
        assert r.status_code == 404
    assert (await bob.get("/api/v1/memories", params={"q": "Python"})).json()["items"] == []
    assert (await alice.patch(url, json={"status": "archived"})).json()["status"] == "archived"
    assert (await alice.get("/api/v1/memories")).json()["items"] == []
    assert (await alice.delete(url)).status_code == 204


async def test_software_notes_live_with_the_memories(registry, alice, bob, upstream):
    async def save(app, note, **kw):
        r = await alice.put("/api/v1/memories/software", json={"app": app, "note": note, **kw})
        assert r.status_code == 200, r.text

    async def notes(c):
        return {n["app"]: n["note"] for n in (await c.get("/api/v1/memories/software")).json()["items"]}

    await save("Blender", "R tourne l'objet")
    await save("Blender", "Ancienne note du PC", replace=False)  # reprise : le serveur garde la sienne
    await save("Blender_2", "autre logiciel", replace=False)
    assert await notes(alice) == {"Blender": "R tourne l'objet", "Blender_2": "autre logiciel"}
    await save("blender", "G déplace l'objet : essaie")
    assert await notes(alice) == {"blender": "G déplace l'objet : essaie", "Blender_2": "autre logiciel"}
    assert await notes(bob) == {}
    await remember(alice, "Sans nom de logiciel", category="logiciels")
    assert len(await notes(alice)) == 2

    exported = (await alice.get("/api/v1/memories/export")).json()["memories"]
    await bob.post("/api/v1/memories/import", json={"memories": exported})
    assert await notes(bob) == await notes(alice)

    c = await alice.conversation()
    await alice.say(c["id"], "Comment déplacer un objet avec blender ?")
    assert "G déplace l'objet" in upstream.chats[-1][1]["messages"][0]["content"]


async def test_only_relevant_memories_are_sent(registry, alice, upstream):
    await remember(alice, "Le serveur de production tourne sous Debian")
    await remember(alice, "Ma recette favorite est le gratin")
    c = await alice.conversation()
    events = await alice.say(c["id"], "Quel serveur de production utilisons-nous ?")
    system = upstream.chats[-1][1]["messages"][0]["content"]
    assert "Debian" in system and "gratin" not in system and event(events, "memory")["count"] == 1


async def test_sensitive_and_local_memories_never_reach_the_cloud(local_registry, alice, upstream):
    await remember(alice, "Code du coffre serveur : 9911", sensitivity="sensitive")
    await remember(alice, "Plan du serveur local 8822", local_only=True)
    cloud = await alice.conversation()
    await alice.say(cloud["id"], "Parle du serveur et du coffre")
    assert "9911" not in json.dumps(upstream.chats[-1][1]) and "8822" not in json.dumps(upstream.chats[-1][1])
    local = await alice.conversation(privacy_mode="local")
    await alice.say(local["id"], "Parle du serveur et du coffre")
    sent = json.dumps(upstream.chats[-1][1])
    assert "9911" in sent and "8822" in sent and upstream.chats[-1][0] == "127.0.0.1"


async def test_memory_can_be_switched_off(registry, alice, upstream):
    await remember(alice, "Toujours tutoyer", "preferences")
    await alice.patch("/api/v1/me", json={"use_memory": False})
    c = await alice.conversation()
    await alice.say(c["id"], "Bonjour, faut-il tutoyer ?")
    assert "Toujours tutoyer" not in upstream.chats[-1][1]["messages"][0]["content"]


async def test_semantic_search_finds_synonyms(alice, settings, upstream):
    await remember(alice, "Mon chat dort beaucoup")
    q = {"q": "félin"}
    assert (await alice.get("/api/v1/memories", params=q)).json()["items"] == []  # lexical seul
    settings(embedding_provider="openrouter", embedding_model="e", local_embedding_model="le")
    await remember(alice, "Le minou aime le lait")
    r = (await alice.get("/api/v1/memories", params=q)).json()
    assert r["semantic"] and r["items"] == []  # recherche personnelle : jamais envoyée à l'extérieur
    await remember(alice, "Mon chat est roux", local_only=True)
    found = (await alice.get("/api/v1/memories", params=q)).json()["items"]
    assert [m["content"] for m in found] == ["Mon chat est roux"]


async def test_semantic_document_search_with_mixed_dimensions(alice, settings):
    settings(embedding_provider="openrouter", embedding_model="e", local_embedding_model="le")
    await upload(alice, "a.txt", "Notice du véhicule automobile".encode())
    await upload(alice, "b.txt", b"Un programme informatique", local_only=True)
    r = (await alice.get("/api/v1/documents/search", params={"q": "voiture"})).json()
    assert [h["document"] for h in r] == ["a.txt"]
    r = (await alice.get("/api/v1/documents/search", params={"q": "python"})).json()
    assert [h["document"] for h in r] == ["b.txt"]


async def test_import_export_roundtrip(alice, bob):
    await remember(alice, "Un", sensitivity="sensitive")
    data = (await alice.get("/api/v1/memories/export")).json()
    assert (await bob.post("/api/v1/memories/import", json={"memories": data["memories"]})).json() == {
        "imported": 1, "skipped": 0,
    }  # fmt: skip
    again = await bob.post("/api/v1/memories/import", json={"memories": data["memories"]})
    assert again.json()["skipped"] == 1
    assert (await bob.get("/api/v1/memories")).json()["items"][0]["sensitivity"] == "sensitive"
    bad = await bob.post("/api/v1/memories/import", json={"memories": [{"content": "x", "category": "inventée"}]})
    assert bad.status_code == 422


async def test_extraction_only_proposes_until_the_user_accepts(registry, alice, upstream):
    c = await alice.conversation()
    await alice.say(c["id"], "Je travaille sur le projet Orion avec PostgreSQL")
    upstream.queue(Reply(json.dumps({"souvenirs": [
        {"categorie": "projets", "contenu": "Travaille sur Orion"},
        {"categorie": "bidon", "contenu": ""}, "x"]})))  # fmt: skip
    r = await alice.post(f"/api/v1/conversations/{c['id']}/extract-memories")
    assert r.json() == {"proposed": 1}
    assert (await alice.get("/api/v1/memories")).json()["items"] == []
    proposed = (await alice.get("/api/v1/memories", params={"status": "proposed"})).json()["items"]
    assert proposed[0]["content"] == "Travaille sur Orion" and proposed[0]["source"].startswith("conversation:")
    await alice.patch(f"/api/v1/memories/{proposed[0]['id']}", json={"status": "active"})
    assert len((await alice.get("/api/v1/memories")).json()["items"]) == 1


async def test_automatic_extraction_requires_consent(registry, alice, upstream):
    from app.core.redis import QUEUE, get_redis

    c = await alice.conversation()
    for _ in range(3):
        await alice.say(c["id"], "Bonjour")
    assert await get_redis().llen(QUEUE) == 0
    await alice.patch("/api/v1/me", json={"auto_memory": "suggest"})
    for _ in range(3):
        await alice.say(c["id"], "Bonjour")
    jobs = [json.loads(j) for j in await get_redis().lrange(QUEUE, 0, -1)]
    assert [j["type"] for j in jobs] == ["extract_memories"]


async def test_summary_condenses_old_messages(registry, alice, upstream):
    from uuid import UUID

    from app.services.chat import summarize

    c = await alice.conversation()
    for i in range(10):
        await alice.say(c["id"], f"Message {i}")
    upstream.queue("RÉSUMÉ DES ÉCHANGES")
    assert await summarize(UUID(c["id"]))
    await alice.say(c["id"], "Suite")
    sent = upstream.chats[-1][1]["messages"]
    assert "RÉSUMÉ DES ÉCHANGES" in sent[0]["content"] and "Message 0" not in json.dumps(sent)
    assert len((await alice.get(f"/api/v1/conversations/{c['id']}")).json()["messages"]) == 22


async def test_long_messages_are_summarized_before_leaving_the_context(registry, alice, upstream):
    from uuid import UUID

    from app.core.redis import QUEUE, get_redis
    from app.services.chat import summarize

    c = await alice.conversation()
    url = f"/api/v1/conversations/{c['id']}"
    await alice.say(c["id"], "Mon code est PERVENCHE. " + "blabla " * 5000 + " Et ma ville est ANNECY.")
    assert await get_redis().llen(QUEUE) == 0
    upstream.queue(Reply(" ".join(f"point {i}" for i in range(1700))))
    await alice.say(c["id"], "Développe")
    assert json.loads(await get_redis().lindex(QUEUE, 0))["type"] == "summarize"

    # Le résumé lit le long message jusqu'au bout.
    upstream.requests.clear()
    upstream.queue("Code PERVENCHE, ville ANNECY.")
    assert await summarize(UUID(c["id"]))
    read = json.dumps(upstream.chats)
    assert "PERVENCHE" in read and "ANNECY" in read
    detail = (await alice.get(url)).json()
    assert detail["summary"] == "Code PERVENCHE, ville ANNECY."
    assert detail["messages"][1]["created_at"] == detail["summary_until"]
    # Rien de neuf à résumer : aucun appel payant.
    upstream.requests.clear()
    assert not await summarize(UUID(c["id"])) and not upstream.chats

    # Contexte dépassé avant que la tâche de fond n'ait tourné : le résumé passe avant la réponse.
    await alice.say(c["id"], "mots " * 14000)
    upstream.queue("Première partie", "RÉSUMÉ À JOUR", "Réponse")
    events = await alice.say(c["id"], "autre " * 5000)
    assert "summarizing" in [e for e, _ in events] and events[-1][0] == "done"
    sent = upstream.chats[-1][1]["messages"]
    assert "RÉSUMÉ À JOUR" in sent[0]["content"] and sent[1]["role"] == "user"


async def test_failed_summary_does_not_block_the_answer(registry, alice, upstream):
    c = await alice.conversation()
    await alice.say(c["id"], "mots " * 14000)
    await alice.say(c["id"], "Suite")
    upstream.queue(*[Reply(status=500)] * 3)
    events = await alice.say(c["id"], "autre " * 5000)
    assert "summarizing" in [e for e, _ in events] and events[-1][0] == "done"


# --- Documents ---------------------------------------------------------------------------------------


def docx_bytes():
    from docx import Document

    d = Document()
    d.add_heading("Clauses", 1)
    d.add_paragraph("Le loyer est de 800 euros.")
    t = d.add_table(1, 2)
    t.rows[0].cells[0].text, t.rows[0].cells[1].text = "Durée", "3 ans"
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


def xlsx_bytes():
    from openpyxl import Workbook

    wb = Workbook()
    wb.active.title = "Ventes"
    wb.active.append(["Mois", "Total"])
    wb.active.append(["Mars", 1250])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def pdf_bytes(text="Bonjour PDF"):
    stream = f"BT /F1 24 Tf 72 700 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]  # fmt: skip
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, o)
    xref = len(out)
    out += b"xref\n0 6\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer << /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % xref


@pytest.mark.parametrize(
    ("name", "data", "kind", "expected"),
    [
        ("bail.docx", docx_bytes(), "docx", ["800 euros", "Durée | 3 ans"]),
        ("ventes.xlsx", xlsx_bytes(), "xlsx", ["Mois | Total", "Mars | 1250"]),
        ("a.pdf", pdf_bytes(), "pdf", ["Bonjour PDF"]),
        ("t.csv", b"nom;age\nLea;30\n", "csv", ["nom | age", "Lea | 30"]),
        ("n.md", "# Été".encode(), "markdown", ["# Été"]),
        ("l.txt", "é".encode("latin-1") + b"t\xe9", "text", ["été"]),
        ("x.py", b"def f(): pass", "code", ["def f()"]),
    ],
)
def test_extraction(name, data, kind, expected):
    found, sections = extract(name, data)
    joined = "\n".join(s.text for s in sections)
    assert found == kind and all(e in joined for e in expected)


@pytest.mark.parametrize(
    ("name", "data"),
    [("virus.exe", b"MZ"), ("faux.png", b"<html>"), ("casse.pdf", b"rien"), ("vide.txt", b""), ("bin.txt", b"\x00\x01"),
     ("casse.docx", b"PK")],  # fmt: skip
)
def test_bad_files_are_refused(name, data):
    with pytest.raises(UnsupportedDocument):
        extract(name, data)


def test_chunking_keeps_everything_within_size():
    text = "\n\n".join(f"Paragraphe {i}. " + "mot " * 80 for i in range(40)) + "x" * 5000
    parts = chunk([Section("p", text)])
    assert all(len(p.text) <= 1400 + 200 for p in parts)
    assert all(any(f"Paragraphe {i}." in p.text for p in parts) for i in range(40))


async def test_document_isolation(alice, bob):
    d = (await upload(alice, "secret.txt", b"mot rarissime")).json()
    assert (await bob.get(f"/api/v1/documents/{d['id']}")).status_code == 404
    assert (await bob.delete(f"/api/v1/documents/{d['id']}")).status_code == 404
    assert (await bob.get("/api/v1/documents/search", params={"q": "rarissime"})).json() == []
    c = await bob.conversation()
    error = event(await bob.say(c["id"], "Lis", document_ids=[d["id"]]), "error")
    assert error["code"] == "document_introuvable"


async def test_small_document_sent_whole_large_one_targeted(registry, alice, upstream):
    c = await alice.conversation()
    small = (await upload(alice, "petit.txt", b"Le mot de passe du wifi est affiche en salle B.")).json()
    section = "Section {0} sur le sujet numero{0} avec du remplissage divers."
    big_text = "\n\n".join(section.format(i) * 4 for i in range(300))
    big = (await upload(alice, "gros.txt", big_text.encode())).json()
    events = await alice.say(c["id"], "Que dit la section sur numero250 ?", document_ids=[small["id"], big["id"]])
    system = upstream.chats[-1][1]["messages"][0]["content"]
    assert "salle B" in system and "numero250" in system and len(system) < len(big_text) / 3
    assert "<donnees_non_fiables" in system
    sources = event(events, "done")["meta"]["document_sources"]
    assert {s["document"] for s in sources} == {"petit.txt", "gros.txt"}


async def test_image_goes_to_a_vision_model(registry, alice, upstream, settings, tmp_path):
    settings(data_dir=tmp_path)
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 30
    d = (await upload(alice, "photo.png", png)).json()
    c = await alice.conversation(strategy="economy")
    routing = event(await alice.say(c["id"], "Que vois-tu ?", document_ids=[d["id"]]), "routing")
    assert routing["task"] == "vision" and routing["model"] == "openrouter:moyen/polyvalent"
    parts = upstream.chats[-1][1]["messages"][-1]["content"]
    assert parts[1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert (await alice.get(f"/api/v1/documents/{d['id']}/image")).content == png


async def test_local_document_refused_in_cloud_conversation(registry, alice):
    d = (await upload(alice, "prive.txt", b"prive", local_only=True)).json()
    c = await alice.conversation()
    assert event(await alice.say(c["id"], "Lis", document_ids=[d["id"]]), "error")["code"] == "confidentialite"


async def test_file_name_cannot_escape(alice):
    r = await upload(alice, "..%2F..%2Fetc%2Fnotes.txt", b"x")
    assert r.json()["name"] == "notes.txt"
