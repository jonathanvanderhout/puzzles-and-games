# Run: cd api && ./venv/bin/pytest -q
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import pytest

TMP = tempfile.mkdtemp()
LEV = Path(TMP) / "levels"
LEV.mkdir()
os.environ["DATABASE_NAME"] = str(Path(TMP) / "t.db")
os.environ["LEVELS_DIR"] = str(LEV)
os.environ["RATE_LIMIT_WRITES"] = "0"
os.environ["RATE_LIMIT_READS"] = "0"

for s in ["one", "two", "three"]:
    (LEV / f"{s}.json").write_text(json.dumps({"name": s.title(), "ball": {"x": 1, "y": 1}, "goal": {"x": 5, "y": 5}}))
(LEV / "schedule.json").write_text(json.dumps({"start": "2026-12-10", "levels": ["one", "two", "three"]}))

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

client = TestClient(main.app)


def at(iso):
    main.now_utc = lambda: datetime.fromisoformat(iso).astimezone(timezone.utc)


def player():
    r = client.post("/players").json()
    return {"X-Player": r["secret"]}


def attempt(h, ref, outcome, inputs=None):
    a = client.post("/attempts", json={"level": ref}, headers=h).json()
    r = client.post(f"/attempts/{a['id']}/end", json={"outcome": outcome, "ticks": 100, "inputs": inputs}, headers=h)
    assert r.status_code == 200, r.text
    return a, r.json()


def test_release_schedule_and_new_york_days():
    # 2026-12-11 03:00 UTC is still the 10th in New York: only level one is out
    at("2026-12-11T03:00:00+00:00")
    d = client.get("/daily").json()
    assert d["slug"] == "one" and d["number"] == 1
    assert client.get("/official/two").status_code == 404
    at("2026-12-11T06:00:00+00:00")  # 01:00 in New York on the 11th
    assert client.get("/daily").json()["slug"] == "two"
    assert [l["slug"] for l in client.get("/official").json()["levels"]] == ["one", "two"]


def test_stars_by_attempt_and_best_day():
    at("2026-12-12T15:00:00+00:00")
    h = player()
    # day 1: win on the 3rd attempt → 2 stars
    attempt(h, "o:one", "lost")
    attempt(h, "o:one", "restart")
    a, r = attempt(h, "o:one", "won", [[1, 50]])
    assert a["n"] == 3 and r["day_stars"] == 2 and r["stars"] == 2 and r["gained"] == 2 and r["code"]
    # winning again the same day doesn't change the day's result
    a, r = attempt(h, "o:one", "won")
    assert a["n"] == 4 and r["day_stars"] == 2 and not r["first_win_today"] and r["gained"] == 0
    # next New York day: counts reset; a first-try win improves it to 3
    at("2026-12-13T15:00:00+00:00")
    a, r = attempt(h, "o:one", "won")
    assert a["n"] == 1 and r["day_stars"] == 3 and r["stars"] == 3 and r["gained"] == 1
    # a worse day later doesn't lower it
    at("2026-12-14T15:00:00+00:00")
    for _ in range(6):
        attempt(h, "o:one", "lost")
    a, r = attempt(h, "o:one", "won")
    assert a["n"] == 7 and r["day_stars"] == 1 and r["stars"] == 3
    assert client.get("/me", headers=h).json()["stars"] == 3
    # unfinished attempts still count
    client.post("/attempts", json={"level": "o:two"}, headers=h)
    a, r = attempt(h, "o:two", "won")
    assert a["n"] == 2 and r["day_stars"] == 2 and r["stars"] == 2 and r["totals"]["stars"] == 5
    assert client.get("/me", headers=h).json()["stars"] == 5


def test_history_records_everything():
    at("2026-12-12T15:00:00+00:00")
    h = player()
    attempt(h, "o:one", "lost")
    attempt(h, "o:one", "won", [[1, 10]])
    hist = client.get("/history", headers=h).json()
    day = hist["days"][0]
    assert day["day"] == "2026-12-12" and day["levels"][0]["attempts"] == 2 and day["levels"][0]["won_at"] == 2
    assert hist["totals"]["attempts"] == 2 and hist["totals"]["wins"] == 1
    att = client.get("/history/attempts", params={"level": "o:one", "day": "2026-12-12"}, headers=h).json()["attempts"]
    assert [a["outcome"] for a in att] == ["lost", "won"]
    assert client.get(f"/replays/{att[1]['id']}", headers=h).json()["inputs"] == [[1, 10]]


