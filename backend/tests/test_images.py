"""Images créées par Aira : affichage, retouche, coût, budget et confidentialité."""

import base64
import json

import httpx
import pytest

from app.services import images
from app.services.chat import SELF_PORTRAIT
from tests.conftest import event
from tests.test_chat_privacy import SECRET, everything_stored
from tests.upstream import PNG, Reply


def draw(prompt="A silver-haired mage", title="Mage", **extra):
    return Reply("", tools=[("image_create", {"prompt": prompt, "title": title, **extra})], cost=0.001)


async def test_image_is_drawn_shown_and_counted(registry, alice, bob, upstream, settings, tmp_path):
    settings(data_dir=tmp_path)
    c = await alice.conversation()
    upstream.queue(draw(format="9:16"), Reply("Voici ta mage.", cost=0.001))
    events = await alice.say(c["id"], "Genere une waifu")
    names = [e for e, _ in events]
    assert names.index("painting") < names.index("file") < names.index("done")
    sent, done = event(events, "file"), event(events, "done")
    assert sent["name"] == "Mage.png" and sent["kind"] == "image"
    assert done["meta"]["cost_usd"] == pytest.approx(0.023) and done["meta"]["cost_status"] == "confirmed"
    body = upstream.drawings[0]
    assert body == {
        "model": "bytedance-seed/seedream-5-5", "prompt": "A silver-haired mage", "aspect_ratio": "9:16", "resolution": "1K",
    }  # fmt: skip
    r = await alice.get(f"/api/v1/documents/{sent['id']}/image")
    assert r.content == PNG and r.headers["content-type"] == "image/png"
    assert (await alice.get(f"/api/v1/documents/{sent['id']}/file")).content == PNG
    assert (await bob.get(f"/api/v1/documents/{sent['id']}/image")).status_code == 404

    # La retouche part de la dernière image de la conversation.
    upstream.queue(draw("Pink hair", edit=True), Reply("C'est fait."))
    await alice.say(c["id"], "Fais-lui des cheveux roses")
    reference = upstream.drawings[1]["input_references"][0]["image_url"]["url"]
    assert reference == "data:image/png;base64," + base64.b64encode(PNG).decode()


