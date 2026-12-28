import time

import pytest

from app.providers import credit


@pytest.fixture(autouse=True)
def clean():
    credit.forget()
    yield
    credit.forget()


@pytest.fixture
def clock(monkeypatch):
    now = [time.time()]
    monkeypatch.setattr(credit.time, "time", lambda: now[0])
    return now


def test_the_wait_doubles_up_to_a_day_and_a_success_resets_it(clock):
    for hours in (3, 6, 12, 24, 24):
        credit.refused("mistral")
        clock[0] += hours * 3600 - 1
        assert credit.empty() == {"mistral"}
        clock[0] += 2
        assert credit.empty() == set()
    credit.accepted("mistral")
    credit.refused("mistral")
    clock[0] += 3 * 3600 + 1
    assert credit.empty() == set()


def test_a_wrong_clock_or_a_damaged_file_never_blocks_a_provider(clock):
    credit.refused("mistral")
    clock[0] -= 30 * 86_400
    assert credit.empty() == set()
    for content in ("", "[]", '{"mistral": 3}', '{"mistral": ["a", 1]}'):
        credit._path().write_text(content)
        assert credit.empty() == set()


def test_forgetting_tries_everyone_again():
    credit.refused("mistral")
    credit.refused("onemin")
    assert credit.empty() == {"mistral", "onemin"}
    credit.forget()
    assert credit.empty() == set()