def test_community_hearts_and_no_stars():
    at("2026-12-12T15:00:00+00:00")
    maker, fan = player(), player()
    lid = client.post("/community", json={"title": "My one", "level": {"name": "x"}}, headers=maker).json()["id"]
    # creators can't heart their own; fans must beat it first
    assert client.post(f"/community/{lid}/heart", json={"on": True}, headers=maker).status_code == 403
    assert client.post(f"/community/{lid}/heart", json={"on": True}, headers=fan).status_code == 403
    a, r = attempt(fan, f"c:{lid}", "won")
    assert r["day_stars"] == 0 and r["stars"] == 0
    assert client.post(f"/community/{lid}/heart", json={"on": True}, headers=fan).json()["hearts"] == 1
    assert client.post(f"/community/{lid}/heart", json={"on": True}, headers=fan).json()["hearts"] == 1  # idempotent
    assert client.get("/me", headers=maker).json()["hearts"] == 1
    lst = client.get("/community", headers=fan).json()["levels"]
    assert lst[0]["id"] == lid and lst[0]["hearted"] and lst[0]["winners"] == 1
    assert client.get("/community", params={"sort": "mine"}, headers=maker).json()["levels"][0]["mine"]


def test_challenge_link():
    at("2026-12-12T15:00:00+00:00")
    h = client.post("/players").json()
    hdr = {"X-Player": h["secret"]}
    attempt(hdr, "o:one", "lost")
    _, r = attempt(hdr, "o:one", "won", [[1, 20]])
    ch = client.get(f"/challenges/{r['code']}").json()
    assert ch["ref"] == "o:one" and ch["attempts"] == 2 and ch["name"] == h["name"] and ch["inputs"] == [[1, 20]]


def test_bad_input():
    h = player()
    assert client.post("/attempts", json={"level": "o:../etc"}, headers=h).status_code == 404
    assert client.post("/attempts", json={"level": "x:1"}, headers=h).status_code == 400
    assert client.get("/me").status_code == 401


def test_marble_drops_select_recolor_and_challenge():
    at("2026-12-12T16:00:00+00:00")
    h = player()
    # a loss drops nothing; the day's first win on an official level drops one
    _, r = attempt(h, "o:one", "lost")
    assert "marble" not in r or r.get("marble") is None
    _, r = attempt(h, "o:one", "won", inputs=[[1, 10]])
    m = r["marble"]
    assert m["rarity"] in main.RARITIES and isinstance(m["seed"], int)
    # a second win the same day drops nothing
    _, r = attempt(h, "o:one", "won", inputs=[[1, 10]])
    assert r["marble"] is None
    mine = client.get("/marbles", headers=h).json()
    assert [x["id"] for x in mine["marbles"]] == [m["id"]] and mine["selected"] is None
    assert mine["marbles"][0]["from"]["name"] == "One"
    # select it, recolour it, and it rides along on the next win's challenge
    assert client.put("/me/marble", json={"id": m["id"]}, headers=h).json()["marble"]["seed"] == m["seed"]
    assert client.put(f"/marbles/{m['id']}", json={"colors": {"base": "#zzzzzz"}}, headers=h).status_code == 400
    assert client.put(f"/marbles/{m['id']}", json={"colors": {"bogus": "#112233"}}, headers=h).status_code == 400
    r2 = client.put(f"/marbles/{m['id']}", json={"colors": {"base": "#112233"}}, headers=h).json()
    assert r2["colors"] == {"base": "#112233"}
    assert client.get("/me", headers=h).json()["marble"]["colors"] == {"base": "#112233"}
    _, w = attempt(h, "o:two", "won", inputs=[[1, 10]])
    ch = client.get(f"/challenges/{w['code']}").json()
    assert ch["marble"] == {"rarity": m["rarity"], "seed": m["seed"], "colors": {"base": "#112233"}}
    # someone else can't select or recolour it
    h2 = player()
    assert client.put("/me/marble", json={"id": m["id"]}, headers=h2).status_code == 404
    assert client.put(f"/marbles/{m['id']}", json={"colors": None}, headers=h2).status_code == 404
    # back to the conker
    assert client.put("/me/marble", json={"id": None}, headers=h).json()["marble"] is None
    # community wins never drop marbles
    lv = client.post("/community", json={"title": "Peach", "level": {"ball": {"x": 1, "y": 1}}}, headers=h2).json()
    _, r = attempt(h, f"c:{lv['id']}", "won", inputs=[[1, 10]])
    assert r.get("marble") is None


