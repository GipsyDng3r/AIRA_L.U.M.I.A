"""La maison, par Home Assistant.

Le modèle ne fait que traduire la demande (« éteins le salon ») en ordres. Le serveur retrouve les appareils, agit et écrit
lui-même ce qu'il fait : ni la liste des appareils ni leur état ne partent chez un fournisseur d'IA. Ce qui touche à la
sécurité attend un accord, que seul un message de l'utilisateur peut donner.
"""

import asyncio
import json
import re
import time
import unicodedata
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.errors import AiraError
from app.core.logging import error_info, log
from app.tools.base import ToolContext

PENDING_SECONDS = 300  # un accord ne vaut que juste après la question
SETTLE_SECONDS = 1.5  # délai laissé à un appareil pour confirmer
MAX_LINES = 15
MAX_CAMERAS = 4
_transport: httpx.AsyncBaseTransport | None = None  # remplacé par les tests

# Genre d'appareil : domaines Home Assistant, mots qui le désignent.
KINDS: dict[str, tuple[tuple[str, ...], str]] = {
    "light": (("light",), "lumiere lampe eclairage plafonnier spot ampoule"),
    "cover": (("cover",), "volet store rideau"),
    "heating": (("climate",), "chauffage radiateur thermostat clim climatisation temperature"),
    "plug": (("switch", "input_boolean"), "prise interrupteur"),
    "fan": (("fan",), "ventilateur ventilo"),
    "media": (("media_player",), "tele television tv enceinte musique son"),
    "scene": (("scene",), "scene ambiance mode"),
    "script": (("script",), "script routine"),
    "vacuum": (("vacuum",), "aspirateur robot"),
    "lock": (("lock",), "serrure porte verrou"),
    "alarm": (("alarm_control_panel",), "alarme"),
    "valve": (("valve",), "vanne eau gaz arrosage"),
}
# Mesures lisibles : classes d'appareil de Home Assistant.
READINGS: dict[str, tuple[str, ...]] = {
    "temperature": ("temperature",), "humidity": ("humidity", "moisture"),
    "motion": ("motion", "occupancy", "presence"), "opening": ("door", "window", "opening", "garage_door"),
    "battery": ("battery",), "power": ("power", "energy"),
    "air": ("carbon_dioxide", "carbon_monoxide", "pm25", "smoke", "gas"),
}  # fmt: skip
DOMAINS = [d for domains, _ in KINDS.values() for d in domains]
KIND_OF = {d: kind for kind, (domains, _) in KINDS.items() for d in domains}
PLURAL = {
    "light": "lumières", "cover": "volets", "heating": "chauffages", "plug": "prises", "fan": "ventilateurs",
    "media": "appareils audio et vidéo", "vacuum": "aspirateurs",
}  # fmt: skip
# Un seul appareil à la fois : en cas de doute, on demande lequel.
ONE = {"scene", "script", "lock", "alarm", "valve"}

# Action : verbe annoncé, puis service appelé pour chaque domaine.
_ONOFF = ("light", "switch", "input_boolean", "fan", "climate", "media_player")
ACTIONS: dict[str, tuple[str, dict[str, str]]] = {
    "on": ("J'allume", {d: "turn_on" for d in _ONOFF}),
    "off": ("J'éteins", {d: "turn_off" for d in _ONOFF} | {"climate": "set_hvac_mode"}),
    "brightness": ("Je règle la lumière", {"light": "turn_on"}),
    "color": ("Je change la couleur", {"light": "turn_on"}),
    "temperature": ("Je règle le chauffage", {"climate": "set_temperature"}),
    "volume": ("Je règle le volume", {"media_player": "volume_set"}),
    "position": ("Je règle l'ouverture", {"cover": "set_cover_position"}),
    "open": ("J'ouvre", {"cover": "open_cover", "valve": "open_valve", "lock": "unlock"}),
    "close": ("Je ferme", {"cover": "close_cover", "valve": "close_valve", "lock": "lock"}),
    "stop": ("J'arrête", {"cover": "stop_cover", "vacuum": "stop", "media_player": "media_stop"}),
    "play": ("Je lance la lecture", {"media_player": "media_play"}),
    "pause": ("Je mets en pause", {"media_player": "media_pause", "vacuum": "pause"}),
    "next": ("Je passe à la suite", {"media_player": "media_next_track"}),
    "start": ("Je lance", {"scene": "turn_on", "script": "turn_on", "vacuum": "start"}),
    "dock": ("Je renvoie à sa base", {"vacuum": "return_to_base"}),
    "lock": ("Je verrouille", {"lock": "lock"}),
    "unlock": ("Je déverrouille", {"lock": "unlock"}),
    "arm_away": ("J'active l'alarme, tout le monde dehors", {"alarm_control_panel": "alarm_arm_away"}),
    "arm_home": ("J'active l'alarme, mode présence", {"alarm_control_panel": "alarm_arm_home"}),
    "disarm": ("Je désactive l'alarme", {"alarm_control_panel": "alarm_disarm"}),
}
# Valeur attendue par l'action : champ envoyé, bornes, unité.
VALUES: dict[str, tuple[str, int, int, str]] = {
    "brightness": ("brightness_pct", 0, 100, " %"), "temperature": ("temperature", 5, 30, " °C"),
    "volume": ("volume_level", 0, 100, " %"), "position": ("position", 0, 100, " %"),
}  # fmt: skip
COLORS = {
    "red": "rouge", "orange": "orange", "yellow": "jaune", "green": "vert", "cyan": "turquoise", "blue": "bleu",
    "purple": "violet", "pink": "rose", "warm": "blanc chaud", "cool": "blanc froid",
}  # fmt: skip