async def test_editing_needs_an_image(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue(draw(edit=True), Reply("Joins-la moi."))
    await alice.say(c["id"], "Retouche cette photo")
    assert not upstream.drawings and "Aucune image" in upstream.chats[-1][1]["messages"][-1]["content"]


async def test_failure_tries_another_model_but_never_works_around_a_refusal(registry, alice, upstream):
    c = await alice.conversation()
    upstream.images.append(httpx.Response(503, json={}))
    upstream.queue(draw(), Reply("Voilà."))
    assert event(await alice.say(c["id"], "Dessine un chat"), "file")
    assert len({b["model"] for b in upstream.drawings}) == 2

    upstream.requests.clear()
    upstream.images.append(httpx.Response(400, json={"error": {"message": "Rejected by the safety system"}}))
    upstream.queue(draw(), Reply("Refusé."))
    assert not event(await alice.say(c["id"], "Dessine un chien"), "file")
    assert len(upstream.drawings) == 1 and "a refusé" in upstream.chats[-1][1]["messages"][-1]["content"]


async def test_unreadable_image_is_not_shown(registry, alice, upstream):
    c = await alice.conversation()
    svg = {"data": [{"b64_json": base64.b64encode(b"<svg onload=alert(1)>").decode()}]}
    upstream.images.extend(httpx.Response(200, json=svg) for _ in range(3))
    upstream.queue(draw(), Reply("Raté."))
    assert not event(await alice.say(c["id"], "Dessine un chat"), "file")


async def test_budget_blocks_then_accepts_a_confirmed_image(registry, alice, upstream):
    upstream.image_price = 5
    await alice.put("/api/v1/budget", json={"monthly_usd": 1, "on_limit": "confirm"})
    c = await alice.conversation()
    upstream.queue(draw())
    error = event(await alice.say(c["id"], "Dessine un chat"), "error")
    assert error["code"] == "confirmation_budget" and not upstream.drawings
    upstream.queue(draw(), Reply("Voilà."))
    events = await alice.say(c["id"], "Dessine un chat", retry=True, confirm_over_budget=True)
    assert event(events, "file") and len(upstream.drawings) == 1


async def test_chosen_model_is_used_and_listed_with_its_price(registry, alice, upstream):
    listed = (await alice.get("/api/v1/image-models")).json()
    assert {"id": "openai/gpt-image-2.6-flare", "price_usd": 0.02} in listed
    await alice.patch("/api/v1/me", json={"image_model": "openai/gpt-image-2.6-flare"})
    c = await alice.conversation()
    upstream.queue(draw(), Reply("Voilà."))
    await alice.say(c["id"], "Dessine un chat")
    assert upstream.drawings[0]["model"] == "openai/gpt-image-2.6-flare"


async def test_incognito_image_goes_to_the_device_only(registry, alice, upstream, settings, tmp_path):
    settings(data_dir=tmp_path)
    upstream.queue(draw(SECRET, title="secret"), Reply("Voilà."))
    events = await alice.stream_events("/api/v1/incognito/messages", {"content": "Dessine un chat"})
    sent = event(events, "file")
    assert sent["kind"] == "image" and base64.b64decode(sent["data_b64"]) == PNG
    assert upstream.drawings[0]["provider"] == {"data_collection": "deny", "zdr": True}
    assert SECRET not in await everything_stored() and SECRET not in json.dumps(event(events, "done"))
    assert not [p for p in tmp_path.rglob("*") if p.is_file()]


async def test_local_mode_never_draws_outside(local_registry, alice, upstream):
    c = await alice.conversation(privacy_mode="local")
    upstream.queue(draw(), Reply("Impossible en mode local."))
    await alice.say(c["id"], "Dessine un chat")
    assert not upstream.drawings and not event([], "file")


BEACH = "génére une image de toi a la plage"


async def test_an_announced_image_is_really_created(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue(Reply("Me voici à la plage !"), draw("On a sunny beach, waving"), "Jamais lu.")
    events = await alice.say(c["id"], BEACH)
    assert event(events, "file")["kind"] == "image"
    assert "".join(d["text"] for e, d in events if e == "delta") == "Me voici à la plage !"
    body = upstream.drawings[0]
    assert body["prompt"].startswith(images.IDENTITY) and body["prompt"].endswith("waving")
    assert body["input_references"][0]["image_url"]["url"].startswith("data:image/jpeg;base64,")


async def test_the_server_draws_when_the_model_never_does(registry, alice, upstream):
    c = await alice.conversation()
    upstream.queue("Je ne sais pas encore.", "rien")
    assert not event(await alice.say(c["id"], BEACH), "file")
    # Capture du 28 décembre 2026 : la relance promettait l'image, sans suite.
    upstream.queue("Elle ne s'est pas affichée, désolée ! Je la régénère tout de suite.", "rien")
    assert event(await alice.say(c["id"], "ou est l'image?"), "file")
    assert upstream.drawings[0]["prompt"] == images.IDENTITY + BEACH


async def test_a_failed_drawing_is_admitted(registry, alice, upstream):
    c = await alice.conversation()
    upstream.images.extend(httpx.Response(503, json={}) for _ in range(3))
    upstream.queue("Voici ton chat !", draw("A cat"), "Je n'ai pas réussi à le dessiner.")
    events = await alice.say(c["id"], "Dessine un chat")
    assert not event(events, "file")
    assert "Je n'ai pas réussi" in "".join(d["text"] for e, d in events if e == "delta")


@pytest.mark.parametrize("text, expected", [
    (BEACH, True), ("Dessine-toi en hiver", True), ("fais ton portrait", True), ("une photo d'Aira à Paris", True),
    ("Aira, dessine un chat", False), ("Dessine un chat pour moi", False),
])  # fmt: skip
def test_self_portrait_requests(text, expected):
    assert bool(SELF_PORTRAIT.search(text)) == expected