def test_rarity_odds_shift_on_first_try():
    import random as rnd
    rng = rnd.Random(4)
    normal = [main.roll_rarity(False, rng) for _ in range(20000)]
    first = [main.roll_rarity(True, rng) for _ in range(20000)]
    share = lambda xs, t: xs.count(t) / len(xs)
    assert abs(share(normal, "common") - 0.56) < 0.02 and abs(share(first, "common") - 0.30) < 0.02
    assert share(first, "legendary") > share(normal, "legendary") * 3


def test_admin_publishes_and_schedules():
    at("2026-12-11T15:00:00+00:00")  # levels one and two are out; three is upcoming
    saved = (LEV / "schedule.json").read_text()
    h, boss = player(), player()
    boss_id = client.get("/me", headers=boss).json()["id"]
    main.ADMIN_IDS = {boss_id}
    try:
        assert client.get("/me", headers=boss).json()["admin"] is True
        assert client.get("/me", headers=h).json()["admin"] is False
        lvl = json.dumps({"name": "Fresh One", "ball": {"x": 1, "y": 1}, "goal": {"x": 5, "y": 5}})
        assert client.post("/admin/levels", json={"text": lvl}, headers=h).status_code == 403
        # publish: a new file at the end of the schedule, with its proof
        r = client.post("/admin/levels", json={"text": lvl, "proof": [[1, 30]]}, headers=boss).json()
        assert r == {"slug": "fresh-one", "number": 4}
        assert (LEV / "proofs" / "fresh-one.json").exists()
        # admins see upcoming levels; players don't
        assert [l["slug"] for l in client.get("/official", headers=boss).json()["levels"]] == ["one", "two", "three", "fresh-one"]
        assert len(client.get("/official", headers=h).json()["levels"]) == 2
        assert client.get("/official/fresh-one", headers=boss).status_code == 200
        assert client.get("/official/fresh-one", headers=h).status_code == 404
        # released levels keep their place
        assert client.post("/admin/schedule/move", json={"slug": "two", "delta": 1}, headers=boss).status_code == 400
        assert client.post("/admin/schedule/move", json={"slug": "three", "delta": -1}, headers=boss).status_code == 400
        assert client.post("/admin/schedule/move", json={"slug": "fresh-one", "delta": -1}, headers=boss).status_code == 200
        assert json.loads((LEV / "schedule.json").read_text())["levels"] == ["one", "two", "fresh-one", "three"]
        # make it today's: today's old level (two) moves to tomorrow
        assert client.post("/admin/schedule/today", json={"slug": "fresh-one"}, headers=boss).json()["number"] == 2
        assert client.get("/daily").json()["slug"] == "fresh-one"
        assert json.loads((LEV / "schedule.json").read_text())["levels"] == ["one", "fresh-one", "two", "three"]
        # take one out of the schedule; its file stays
        assert client.post("/admin/schedule/remove", json={"slug": "three"}, headers=boss).status_code == 200
        assert "three" not in json.loads((LEV / "schedule.json").read_text())["levels"] and (LEV / "three.json").exists()
        # updating an existing level keeps its place; no proof drops the stale one
        assert client.post("/admin/levels", json={"slug": "fresh-one", "text": lvl}, headers=boss).json()["number"] == 2
        assert not (LEV / "proofs" / "fresh-one.json").exists()
        assert client.post("/admin/levels", json={"text": "not json"}, headers=boss).status_code == 400
    finally:
        main.ADMIN_IDS = set()
        (LEV / "schedule.json").write_text(saved)