GUARDED_COVERS = {"garage", "gate", "door", "window"}
SHUTTER = re.compile(r"\b(volets?|stores?|rideaux?)\b")
# Un interrupteur peut commander un portail, ou couper ce qui ne doit pas l'être.
GUARDED_NAME = re.compile(
    r"\b(portails?|portillons?|garages?|portes?|serrures?|verrous?|gaches?|alarmes?|sirenes?|gate|lock|"
    r"congelateurs?|congelo|frigos?|refrigerateurs?|serveurs?|nas|box|routeurs?|internet|wifi|chaudieres?|"
    r"disjoncteurs?|home assistant|gaz|four|plaques?|cameras?|surveillance)\b"
)
MAX_PLUGS = 3

FILLER = set("le la les l de du des d un une mon ma mes ton ta tes au aux a en dans sur et piece".split())

# Un seul appel, sans rien d'inutile. Les appareils masqués dans Home Assistant sont ignorés.
TEMPLATE = """
{%- set ns = namespace(out=[]) -%}
{%- for d in __DOMAINS__ -%}{%- for s in states[d] -%}
{%- if not is_hidden_entity(s.entity_id) and
(d not in ['sensor', 'binary_sensor'] or s.attributes.get('device_class') in __CLASSES__) -%}
{%- set a = s.attributes -%}
{%- set ns.out = ns.out + [{'id': s.entity_id, 'name': s.name, 'state': s.state,
'area': area_name(s.entity_id),
'class': a.get('device_class'), 'unit': a.get('unit_of_measurement'), 'now': a.get('current_temperature'),
'target': a.get('temperature'), 'position': a.get('current_position'),
'members': a.get('entity_id') if d == 'scene' else none}] -%}
{%- endif -%}{%- endfor -%}{%- endfor -%}
{{ ns.out | to_json }}
""".strip()


@dataclass(slots=True)
class Device:
    id: str
    name: str
    state: str
    area: str = ""
    cls: str = ""
    unit: str = ""
    now: float | None = None
    target: float | None = None
    position: int | None = None
    members: list[str] = field(default_factory=list)

    @property
    def domain(self) -> str:
        return self.id.split(".", 1)[0]

    @property
    def kind(self) -> str:
        return KIND_OF.get(self.domain, "")

    @property
    def silent(self) -> bool:
        return self.state == "unavailable"


@dataclass(slots=True)
class Plan:
    """Ce que la conversation affiche, exécute, puis propose. Rien de tout cela n'est rendu au modèle."""

    said: list[str] = field(default_factory=list)
    calls: list[dict[str, Any]] = field(default_factory=list)
    pending: list[dict[str, Any]] = field(default_factory=list)
    cameras: list[Device] = field(default_factory=list)  # images à montrer, jamais à analyser


def home_unavailable() -> str | None:
    s = get_settings()
    return None if s.home_assistant_url and s.home_assistant_token else "Home Assistant n'est pas relié à ce serveur"


