from decimal import Decimal

import pytest

from app.core.errors import NoModelAvailable
from app.providers.base import ModelInfo, ProviderError
from app.router.classifier import Task, classify
from app.router.escalation import assess, escalate, extract_json
from app.router.registry import normalize_id
from app.router.selector import Constraints, Strategy, select


def m(name, inp, out, q, *caps, local=False, ctx=200_000, provider="p", **kw):
    return ModelInfo(
        provider="ollama" if local else provider, model_id=name, name=name, capabilities=set(caps),
        input_price=None if local or inp is None else Decimal(str(inp)),
        output_price=None if local or out is None else Decimal(str(out)), quality=q, context_window=ctx,
        is_local=local, **kw,
    )  # fmt: skip


MODELS = [
    m("leger", 1e-7, 4e-7, 0.4, "tools"),
    m("moyen", 2e-6, 1e-5, 0.75, "tools", "vision", "json"),
    m("expert", 5e-6, 2.5e-5, 1.0, "tools", "vision", "reasoning"),
    m("local", 0, 0, 0.35, "tools", local=True),
]


@pytest.mark.parametrize(
    ("prompt", "task"),
    [
        ("Bonjour, comment vas-tu ?", Task.CHAT),
        ("Traduis cette phrase en anglais", Task.TRANSLATION),
        ("Résume ce texte en trois points clés", Task.SUMMARY),
        ("Rédige une lettre de motivation", Task.WRITING),
        ("Écris une fonction Python qui trie une liste", Task.CODING),
        ("Mon script plante : Traceback ... KeyError: 'a'", Task.DEBUGGING),
        ("Fais une revue de code de ce module", Task.CODE_REVIEW),
        ("Propose une architecture microservices scalable", Task.ARCHITECTURE),
        ("Démontre ce théorème étape par étape", Task.REASONING),
        ("Quelles sont les dernières nouvelles et la météo ?", Task.WEB_SEARCH),
        ("Donne la liste au format JSON", Task.STRUCTURED),
        ("Automatise ce processus en plusieurs étapes", Task.AGENTIC),
    ],
)
def test_classification(prompt, task):
    assert classify(prompt).task == task


def test_attachments_drive_classification():
    assert classify("Que vois-tu ?", image_count=1).task == Task.VISION
    assert classify("Que dit ce contrat ?", document_count=1).task == Task.DOCUMENTS


def test_strategies_differ_on_a_hard_task():
    a = classify("Propose une architecture logicielle complexe, justifie les compromis")
    assert select(MODELS, a, Strategy.QUALITY).model.name == "expert"
    eco = select(MODELS[:3], a, Strategy.ECONOMY).model
    assert eco.input_price < MODELS[2].input_price


def test_simple_chat_uses_a_cheap_model():
    cloud = MODELS[:3]
    assert select(cloud, classify("Bonjour"), Strategy.BALANCED).model.name == "leger"
    assert select(cloud, classify("Bonjour"), Strategy.ECONOMY).model.name == "leger"


def test_capabilities_and_context_are_hard_filters():
    a = classify("Que vois-tu ?", image_count=1)
    assert "vision" in select(MODELS, a, Strategy.ECONOMY).model.capabilities
    small = [m("mini", 1e-7, 1e-7, 0.9, ctx=1000), m("grand", 1e-5, 1e-5, 0.5)]
    assert select(small, classify("x", context_tokens=5000), Strategy.ECONOMY).model.name == "grand"


def test_budget_excludes_expensive_and_unpriced_models():
    a = classify("Propose une architecture logicielle")
    d = select([*MODELS[:3], m("inconnu", None, None, 1.0)], a, Strategy.QUALITY, Constraints(max_cost=Decimal("0.002")))
    assert d.model.name == "leger"
    with pytest.raises(NoModelAvailable) as e:
        select(MODELS[:3], a, Strategy.QUALITY, Constraints(max_cost=Decimal(0)))
    assert e.value.code == "budget_insuffisant"


def test_local_only_never_returns_a_cloud_model():
    assert select(MODELS, classify("x"), Strategy.QUALITY, Constraints(local_only=True)).model.is_local
    with pytest.raises(NoModelAvailable) as e:
        select(MODELS[:3], classify("x"), Strategy.QUALITY, Constraints(local_only=True))
    assert e.value.code == "aucun_modele_local"
    with pytest.raises(NoModelAvailable):  # même imposé à la main
        select(MODELS, classify("x"), Strategy.QUALITY, Constraints(local_only=True), "p:expert")


