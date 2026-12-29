"""Calculs sur les tableaux d'une conversation."""

import io
import os

import pytest

from app.core.errors import OriaError
from app.documents import tables
from app.documents.tables import build, convert, gather, query
from app.tools.builtin import BUILTIN
from tests.conftest import event
from tests.upstream import Reply

SALES = (
    "Ventes du magasin;;;\n"
    "Date;Produit;Montant TTC;Remise;Code postal\n"
    "01/02/2026;Vis;1 234,50 €;10 %;01000\n"
    "15/02/2026;Écrou;-12,5 €;0 %;31000\n"
    "03/03/2026;Vis;n/a;5 %;75001\n"
)


def table(tmp_path, name, text, kind="csv"):
    path = tmp_path / f"{name}.db"
    assert build(name, kind, text.encode() if isinstance(text, str) else text, path)
    return name, path


async def test_french_file_is_typed_and_computed(tmp_path):
    found = gather([table(tmp_path, "Ventes été.csv", SALES)])
    assert "Table ventes_ete" in found.description and "montant_ttc (nombre en €" in found.description
    assert "code_postal (texte" in found.description and "date (date" in found.description
    out = await query("SELECT date, sum(montant_ttc), count(montant_ttc), max(code_postal) FROM ventes_ete", found)
    assert out.splitlines()[1].split("\t")[1:] == ["1222", "2", "75001"]
    out = await query("SELECT date FROM ventes_ete WHERE date < '2026-03-01' ORDER BY date DESC", found)
    assert out.splitlines()[1:] == ["2026-02-15", "2026-02-01"]


def test_number_formats():
    assert convert(["1,234.5", "2"], True)[0] == [1234.5, 2]
    assert convert(["1.234,5", "2.000"], True)[0] == [1234.5, 2000]
    assert convert(["12,5", "7"], False)[0] == [12.5, 7]
    assert convert(["1,234", "7"], False)[0] == [1234, 7]
    cells, note = convert([*["5"] * 19, "cinq"], True)
    assert cells[-1] is None and "1 cellules illisibles" in note
    assert convert(["rouge", "3"], True) == (["rouge", "3"], "texte")
    assert convert(["0612", "33"], True)[1] == "texte"


async def test_excel_sheets(tmp_path):
    from openpyxl import Workbook

    book = Workbook()
    book.active.title = "Janvier"
    for row in (["Poste", "Coût"], ["Loyer", 800], ["Eau", 31.5]):
        book.active.append(row)
    book.create_sheet("Vide")
    second = book.create_sheet("Janvier !")
    second.append(["A", "A"])
    second.append([1, 2])
    data = io.BytesIO()
    book.save(data)
    found = gather([table(tmp_path, "budget.xlsx", data.getvalue(), "xlsx")])
    assert (await query("SELECT sum(cout) FROM janvier", found)).endswith("831.5")
    assert (await query("SELECT a + a_2 FROM janvier_2", found)).endswith("3")


async def test_statistics_and_simulation():
    out = await query(
        "WITH t(x, y) AS (VALUES (1, 2), (2, 4), (3, 6), (NULL, 9)) "
        "SELECT median(x), stddev(x), quantile(x, 1), round(corr(x, y), 6), sqrt(-1) FROM t", None)  # fmt: skip
    assert out.splitlines()[1].split("\t") == ["2", "1", "3", "1", ""]
    loans = "SELECT round(loan_payment(10000, 5, 36), 2), round(growth(100, 3, 12), 2), loan_payment(120, 0, 12)"
    out = await query(loans, None)
    assert out.splitlines()[1] == "299.71\t142.58\t10"
    draw = (
        "WITH RECURSIVE n(i, v) AS (SELECT 1, rand_normal(100, 10) UNION ALL SELECT i + 1, rand_normal(100, 10) FROM n "
        "WHERE i < 5000) SELECT round(avg(v)), count(DISTINCT v) FROM n"
    )
    assert (await query(draw, None)).splitlines()[1] == "100\t5000"


@pytest.mark.parametrize(
    "sql",
    [
        "ATTACH '/etc/passwd' AS x", "DELETE FROM t", "DROP VIEW t", "CREATE TABLE z (a)", "PRAGMA database_list",
        "SELECT load_extension('x')", "SELECT * FROM pragma_database_list", "SELECT 1; SELECT 2", "VACUUM INTO '/tmp/x'",
        "SELECT readfile('/etc/passwd')", "UPDATE t SET a = 2", "SELECT writefile('/tmp/x', 'a')", "",
        "INSERT INTO d0.t VALUES (1)", "SELECT zeroblob(900000000)",
    ],
)  # fmt: skip
async def test_a_query_can_only_read(tmp_path, sql):
    found = gather([table(tmp_path, "t.csv", "a;b\n1;2\n")])
    with pytest.raises(OriaError):
        await query(sql, found)
    assert (await query("SELECT a FROM t", found)).endswith("1")


async def test_endless_query_is_stopped(monkeypatch):
    monkeypatch.setattr(tables, "TIMEOUT", 1)
    with pytest.raises(OriaError, match="trop long"):
        await query("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT max(i) FROM n", None)


async def test_the_calculation_sees_no_secret(monkeypatch, tmp_path):
    monkeypatch.setenv("SECRET_KEY", "ne-doit-pas-passer")
    seen = tmp_path / "env"
    spy = tmp_path / "spy.py"
    spy.write_text(f"import os, sys; open({str(seen)!r}, 'w').write(repr(dict(os.environ))); print('{{\"error\": \"x\"}}')")
    monkeypatch.setattr(tables, "RUNNER", spy)
    with pytest.raises(OriaError):
        await query("SELECT 1", None)
    assert "ne-doit-pas-passer" not in seen.read_text() and os.environ["SECRET_KEY"] == "ne-doit-pas-passer"


async def attach(user, conversation, name, text):
    r = await user.post("/api/v1/documents", content=text.encode(), headers={"X-File-Name": name},
                        params={"conversation_id": conversation["id"]})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def test_aira_computes_on_an_attached_file(registry, alice, bob, upstream):
    c = await alice.conversation()
    doc = await attach(alice, c, "ventes.csv", SALES)
    total = {"sql": "SELECT sum(montant_ttc) AS total FROM ventes"}
    upstream.queue(Reply("", tools=[("data_query", total)]), Reply("Le total est de 1 222 €."))
    events = await alice.say(c["id"], "Quel est le total des ventes ?", document_ids=[doc])
    assert event(events, "done")
    sent = upstream.chats[-1][1]
    assert "Table ventes" in sent["messages"][0]["content"] and "data_query" in str(sent["tools"])
    assert "1222" in sent["messages"][-1]["content"]

    other = await bob.conversation()
    await bob.say(other["id"], "Calcule la moyenne des ventes")
    assert "Table ventes" not in upstream.chats[-1][1]["messages"][0]["content"]

    path = tables.tables_path((await alice.get("/api/v1/me")).json()["id"], doc)
    assert path.exists()
    await alice.delete(f"/api/v1/conversations/{c['id']}")
    assert not path.exists()


async def test_scenarios_do_not_need_a_file(registry, alice, upstream):
    c = await alice.conversation()
    await alice.say(c["id"], "Simule un prêt de 10 000 € sur 3 ans ou 5 ans")
    assert "data_query" in str(upstream.chats[-1][1].get("tools"))
    await alice.say((await alice.conversation())["id"], "Salut toi !")
    assert "data_query" not in str(upstream.chats[-1][1].get("tools"))
    assert BUILTIN["data_query"].risk == "low"