async def _request(path: str, body: dict[str, Any] | None) -> httpx.Response:
    s = get_settings()
    token = s.home_assistant_token.get_secret_value() if s.home_assistant_token else ""
    try:
        # Réseau interne : ni proxy ni cache d'adresses.
        async with httpx.AsyncClient(timeout=20, trust_env=False, transport=_transport) as client:
            return await client.request(
                "GET" if body is None else "POST", f"{(s.home_assistant_url or '').rstrip('/')}/api/{path}", json=body,
                headers={"Authorization": f"Bearer {token}"},
            )  # fmt: skip
    except httpx.HTTPError as exc:
        raise AiraError("Home Assistant ne répond pas.") from exc


async def devices() -> list[Device]:
    classes = [c for group in READINGS.values() for c in group]
    template = TEMPLATE.replace("__DOMAINS__", json.dumps([*DOMAINS, "camera", "sensor", "binary_sensor"]))
    r = await _request("template", {"template": template.replace("__CLASSES__", json.dumps(classes))})
    if r.status_code in (401, 403):
        raise AiraError("Home Assistant refuse l'accès à Aira.")
    try:
        r.raise_for_status()
        return [
            Device(x["id"], _clean(x["name"] or x["id"]), str(x["state"]), _clean(x["area"] or ""), x["class"] or "",
                   x["unit"] or "", x["now"], x["target"], x["position"], x["members"] or [])
            for x in json.loads(r.text)
        ]  # fmt: skip
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        log.warning("maison_illisible", status=r.status_code, **error_info(exc))
        raise AiraError("La réponse de Home Assistant est illisible.") from exc


def _clean(name: str) -> str:
    """Nom affiché tel quel dans du Markdown."""
    return " ".join(re.sub(r"[*_`\[\]<>#|~\\]", " ", str(name)).split())[:80]


# --- Retrouver les appareils -------------------------------------------------------------------------


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()


def _words(text: str) -> list[str]:
    found = re.findall(r"[a-z0-9]+", _plain(text))
    return [w[:-1] if len(w) > 3 and w[-1] in "sx" else w for w in found if w not in FILLER]


def _alike(a: str, b: str) -> bool:
    if a == b:
        return True
    # Une lettre fausse ou un mot abrégé, jamais deux numéros différents.
    if min(len(a), len(b)) < 4 or a.isdigit() or b.isdigit():
        return False
    return a.startswith(b) or b.startswith(a) or SequenceMatcher(None, a, b).ratio() >= 0.8


def _covers(wanted: list[str], known: list[str]) -> bool:
    return all(any(_alike(w, k) for k in known) for w in wanted)


def find(everything: list[Device], *, name: str = "", room: str = "", literal: bool = False) -> list[Device]:
    """Appareils désignés par ces mots. Un nom exact l'emporte sur les ressemblances."""
    found = everything
    if room:
        wanted = _words(room)
        exact = [d for d in found if _words(d.area) == wanted]
        found = (
            exact
            or [d for d in found if d.area and _covers(wanted, _words(d.area))]
            or [d for d in found if _covers(wanted, _words(d.name))]
        )
    if name:
        wanted = _words(name)
        if not wanted:
            return []
        if exact := [d for d in found if _words(d.name) == wanted]:
            return exact
        if literal:
            return []

        own = [d for d in found if _covers(wanted, _words(f"{d.name} {d.area}"))]
        # « lumière chevet » : le genre peut manquer dans le nom de l'appareil.
        found = own or [
            d for d in found if _covers(wanted, _words(f"{d.name} {d.area}") + KINDS.get(d.kind, ((), ""))[1].split())
        ]
    return found


# --- Ordres ------------------------------------------------------------------------------------------


def guarded(d: Device, everything: dict[str, Device]) -> bool:
    """Sécurité, ou effet que le serveur ne peut pas connaître d'avance."""
    if d.kind in ("lock", "alarm", "valve", "script"):
        return True
    name = _plain(f"{d.name} {d.id.split('.', 1)[-1].replace('_', ' ')}")
    if d.domain == "cover":
        return d.cls in GUARDED_COVERS or (not SHUTTER.search(name) and bool(GUARDED_NAME.search(name)))
    if d.kind == "plug":
        return bool(GUARDED_NAME.search(name))
    if d.domain == "scene":
        # Un membre inconnu ou masqué demande aussi un accord.
        return any(
            m.split(".", 1)[0] in ("lock", "alarm_control_panel", "valve", "script")
            or (m.split(".", 1)[0] in ("cover", "switch", "input_boolean")
                and (m not in everything or guarded(everything[m], everything)))
            for m in d.members
        )  # fmt: skip
    return False


