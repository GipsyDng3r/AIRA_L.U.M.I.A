"""Exécute une requête de lecture sur des tableaux, dans un processus à part.

Lancé par app/documents/tables.py avec `python -I`, sans variable d'environnement ni accès au reste d'Aira. SQLite n'y a que
le droit de lire les tableaux joints : ni écriture, ni autre fichier, ni réglage, ni extension.
"""

import json
import math
import random
import resource
import sqlite3
import sys
from typing import Any

SECONDS = 10
MEMORY = 512 * 1024 * 1024
MAX_ROWS = 200
READING = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}


class Sample:
    """Valeurs numériques d'un groupe. Les cellules vides ne comptent pas, comme dans SUM ou AVG."""

    def __init__(self) -> None:
        self.values: list[float] = []

    def step(self, value: Any) -> None:
        if isinstance(value, int | float):
            self.values.append(value)


class Median(Sample):
    def finalize(self) -> float | None:
        return quantile(self.values, 0.5)


class Deviation(Sample):
    def finalize(self) -> float | None:
        n = len(self.values)
        if n < 2:
            return None
        mean = math.fsum(self.values) / n
        return math.sqrt(math.fsum((v - mean) ** 2 for v in self.values) / (n - 1))


class Quantile(Sample):
    rank = 0.5

    def step(self, value: Any, rank: Any = 0.5) -> None:
        self.rank = float(rank)
        super().step(value)

    def finalize(self) -> float | None:
        return quantile(self.values, self.rank)


class Correlation:
    def __init__(self) -> None:
        self.pairs: list[tuple[float, float]] = []

    def step(self, x: Any, y: Any) -> None:
        if isinstance(x, int | float) and isinstance(y, int | float):
            self.pairs.append((x, y))

    def finalize(self) -> float | None:
        n = len(self.pairs)
        if n < 2:
            return None
        mx, my = (math.fsum(p[i] for p in self.pairs) / n for i in (0, 1))
        dx, dy = (math.fsum((p[i] - m) ** 2 for p in self.pairs) for i, m in ((0, mx), (1, my)))
        return math.fsum((x - mx) * (y - my) for x, y in self.pairs) / math.sqrt(dx * dy) if dx and dy else None


def quantile(values: list[float], rank: float) -> float | None:
    if not values:
        return None
    if not 0 <= rank <= 1:
        raise ValueError("rang entre 0 et 1")
    ordered = sorted(values)
    place = rank * (len(ordered) - 1)
    low = math.floor(place)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (place - low)


def quiet(f: Any) -> Any:
    """Une cellule vide ou un calcul impossible donne NULL, comme ailleurs en SQL."""

    def call(*args: Any) -> Any:
        try:
            return None if None in args else f(*args)
        except (ValueError, TypeError, ZeroDivisionError, OverflowError):
            return None

    return call


def growth(start: float, percent: float, periods: float) -> float:
    return start * (1 + percent / 100) ** periods


def loan_payment(capital: float, yearly_percent: float, months: float) -> float:
    """Mensualité constante, au taux nominal annuel divisé par douze, comme l'annoncent les banques."""
    rate = yearly_percent / 1200
    return capital / months if rate == 0 else capital * rate / (1 - (1 + rate) ** -months)


def main() -> dict[str, Any]:
    order = json.load(sys.stdin)
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    resource.setrlimit(resource.RLIMIT_CPU, (SECONDS, SECONDS))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    rng = random.Random(order.get("seed", 1))  # noqa: S311 : simulation reproductible, pas un secret
    db = sqlite3.connect(":memory:", uri=True)
    db.execute("PRAGMA temp_store = MEMORY")
    for i, t in enumerate(order["tables"]):
        db.execute(f"ATTACH ? AS d{i}", (f"file:{t['path']}?mode=ro&immutable=1",))
        for source, name in t["names"].items():
            db.execute(f'CREATE TEMP VIEW "{name}" AS SELECT * FROM d{i}."{source}"')  # noqa: S608 : noms filtrés
    for name, args, f in (
        ("pow", 2, math.pow), ("power", 2, math.pow), ("sqrt", 1, math.sqrt), ("exp", 1, math.exp), ("ln", 1, math.log),
        ("log10", 1, math.log10), ("floor", 1, math.floor), ("ceil", 1, math.ceil),
        ("growth", 3, growth), ("loan_payment", 3, loan_payment),
        ("rand_uniform", 2, rng.uniform), ("rand_normal", 2, rng.gauss),
    ):  # fmt: skip
        db.create_function(name, args, quiet(f), deterministic=not name.startswith("rand"))
    for name, args, kind in (
        ("median", 1, Median), ("stddev", 1, Deviation), ("quantile", 2, Quantile), ("corr", 2, Correlation),
    ):  # fmt: skip
        db.create_aggregate(name, args, kind)  # type: ignore[arg-type]
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 5_000_000)
    db.set_authorizer(
        lambda action, _a, b, _c, _d: sqlite3.SQLITE_OK
        if action in READING and (action != sqlite3.SQLITE_FUNCTION or b != "load_extension")
        else sqlite3.SQLITE_DENY
    )
    cursor = db.execute(order["sql"])
    if cursor.description is None:
        return {"error": "Seule une requête SELECT ou WITH … SELECT est acceptée."}
    rows = cursor.fetchmany(MAX_ROWS + 1)
    return {"columns": [c[0] for c in cursor.description], "rows": rows[:MAX_ROWS], "more": len(rows) > MAX_ROWS}


if __name__ == "__main__":
    try:
        answer = main()
    except MemoryError:
        answer = {"error": "Le calcul demande trop de mémoire."}
    except (sqlite3.Error, sqlite3.Warning, ValueError) as exc:
        answer = {"error": f"{exc}"[:300]}
    print(json.dumps(answer, ensure_ascii=False, default=lambda v: f"<{type(v).__name__}>"))
