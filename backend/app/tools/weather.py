"""Météo en direct par Open-Meteo, sans compte ni clé. Données sous licence CC BY 4.0."""

import time
from typing import Any

import httpx

from app.core.errors import OriaError
from app.database.session import session_maker
from app.models import User
from app.privacy.policy import rules
from app.providers.registry import http_client
from app.tools.base import ToolContext

CACHE_SECONDS = 1800  # le service actualise ses données toutes les quinze minutes au mieux
_cache: dict[tuple[float, float], tuple[float, dict[str, Any]]] = {}
SOURCE = "https://open-meteo.com/"
# Codes météo de l'OMM : https://open-meteo.com/en/docs
SKY = {
    0: "ciel dégagé", 1: "plutôt dégagé", 2: "partiellement nuageux", 3: "couvert", 45: "brouillard",
    48: "brouillard givrant", 51: "bruine légère", 53: "bruine", 55: "bruine dense", 56: "bruine verglaçante légère",
    57: "bruine verglaçante", 61: "pluie faible", 63: "pluie", 65: "forte pluie", 66: "pluie verglaçante faible",
    67: "pluie verglaçante", 71: "neige faible", 73: "neige", 75: "forte neige", 77: "neige en grains",
    80: "averses faibles", 81: "averses", 82: "averses violentes", 85: "averses de neige",
    86: "fortes averses de neige", 95: "orage", 96: "orage avec grêle", 99: "orage avec forte grêle",
}  # fmt: skip


async def _get(url: str, **params: Any) -> dict[str, Any]:
    try:
        r = await http_client().get(url, params=params, timeout=20)
        if r.status_code == 429:
            raise OriaError("Le service météo a reçu trop de demandes depuis cette connexion. Réessaie plus tard.")
        r.raise_for_status()
        return r.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise OriaError("Le service météo ne répond pas.") from exc


async def _home(ctx: ToolContext, city: str | None = None) -> str:
    """Ville enregistrée par l'utilisateur, remplacée si `city` est donnée."""
    async with session_maker()() as db:
        user = await db.get(User, ctx.user_id)
        if user is None:
            return ""
        if city and rules(ctx.privacy).persist:
            user.settings = {**user.settings, "city": city}
            await db.commit()
        return city or user.settings.get("city") or ""


class UnknownPlace(OriaError):
    status, code = 404, "ville_inconnue"


async def locate(wanted: str) -> tuple[str, float, float]:
    """Nom complet et position d'une ville."""
    # Le service ne cherche que sur le nom : « Lyon, France » se lit donc « Lyon », puis se départage sur le reste.
    name, *hints = [p.strip() for p in wanted.split(",")]
    found = await _get("https://geocoding-api.open-meteo.com/v1/search", name=name, count=10, language="fr", format="json")
    places = found.get("results") or []
    if not places:
        raise UnknownPlace(f"Aucune ville trouvée pour « {wanted} ».")

    def score(p: dict[str, Any]) -> int:
        known = {str(p.get(k, "")).casefold() for k in ("country", "country_code", "admin1", "admin2")}
        return sum(h.casefold() in known for h in hints)

    place = max(places, key=score)  # à égalité, l'ordre du service : la plus connue d'abord
    label = ", ".join(dict.fromkeys(x for x in (place["name"], place.get("admin1"), place.get("country")) if x))
    return label, place["latitude"], place["longitude"]


async def forecast(latitude: float, longitude: float) -> dict[str, Any]:
    now, key = time.monotonic(), (latitude, longitude)
    for old in [k for k, (at, _) in _cache.items() if now - at > CACHE_SECONDS]:
        del _cache[old]
    if key not in _cache:
        data = await _get(
            "https://api.open-meteo.com/v1/forecast", latitude=latitude, longitude=longitude,
            timezone="auto", forecast_days=7,
            current="temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,is_day",
            hourly="temperature_2m,precipitation_probability,weather_code",
            daily="weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max,precipitation_sum,"
                  "wind_speed_10m_max,sunrise,sunset",
        )  # fmt: skip
        _cache[key] = (now, data)
    return _cache[key][1]


async def current(wanted: str) -> dict[str, Any]:
    """Temps présent, pour les écrans qui s'y accordent. Aucun modèle n'est appelé."""
    label, latitude, longitude = await locate(wanted)
    try:
        now = (await forecast(latitude, longitude))["current"]
        return {
            "place": label, "code": now["weather_code"], "description": SKY.get(now["weather_code"], ""),
            "temperature": now["temperature_2m"], "is_day": bool(now["is_day"]),
        }  # fmt: skip
    except (KeyError, TypeError) as exc:
        raise OriaError("Le service météo a renvoyé une réponse illisible.") from exc


async def weather(ctx: ToolContext, a: dict[str, Any]) -> str:
    wanted = a.get("place", "").strip() or await _home(ctx)
    if not wanted:
        raise OriaError(
            "ville inconnue. Demande à l'utilisateur dans quelle ville il est, puis rappelle l'outil avec home=true "
            "pour la retenir. Il peut aussi l'indiquer dans Paramètres."
        )
    label, latitude, longitude = await locate(wanted)
    d = await forecast(latitude, longitude)
    try:
        report = _report(label, d)
    except (KeyError, IndexError, TypeError) as exc:
        raise OriaError("Le service météo a renvoyé une réponse illisible.") from exc
    if a.get("home"):
        await _home(ctx, label)
    ctx.sources.append(SOURCE)
    return report


def _report(label: str, d: dict[str, Any]) -> str:
    def sky(code: int | None) -> str:
        return SKY.get(code, "ciel inconnu") if code is not None else "ciel inconnu"

    now, hours, days = d["current"], d["hourly"], d["daily"]
    lines = [
        f"Météo à {label}, heure locale {now['time'].replace('T', ' ')} :",
        f"Maintenant : {sky(now['weather_code'])}, {now['temperature_2m']} °C (ressenti {now['apparent_temperature']} °C), "
        f"humidité {now['relative_humidity_2m']} %, vent {now['wind_speed_10m']} km/h, "
        f"précipitations {now['precipitation']} mm.",
        "Prochaines heures :",
    ]
    start = next((i for i, t in enumerate(hours["time"]) if t > now["time"]), 0)
    for i in range(start, min(start + 24, len(hours["time"])), 3):
        lines.append(
            f"- {hours['time'][i].replace('T', ' ')} : {sky(hours['weather_code'][i])}, {hours['temperature_2m'][i]} °C, "
            f"risque de pluie {hours['precipitation_probability'][i]} %"
        )
    lines.append("Jours suivants :")
    for i, day in enumerate(days["time"]):
        lines.append(
            f"- {day} : {sky(days['weather_code'][i])}, de {days['temperature_2m_min'][i]} à "
            f"{days['temperature_2m_max'][i]} °C, risque de pluie {days['precipitation_probability_max'][i]} %, "
            f"{days['precipitation_sum'][i]} mm, vent jusqu'à {days['wind_speed_10m_max'][i]} km/h, "
            f"soleil de {days['sunrise'][i][-5:]} à {days['sunset'][i][-5:]}"
        )
    return "\n".join([*lines, f"Source : Open-Meteo ({SOURCE})"])