def _listing(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " et " + items[-1]


def _label(found: list[Device]) -> str:
    if len(found) <= 4:
        return _listing([d.name if not d.area or _covers(_words(d.area), _words(d.name)) else f"{d.name} ({d.area})"
                         for d in found])  # fmt: skip
    kinds = {d.kind for d in found}
    what = PLURAL.get(kinds.pop(), "appareils") if len(kinds) == 1 else "appareils"
    areas = sorted({d.area for d in found if d.area})
    return f"{len(found)} {what}" + (f" ({_listing(areas)})" if 0 < len(areas) <= 6 else "")


def _quoted(o: dict[str, Any]) -> str:
    return " ".join(f"« {_clean(o[k])} »" for k in ("name", "room") if o.get(k)) or "cet appareil"


def _order(o: dict[str, Any], everything: list[Device], plan: Plan, cautious: bool) -> None:
    verb, services = ACTIONS[o["action"]]
    kind, name, room = o.get("kind"), o.get("name", ""), o.get("room", "")
    # « la lumière » désigne un genre d'appareil, pas un nom.
    generic = [k for k, (_, words) in KINDS.items() if name and _covers(_words(name), words.split()[:4])]
    if generic and (not kind or kind in generic) and not find(everything, name=name, room=room, literal=True):
        kind, name = kind or generic[0], ""
    if not kind and not name and o["action"] in ("on", "off"):
        kind = "light"  # « éteins le salon » ne coupe ni la box ni le congélateur
    pool = [d for d in everything if d.domain in services and (not kind or d.domain in KINDS[kind][0])]
    found = find(pool, name=name, room=room)
    if not found:
        plan.said.append(f"Je ne trouve pas {_quoted(o)} dans la maison pour cette action.")
        return
    awake = [d for d in found if not d.silent]
    if not awake:
        plan.said.append(f"{_label(found)} : pas de réponse, l'appareil semble débranché ou hors ligne.")
        return
    # Sans nom, ni pièce, ni « partout », un seul appareil possible est évident. Sinon, on demande.
    vague = not name and not room and not o.get("everywhere")
    if len(awake) > 1 and (vague or any(d.kind in ONE for d in awake)):
        choices = [d.name for d in awake] if any(d.kind in ONE for d in awake) else sorted({d.area or d.name for d in awake})
        plan.said.append(f"Lequel veux-tu ? J'ai {_listing(choices[:8])}{', entre autres' if len(choices) > 8 else ''}.")
        return
    data: dict[str, Any] = {}
    detail = ""
    if o["action"] in VALUES:
        key, low, high, unit = VALUES[o["action"]]
        if o.get("value") is None:
            plan.said.append(f"{verb} de {_label(awake)} : à combien ?")
            return
        value = min(max(o["value"], low), high)
        data[key] = value / 100 if key == "volume_level" else value
        detail = f" à {value:g}{unit}".replace(".", ",")
    elif o["action"] == "color":
        color = o.get("color")
        if not color:
            plan.said.append(f"{verb} de {_label(awake)} : laquelle ?")
            return
        kelvin = {"warm": 2700, "cool": 5500}.get(color)
        data = {"color_temp_kelvin": kelvin} if kelvin else {"color_name": color}
        detail = f" en {COLORS[color]}"
    index = {d.id: d for d in everything}
    many_plugs = sum(d.kind == "plug" for d in awake) > MAX_PLUGS
    groups: dict[tuple[str, bool], list[Device]] = {}
    for d in awake:
        ask = cautious or guarded(d, index) or (many_plugs and d.kind == "plug")
        groups.setdefault((d.domain, ask), []).append(d)
    for ask in (False, True):
        batch = [(dom, ds) for (dom, a), ds in groups.items() if a is ask]
        if not batch:
            continue
        targets = [d for _, ds in batch for d in ds]
        joint = " de" if o["action"] in (*VALUES, "color") else " :"
        text = f"{verb}{joint} {_label(targets)}{detail}."
        calls = [
            {"domain": dom, "service": services[dom], "text": text if i == 0 else "", "names": [d.name for d in ds],
             "data": {**data, **({"hvac_mode": "off"} if services[dom] == "set_hvac_mode" else {}),
                      "entity_id": [d.id for d in ds]}}
            for i, (dom, ds) in enumerate(batch)
        ]  # fmt: skip
        (plan.pending if ask else plan.calls).extend(calls)
    if gone := [d for d in found if d.silent]:
        plan.said.append(f"{_label(gone)} : pas de réponse, l'appareil semble débranché ou hors ligne.")


def _open_plan(ctx: ToolContext) -> Plan:
    if not isinstance(ctx.home, Plan):
        raise AiraError("La maison ne se pilote que depuis une conversation de l'administrateur.")
    return ctx.home


async def home_act(ctx: ToolContext, a: dict[str, Any]) -> str:
    plan = _open_plan(ctx)
    everything = await devices()
    for o in a["orders"]:
        _order(o, everything, plan, ctx.cautious)
    return "Pris en charge."


async def perform(calls: list[dict[str, Any]]) -> str:
    """Exécute les ordres et dit ce qui s'est vraiment passé."""

    async def run(c: dict[str, Any]) -> bool:
        try:
            r = await _request(f"services/{c['domain']}/{c['service']}", c["data"])
        except AiraError:
            return False
        if r.status_code >= 400:
            log.warning("maison_refus", domain=c["domain"], service=c["service"], status=r.status_code)
        return r.status_code < 400

    # Dans l'ordre demandé : une scène puis un réglage ne doivent pas se croiser.
    done = [await run(c) for c in calls]
    failed = [n for c, ok in zip(calls, done, strict=True) if not ok for n in c["names"]]
    # Dernier état voulu de chaque appareil, seulement là où la confirmation est rapide.
    expected: dict[str, tuple[str, str]] = {}
    for c, ok in zip(calls, done, strict=True):
        if ok and c["domain"] in ("light", "switch", "input_boolean") and c["data"].get("brightness_pct") != 0:
            for i, n in zip(c["data"]["entity_id"], c["names"], strict=True):
                expected[i] = (c["service"].removeprefix("turn_"), n)
    late: list[str] = []
    for pause in (0.2, SETTLE_SECONDS) if expected else ():
        await asyncio.sleep(pause)
        try:
            states = {d.id: d.state for d in await devices()}
        except AiraError:
            break
        late = [n for i, (state, n) in expected.items() if states.get(i) != state]
        if not late:
            break
    problems = []
    if failed:
        problems.append(f"Home Assistant a refusé l'action ou n'a pas répondu pour {_listing(failed[:8])}.")
    if late:
        problems.append(f"Ordre envoyé, mais pas encore confirmé par {_listing(late[:8])}.")
    if problems:
        return " ".join(problems)
    slow = any(c["domain"] in ("cover", "vacuum", "valve", "script") for c in calls)
    return "C'est parti." if slow else "C'est fait."


def announce(calls: list[dict[str, Any]]) -> str:
    return " ".join(c["text"] for c in calls if c["text"])


def question(calls: list[dict[str, Any]]) -> str:
    text = announce(calls)
    return f"Avec ton accord, {text[:1].lower()}{text[1:]} Je le fais ?"


def pending_calls(meta: dict[str, Any]) -> list[dict[str, Any]] | None:
    """Ordres en attente d'un « oui », s'ils sont encore récents."""
    waiting = meta.get("home_pending")
    if not waiting or waiting.get("used") or time.time() - waiting["at"] > PENDING_SECONDS:
        return None
    return waiting["calls"]


# --- Caméras ------------------------------------------------------------------------------------------


async def home_camera(ctx: ToolContext, a: dict[str, Any]) -> str:
    plan = _open_plan(ctx)
    pool = [d for d in await devices() if d.domain == "camera"]
    name, room = a.get("name", ""), a.get("room", "")
    if name and not [w for w in _words(name) if not _alike(w, "camera") and w not in ("image", "vue")]:
        name = ""  # « la caméra » seule
    found = find(pool, name=" ".join(w for w in _words(name) if not _alike(w, "camera")), room=room)
    if not found:
        known = f" J'ai {_listing([d.name for d in pool[:8]])}." if pool else ""
        plan.said.append(f"Je ne trouve pas cette caméra.{known}")
    elif len(found) > MAX_CAMERAS:
        plan.said.append(f"Quelle caméra veux-tu voir ? J'ai {_listing([d.name for d in found[:8]])}.")
    else:
        plan.cameras += found
    return "Pris en charge."


async def snapshot(d: Device) -> bytes | None:
    try:
        r = await _request(f"camera_proxy/{d.id}", None)
    except AiraError:
        return None
    return r.content if r.status_code == 200 and r.content else None


# --- État --------------------------------------------------------------------------------------------

STATES = {
    "light": {"on": "allumée", "off": "éteinte"},
    "cover": {"open": "ouvert", "closed": "fermé", "opening": "en train de s'ouvrir", "closing": "en train de se fermer"},
    "lock": {"locked": "verrouillée", "unlocked": "déverrouillée", "jammed": "bloquée", "open": "ouverte"},
    "alarm": {"disarmed": "désactivée", "armed_away": "activée", "armed_home": "activée, mode présence",
              "armed_night": "activée, mode nuit", "triggered": "déclenchée !"},
    "media": {"playing": "en lecture", "paused": "en pause", "idle": "en attente", "standby": "en veille"},
    "vacuum": {"docked": "sur sa base", "cleaning": "en train de nettoyer", "returning": "rentre à sa base",
               "error": "en erreur", "paused": "en pause", "idle": "en attente"},
    "valve": {"open": "ouverte", "closed": "fermée"},
    "opening": {"on": "ouvert", "off": "fermé"},
    "motion": {"on": "présence détectée", "off": "rien à signaler"},
}  # fmt: skip
MODES = {"off": "arrêté", "heat": "chauffe", "cool": "refroidit", "auto": "automatique", "heat_cool": "automatique",
         "dry": "déshumidifie", "fan_only": "ventilation"}  # fmt: skip
INACTIVE = {"off", "closed", "locked", "disarmed", "standby", "idle", "docked", "paused"}


def _reading(d: Device) -> str:
    return next((k for k, classes in READINGS.items() if d.cls in classes), "")


def _degrees(value: float) -> str:
    return f"{value:g} °C".replace(".", ",")


def describe(d: Device) -> str:
    if d.silent:
        return "pas de réponse"
    if d.state == "unknown":
        return "état inconnu"
    if d.kind == "heating":
        parts = [_degrees(d.now)] if d.now is not None else []
        parts += [f"réglé sur {_degrees(d.target)}"] if d.target is not None and d.state != "off" else []
        return ", ".join([*parts, MODES.get(d.state, d.state)])
    if d.domain == "sensor":
        try:
            return f"{round(float(d.state), 1):g} {_clean(d.unit)}".replace(".", ",").strip()
        except ValueError:
            return _clean(d.state)
    if d.domain == "cover" and d.position not in (None, 0, 100):
        return f"ouvert à {d.position} %"
    group = STATES.get(d.kind or _reading(d), {})
    return group.get(d.state) or {"on": "en marche", "off": "à l'arrêt"}.get(d.state) or _clean(d.state)


async def home_status(ctx: ToolContext, a: dict[str, Any]) -> str:
    plan = _open_plan(ctx)
    kind, only = a.get("kind"), a.get("only")
    pool = [d for d in await devices() if d.kind not in ("scene", "script") and d.domain != "camera"]
    if kind in KINDS:
        pool = [d for d in pool if d.kind == kind]
    elif kind:
        # Un thermostat mesure aussi la température de sa pièce.
        thermostats = kind == "temperature"
        pool = [d for d in pool if _reading(d) == kind or (thermostats and d.kind == "heating" and d.now is not None)]
    found = find(pool, name=a.get("name", ""), room=a.get("room", ""))
    if not found:
        about = _quoted(a) if a.get("name") or a.get("room") else "cette information"
        plan.said.append(f"Je ne trouve pas {about} dans la maison.")
        return "Pris en charge."
    if only:
        measured = [d for d in found if d.domain != "sensor" and not d.silent and d.state != "unknown"]
        kept = [d for d in measured if (d.state in INACTIVE) == (only == "inactive")]
        if not kept:
            unseen = sum(d.silent for d in found)
            plan.said.append(
                f"Rien de {'actif ni d’ouvert' if only == 'active' else 'fermé ni d’éteint'}, sur {len(measured)} vérifiés."
                + (f" {unseen} ne répondent pas." if unseen else "")
            )
            return "Pris en charge."
        found = kept
    elif not kind and not a.get("name"):
        found = [d for d in found if _reading(d) not in ("battery", "power")] or found
    found = sorted(found, key=lambda d: (d.silent, d.area, d.name))
    lines = [f"{_label([d])} : {describe(d)}" for d in found[:MAX_LINES]]
    if len(found) > MAX_LINES:
        lines.append(f"et {len(found) - MAX_LINES} autres")
    plan.said.append(f"{lines[0]}." if len(lines) == 1 else "\n".join(f"- {x}" for x in lines))
    return "Pris en charge."