def test_forced_model_and_transparency():
    d = select(MODELS, classify("Bonjour"), Strategy.ECONOMY, forced_model="p:expert")
    assert d.forced and d.model.name == "expert"
    d = select(MODELS[:3], classify("Bonjour"), Strategy.BALANCED)
    pub = d.public()
    assert pub["reasons"] and pub["alternative"]["name"] in ("moyen", "expert") and pub["estimated_cost"] > 0


def test_disabled_or_unavailable_models_are_ignored():
    off = [m("a", 1e-9, 1e-9, 1.0, enabled=False), m("b", 1e-9, 1e-9, 1.0, available=False), MODELS[1]]
    assert select(off, classify("x"), Strategy.ECONOMY).model.name == "moyen"


def test_insufficiency_detection():
    a = classify("Bonjour")
    assert assess("Voici.", "stop", a) is None
    assert assess("", "stop", a) and assess("x", "refusal", a) and assess("bla bla " * 200, "stop", a)
    assert assess("pas de données", "stop", classify("Donne au format JSON"))


def test_escalation_goes_up_and_terminates():
    a, c = classify("Bonjour"), Constraints()
    seen, current = ["leger"], MODELS[0]
    while d := escalate(MODELS[:3], current, a, Strategy.ECONOMY, c):
        assert d.model.name not in seen
        seen.append(d.model.name)
        current = d.model
    assert len(seen) == 3
    assert escalate(MODELS[:3], MODELS[0], a, Strategy.ECONOMY, Constraints()).model.quality > MODELS[0].quality


def test_provider_wide_failure_excludes_the_provider():
    models = [*MODELS[:3], m("autre", 1e-6, 1e-6, 0.3, provider="q")]
    d = escalate(models, MODELS[0], classify("x"), Strategy.QUALITY, Constraints(), ProviderError("p", "auth"))
    assert d.model.provider == "q"


@pytest.mark.parametrize("raw", ['{"a": 1}', '```json\n{"a": 1}\n```', 'Voici : {"a": 1} voilà'])
def test_extract_json(raw):
    assert extract_json(raw) == {"a": 1}


def test_normalize_id():
    assert normalize_id("claude-opus-4-5-20251101") == normalize_id("anthropic/claude-opus-4.5")
    assert normalize_id("gpt-9-mini-2026-01-02") == normalize_id("openai/gpt-9-mini")


def test_free_or_unevaluated_cloud_models_need_an_explicit_choice():
    odd = [m("gratuit", 0, 0, 0.9, quality_source="benchmark"), m("specialise", 1e-9, 1e-9, 0.45)]
    evaluated = m("evalue", 1e-6, 1e-6, 0.4, quality_source="benchmark")
    for strategy in Strategy:
        assert select([*odd, evaluated], classify("Bonjour"), strategy).model.name == "evalue"
    assert select(odd, classify("Bonjour"), Strategy.ECONOMY).model.name == "specialise"  # faute de mieux
    assert select([*odd, evaluated], classify("Bonjour"), Strategy.ECONOMY, forced_model="p:gratuit").forced


def test_the_relay_keeps_its_order_and_still_picks_the_model_for_the_demand():
    small = m("petit", 1e-7, 4e-7, 0.45, "tools", provider="onemin", quality_source="benchmark")
    big = m("grand", 5e-6, 2.5e-5, 1.0, "tools", provider="onemin", quality_source="benchmark")
    free = m("cadeau:free", 0, 0, 0.8, "tools", "vision", provider="openrouter", quality_source="benchmark")
    paid = m("payant", 1e-7, 1e-7, 1.0, "tools", "vision", provider="openrouter", quality_source="benchmark")
    models, relay = [small, big, free, paid], Constraints(relay=True, free_only=True, prefer="onemin")
    assert select(models, classify("Bonjour"), Strategy.BALANCED, relay).model is small
    hard = classify("Propose une architecture logicielle complexe, démontre et justifie chaque compromis étape par étape")
    assert select(models, hard, Strategy.QUALITY, relay).model is big
    # Une fonction absente chez 1minAI passe à OpenRouter, sans modèle payant tant que ce n'est pas accepté.
    seeing = classify("Que vois-tu ?", image_count=1)
    assert select(models, seeing, Strategy.BALANCED, relay).model is free
    with pytest.raises(NoModelAvailable):
        select([small, paid], seeing, Strategy.BALANCED, relay)
    assert select(models, seeing, Strategy.BALANCED, Constraints(relay=True, prefer="onemin")).model is paid
    with pytest.raises(NoModelAvailable):  # un modèle gratuit garde souvent les échanges
        select(models, seeing, Strategy.BALANCED, Constraints(relay=True, free_only=True, no_retention=True))
