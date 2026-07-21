"""
Thorough, dependency-light tests for the Slang API.

Runs against a THROWAWAY temp database and temp game-levels directory (set via
env before importing the app), so it never touches real data. Uses FastAPI's
TestClient — no running server needed.

    python test_api.py        # exits non-zero if anything fails
"""
import os
import sys
import json
import tempfile
import sqlite3

# --- point the app at throwaway storage BEFORE importing it ---------------
_TMP = tempfile.mkdtemp(prefix="slang_test_")
DB_PATH = os.path.join(_TMP, "test.db")
LEVELS_DIR = os.path.join(_TMP, "game_levels")
os.environ["DATABASE_NAME"] = DB_PATH
os.environ["GAME_LEVELS_DIR"] = LEVELS_DIR
os.environ["ADMIN_SECRET"] = "admin-secret-for-tests"   # load_dotenv won't override
os.environ["ADMIN_NAME"] = "TheGardener"
# the suite fires hundreds of requests from one client — switch the per-IP
# rate limiter off globally; its own section re-enables it with tiny limits
os.environ["RATE_LIMIT_WRITES"] = "0"
os.environ["RATE_LIMIT_READS"] = "0"

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

client = TestClient(main.app)

# --- tiny assertion harness -----------------------------------------------
_passed = 0
_failed = 0


def check(cond, label):
    global _passed, _failed
    if cond:
        _passed += 1
        print(f"  \033[32mPASS\033[0m {label}")
    else:
        _failed += 1
        print(f"  \033[31mFAIL\033[0m {label}")


def section(title):
    print(f"\n=== {title} ===")


SAMPLE_LEVEL = {
    "name": "Test Level",
    "w": 19.2, "h": 24, "biome": "orchard",
    "pegs": [{"x": 3, "y": 20}],
    "exit": {"x": 16, "y": 5},
    "polys": [], "circles": [], "portals": [],
    "coins": [{"x": 8, "y": 12, "type": "red"}, {"x": 10, "y": 10, "type": "wind"}],
}

USER_SECRET = "player-secret-001"
OTHER_SECRET = "player-secret-002"


def write_game_level(slug, doc, campaign=None):
    """Simulate the separate offline tool that writes canonical level files.
    campaign=<slug> drops the file in a campaign subdirectory instead of flat."""
    d = os.path.join(LEVELS_DIR, campaign) if campaign else LEVELS_DIR
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f"{slug}.json"), "w") as f:
        json.dump(doc, f)


# --- users ----------------------------------------------------------------
section("Users")
r = client.post("/users", json={"secret_id": USER_SECRET})
check(r.status_code == 200, "create user 200")
body = r.json()
first_name = body.get("public_name")
check(bool(first_name), "user got a generated public_name")
check(body.get("is_admin") is False, "ordinary user reports is_admin=false")

r2 = client.post("/users", json={"secret_id": USER_SECRET})
check(r2.json().get("public_name") == first_name, "get-or-create is idempotent (same name)")

# names must be Adjective+Noun+Number from the curated lists
r = client.put("/users/name", json={"secret_id": USER_SECRET, "public_name": "SwiftAxolotl7"})
check(r.status_code == 200 and r.json()["public_name"] == "SwiftAxolotl7", "rename to valid pattern works")
r = client.put("/users/name", json={"secret_id": USER_SECRET, "public_name": "not valid!!"})
check(r.status_code == 400, "free-text name rejected 400")
r = client.put("/users/name", json={"secret_id": USER_SECRET, "public_name": "ZzzWolf9"})
check(r.status_code == 400, "unknown-word name rejected 400")

# second user, then a name collision on a valid name
client.post("/users", json={"secret_id": OTHER_SECRET})
r = client.put("/users/name", json={"secret_id": OTHER_SECRET, "public_name": "SwiftAxolotl7"})
check(r.status_code == 409, "duplicate name rejected 409")
r = client.put("/users/name", json={"secret_id": "nobody", "public_name": "BraveOtter1"})
check(r.status_code == 404, "rename unknown user 404")

# --- game levels (read-only; files placed on disk by a separate tool) ------
section("Game levels (read-only files)")
write_game_level("forest-1", {"title": "Forest 1", "order": 1,
                              "level_data": SAMPLE_LEVEL, "updated_at": "2026-01-01"})
write_game_level("forest-2", {"title": "Forest 2", "order": 0, "level_data": SAMPLE_LEVEL})

r = client.get("/game-levels/forest-1")
check(r.status_code == 200 and r.json()["title"] == "Forest 1", "fetch game level")
check(r.json()["level_data"]["coins"][0]["type"] == "red", "game level data round-trips")

# lightweight listing omits level_data; ?full=true includes it
r = client.get("/game-levels")
slugs = [lv["slug"] for lv in r.json()["levels"]]
check(slugs == ["forest-2", "forest-1"], "listing sorted by order then slug")
check("level_data" not in r.json()["levels"][0], "default listing omits level_data")

r = client.get("/game-levels?full=true")
first = r.json()["levels"][0]
check(first["level_data"]["name"] == "Test Level", "full=true includes level_data")

# campaign subdirectories: each is a named group; _campaign.json sets title +
# position; the flat listing orders campaign-first and tags every level
write_game_level("_campaign", {"title": "Intro", "order": -1}, campaign="intro")
write_game_level("intro-1", {"title": "Intro 1", "order": 0, "level_data": SAMPLE_LEVEL},
                 campaign="intro")
r = client.get("/game-levels")
body = r.json()
check([lv["slug"] for lv in body["levels"]] == ["intro-1", "forest-2", "forest-1"],
      "campaign order ranks groups before level order")
check(body["levels"][0]["campaign"] == "intro"
      and body["levels"][0]["campaign_title"] == "Intro", "levels tagged with their campaign")
check(any(c["slug"] == "intro" and c["title"] == "Intro" and c["count"] == 1
          for c in body["campaigns"]), "campaigns listed with title and count")
check(all(lv["slug"] != "_campaign" for lv in body["levels"]),
      "_campaign.json meta is not a level")
r = client.get("/game-levels/intro-1")
check(r.status_code == 200 and r.json()["campaign"] == "intro",
      "single fetch finds a level inside a campaign dir")

# there is NO write path through the API anymore
r = client.put("/game-levels/forest-3", json={"secret_id": USER_SECRET, "level_data": SAMPLE_LEVEL})
check(r.status_code == 405, "PUT game level is gone (405 method not allowed)")
r = client.request("DELETE", "/game-levels/forest-1", json={"secret_id": USER_SECRET})
check(r.status_code == 405, "DELETE game level is gone (405 method not allowed)")

r = client.get("/game-levels/missing")
check(r.status_code == 404, "missing game level 404")

# dots are the path-traversal vector; the slug regex must reject them on read
r = client.get("/game-levels/e.g")
check(r.status_code == 400, "slug with a dot rejected 400 (traversal guard)")

# --- user levels: save (draft) → update → publish -------------------------
section("User levels: draft → update → publish")
r = client.post("/levels", json={"secret_id": USER_SECRET, "title": "Sleepy Otter Orchard", "level_data": SAMPLE_LEVEL})
check(r.status_code == 200, "save level 200")
level_id = r.json()["level_id"]
check(bool(level_id) and len(level_id) == 8, "save returns an 8-char level_id")
check(r.json()["published"] is False, "saved level starts as a draft")

r = client.get(f"/levels/{level_id}")
check(r.status_code == 200 and r.json()["creator_name"] == "SwiftAxolotl7", "fetch shows creator name")
check(r.json()["level_data"]["name"] == "Test Level", "user level data round-trips")
check(r.json()["published"] is False, "draft reports published=false")
check(r.json()["stats"]["plays"] == 0, "fresh level has zero stats")

# a draft is private — not in public browsing
r = client.get("/levels?sort=new")
check(r.json()["total"] == 0, "drafts are hidden from public browsing")

# creator sees their own draft (with status) via /users/{secret}/levels
r = client.get(f"/users/{USER_SECRET}/levels")
check(r.status_code == 200 and r.json()["count"] == 1, "creator sees their draft")
check(r.json()["levels"][0]["published"] is False, "creator's level shows draft status")

# re-save (designer edit) updates in place — no duplicate row
edited = dict(SAMPLE_LEVEL, name="Test Level v2")
r = client.put(f"/levels/{level_id}", json={"secret_id": USER_SECRET, "title": "Windy Otter Orchard", "level_data": edited})
check(r.status_code == 200, "update (re-save) 200")
check(client.get(f"/levels/{level_id}").json()["level_data"]["name"] == "Test Level v2", "update overwrote data")
check(client.get(f"/users/{USER_SECRET}/levels").json()["count"] == 1, "re-save did not duplicate")

# only the creator may update
r = client.put(f"/levels/{level_id}", json={"secret_id": OTHER_SECRET, "level_data": edited})
check(r.status_code == 403, "non-creator cannot update level")

# publish it → now public
r = client.post(f"/levels/{level_id}/publish", json={"secret_id": OTHER_SECRET})
check(r.status_code == 403, "non-creator cannot publish level")
r = client.post(f"/levels/{level_id}/publish", json={"secret_id": USER_SECRET})
check(r.status_code == 200 and r.json()["published"] is True, "creator publishes level")
check(client.get(f"/levels/{level_id}").json()["published"] is True, "level now reports published")
r = client.get("/levels?sort=new")
check(r.json()["total"] == 1 and r.json()["levels"][0]["level_id"] == level_id,
      "published level appears in public browsing")

# a second, still-draft level by another user stays hidden
client.post("/levels", json={"secret_id": OTHER_SECRET, "title": "Lucky Frog Meadow", "level_data": SAMPLE_LEVEL})
check(client.get("/levels?sort=new").json()["total"] == 1, "other user's draft stays hidden")

r = client.get("/levels/nope")
check(r.status_code == 404, "unknown level 404")

# --- interactions ---------------------------------------------------------
section("Interactions")
def log(secret, lid, ltype, event):
    return client.post("/interactions",
                       json={"secret_id": secret, "level_id": lid, "level_type": ltype, "event": event})

# a realistic session on the user level: loads, deaths, resets, a completion
for _ in range(3):
    check(log(USER_SECRET, level_id, "user", "load").status_code == 200, "log load")
log(USER_SECRET, level_id, "user", "death")
log(USER_SECRET, level_id, "user", "death")
log(USER_SECRET, level_id, "user", "reset")
log(USER_SECRET, level_id, "user", "complete")

r = client.post("/interactions",
                json={"secret_id": USER_SECRET, "level_id": level_id, "level_type": "user", "event": "explode"})
check(r.status_code == 400, "invalid event rejected 400")
r = client.post("/interactions",
                json={"secret_id": USER_SECRET, "level_id": level_id, "level_type": "banana", "event": "load"})
check(r.status_code == 400, "invalid level_type rejected 400")

r = client.get(f"/levels/{level_id}/stats")
s = r.json()
check(s["deaths"] == 2 and s["resets"] == 1 and s["completes"] == 1,
      "per-level stat counts correct")
check(s["plays"] == 4 and s["failures"] == 3, "plays/failures derived from outcomes (loads don't count)")
check(s["win_rate"] == round(1 / 4, 3), "win_rate computed")

# game-level interactions are tracked independently
log(USER_SECRET, "forest-1", "game", "load")
log(USER_SECRET, "forest-1", "game", "complete")
gs = client.get("/levels/forest-1/stats?level_type=game").json()
check(gs["completes"] == 1 and gs["plays"] == 1, "game-level stats tracked separately")

# creator's own listing carries the same aggregates (single query, no N+1)
mine = client.get(f"/users/{USER_SECRET}/levels").json()["levels"][0]
check(mine["stats"]["plays"] == 4 and mine["stats"]["win_rate"] == 0.25,
      "creator listing carries per-level stats")

r = client.get(f"/stats/{USER_SECRET}")
check(r.status_code == 200 and r.json()["total_events"] == 9, "user history count (7 user + 2 game)")

# sorting reflects interactions: played sort puts the busy level first
r = client.get("/levels?sort=played")
check(r.json()["levels"][0]["level_id"] == level_id, "sort=played ranks busiest level first")
r = client.get("/levels?sort=completed")
check(r.json()["levels"][0]["completes"] == 1, "sort=completed surfaces completed level")

# pagination is real: limit/offset slice in SQL, total reports the full count
r2 = client.post("/levels", json={"secret_id": OTHER_SECRET, "title": "Quiet Snail Spire", "level_data": SAMPLE_LEVEL})
second_id = r2.json()["level_id"]
client.post(f"/levels/{second_id}/publish", json={"secret_id": OTHER_SECRET})
page = client.get("/levels?sort=new&limit=1&offset=0").json()
check(len(page["levels"]) == 1 and page["total"] == 2, "limit=1 returns one level, total counts all")
check(page["levels"][0]["level_id"] == second_id, "sort=new page 1 is the newest level")
page2 = client.get("/levels?sort=new&limit=1&offset=1").json()
check(page2["levels"][0]["level_id"] == level_id, "offset=1 returns the next level")
r = client.request("DELETE", f"/levels/{second_id}", json={"secret_id": OTHER_SECRET})
check(r.status_code == 200, "cleanup: second level deleted")

# --- interaction telemetry: time_ms, stats blob, star -----------------------
section("Interaction telemetry (time / stats / star)")
def log_full(event, extra):
    return client.post("/interactions", json={
        "secret_id": USER_SECRET, "level_id": "forest-2", "level_type": "game",
        "event": event, **extra})

r = log_full("complete", {"time_ms": 12345,
                          "stats": {"apples": 5, "apples_total": 5, "shots": 7}})
check(r.status_code == 200 and r.json()["star"] is True,
      "complete with all apples earns a star")
r = log_full("complete", {"time_ms": 20000, "stats": {"apples": 3, "apples_total": 5}})
check(r.json()["star"] is False, "complete missing apples earns no star")
r = log_full("death", {"time_ms": 5000, "stats": {"height": 42, "apples": 3}})
check(r.status_code == 200, "death carries time + free-form stats")
r = log_full("complete", {"time_ms": -5})
check(r.status_code == 200, "absurd time_ms dropped, event still recorded")

s = client.get("/levels/forest-2/stats?level_type=game").json()
check(s["completes"] == 3 and s["stars"] == 1, "level stats count completes + stars")
check(s["best_time_ms"] == 12345, "best completion time tracked")
check(s["avg_time_ms"] == round((12345 + 20000) / 2),
      "avg completion time over timed completes only")

# per-player progress read model (drives the browser's played/star marks)
r = client.get(f"/users/{USER_SECRET}/progress")
check(r.status_code == 200 and r.json()["count"] == 3,
      "progress has one row per level touched")
prog = {p["level_id"]: p for p in r.json()["progress"]}
f2 = prog["forest-2"]
check(f2["plays"] == 4 and f2["completes"] == 3 and f2["star"] is True
      and f2["best_time_ms"] == 12345, "progress row aggregates plays/stars/best time")
check(prog[level_id]["completed"] is True, "user-level progress marks completion")
r = client.get("/users/nobody/progress")
check(r.status_code == 404, "progress for unknown user 404")

# raw history is paginated and round-trips the stats blob
h = client.get(f"/stats/{USER_SECRET}?limit=2").json()
check(len(h["events"]) == 2 and h["total_events"] == 13, "history pagination + total")
check(h["events"][0]["stats"] is None or isinstance(h["events"][0]["stats"], dict),
      "history stats field decodes to JSON")
newest = client.get(f"/stats/{USER_SECRET}?limit=1").json()["events"][0]
check(newest["event"] == "complete" and newest["time_ms"] is None,
      "newest event first; dropped time stays null")

# --- delete authorization -------------------------------------------------
section("Level deletion authz")
r = client.request("DELETE", f"/levels/{level_id}", json={"secret_id": OTHER_SECRET})
check(r.status_code == 403, "non-owner cannot delete level")
r = client.request("DELETE", f"/levels/{level_id}", json={"secret_id": USER_SECRET})
check(r.status_code == 200, "owner deletes their level")
check(client.get(f"/levels/{level_id}").status_code == 404, "deleted level is gone")

# --- direct DB inspection -------------------------------------------------
section("Database inspection")
conn = sqlite3.connect(DB_PATH)
conn.row_factory = sqlite3.Row
cur = conn.cursor()

tables = {r["name"] for r in cur.execute(
    "SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
check({"users", "levels", "interactions", "level_stats", "user_progress"}.issubset(tables),
      "all five tables exist")

# the counters must mirror the raw interaction outcomes exactly
row = cur.execute(
    "SELECT deaths, resets, completes FROM level_stats WHERE level_id = ? AND level_type = 'user'",
    (level_id,)).fetchone()
check(row and row["deaths"] == 2 and row["resets"] == 1 and row["completes"] == 1,
      "level_stats counters match logged interactions")

# no admin flag on the users table anymore
user_cols = {r["name"] for r in cur.execute("PRAGMA table_info(users)").fetchall()}
check("is_admin" not in user_cols, "users table has no is_admin column")

n_inter = cur.execute("SELECT COUNT(*) FROM interactions").fetchone()[0]
check(n_inter == 13, "interactions rows persisted (13)")

# interactions are append-only: deleting the level must NOT delete its history
n_after_delete = cur.execute(
    "SELECT COUNT(*) FROM interactions WHERE level_id = ?", (level_id,)).fetchone()[0]
check(n_after_delete == 7, "interaction history survives level deletion")

print("\n--- DB snapshot ---")
for tbl in ("users", "levels", "interactions"):
    n = cur.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
    print(f"  {tbl}: {n} rows")
print("  interactions by event:")
for row in cur.execute("SELECT event, COUNT(*) n FROM interactions GROUP BY event ORDER BY event"):
    print(f"    {row['event']:>9}: {row['n']}")

# level_stats and user_progress are rebuildable read models: drop them and
# init_db must backfill both from the append-only interactions table
cur.execute("DROP TABLE level_stats")
cur.execute("DROP TABLE user_progress")
conn.commit()
conn.close()
main.init_db()
conn = sqlite3.connect(DB_PATH)
conn.row_factory = sqlite3.Row
cur = conn.cursor()
row = cur.execute(
    "SELECT deaths, resets, completes FROM level_stats WHERE level_id = ? AND level_type = 'user'",
    (level_id,)).fetchone()
check(row and row["deaths"] == 2 and row["resets"] == 1 and row["completes"] == 1,
      "level_stats backfilled from interaction history")
row = cur.execute(
    "SELECT stars, best_time_ms, timed_completes FROM level_stats "
    "WHERE level_id = 'forest-2' AND level_type = 'game'").fetchone()
check(row and row["stars"] == 1 and row["best_time_ms"] == 12345 and row["timed_completes"] == 2,
      "level_stats backfill recovers stars + completion times")
row = cur.execute(
    "SELECT plays, completes, stars, best_time_ms FROM user_progress "
    "WHERE level_id = 'forest-2' AND level_type = 'game'").fetchone()
check(row and row["plays"] == 4 and row["completes"] == 3 and row["stars"] == 1
      and row["best_time_ms"] == 12345, "user_progress backfilled from interaction history")
conn.close()

# --- admin: identity, tutorial text, featuring, stats ----------------------
section("Admin")
ADMIN_SECRET = "admin-secret-for-tests"

r = client.post("/users", json={"secret_id": ADMIN_SECRET})
check(r.json()["is_admin"] is True, "admin account reports is_admin")
check(r.json()["public_name"] == "TheGardener", "admin gets the configured name")
r = client.post("/users", json={"secret_id": USER_SECRET})
check(r.json()["is_admin"] is False, "normal account is not admin")

# tutorial text: stripped for everyone, kept (and clamped) for the admin
TEXTED = dict(SAMPLE_LEVEL, texts=[
    {"x": 3, "y": 18, "text": "Drag down to aim"},
    {"x": 5, "y": 10, "text": "x" * 5000, "size": 99},     # over both caps
    {"x": 1, "y": 1, "text": "   "},                       # blank → dropped
])
r = client.post("/levels", json={"secret_id": USER_SECRET,
                                 "title": "Sleepy Otter Orchard", "level_data": TEXTED})
plain_id = r.json()["level_id"]
check("texts" not in client.get(f"/levels/{plain_id}").json()["level_data"],
      "non-admin save loses tutorial text (level itself survives)")

r = client.post("/levels", json={"secret_id": ADMIN_SECRET,
                                 "title": "Windy Frog Meadow", "level_data": TEXTED})
admin_id = r.json()["level_id"]
texts = client.get(f"/levels/{admin_id}").json()["level_data"]["texts"]
check(len(texts) == 2, "admin save keeps real labels, drops blank ones")
check(texts[0]["text"] == "Drag down to aim", "label text round-trips")
check(len(texts[1]["text"]) == 300 and texts[1]["size"] == 3.0,
      "oversized label clamped to caps")

# free-text titles: the admin may name a level anything; everyone else is held
# to the word bank (which would reject this one for not being three bank words)
r = client.post("/levels", json={"secret_id": USER_SECRET,
                                 "title": "My Cool Custom Level!", "level_data": SAMPLE_LEVEL})
check(r.status_code == 400, "non-admin free-text title rejected 400")
r = client.post("/levels", json={"secret_id": ADMIN_SECRET,
                                 "title": "My Cool Custom Level!", "level_data": SAMPLE_LEVEL})
check(r.status_code == 200, "admin free-text title accepted")
free_id = r.json()["level_id"]
check(client.get(f"/levels/{free_id}").json()["title"] == "My Cool Custom Level!",
      "admin free-text title round-trips")
r = client.post(f"/levels/{free_id}/publish", json={"secret_id": ADMIN_SECRET})
check(r.status_code == 200 and r.json()["title"] == "My Cool Custom Level!",
      "admin publishes a free-text-named level")
r = client.post("/levels", json={"secret_id": ADMIN_SECRET,
                                 "title": "x" * 200, "level_data": SAMPLE_LEVEL})
check(r.status_code == 400, "even admin titles are length-capped")

# a non-admin update must not smuggle text into an existing level either
r = client.put(f"/levels/{plain_id}", json={"secret_id": USER_SECRET, "level_data": TEXTED})
check("texts" not in client.get(f"/levels/{plain_id}").json()["level_data"],
      "non-admin update also loses tutorial text")

# featuring: admin-only, and the featured listing filters to published picks
r = client.post(f"/levels/{plain_id}/feature", json={"secret_id": USER_SECRET})
check(r.status_code == 403, "non-admin cannot feature")
r = client.post(f"/levels/{plain_id}/feature", json={"secret_id": ADMIN_SECRET})
check(r.status_code == 200 and r.json()["featured"] is True, "admin features a level")
check(client.get(f"/levels/{plain_id}").json()["featured"] is True,
      "level reports featured")
check(client.get("/levels?featured=true").json()["total"] == 0,
      "featured draft stays out of the public featured list")
client.post(f"/levels/{plain_id}/publish", json={"secret_id": USER_SECRET})
feat = client.get("/levels?featured=true").json()
check(feat["total"] == 1 and feat["levels"][0]["level_id"] == plain_id,
      "featured+published level appears in the featured list")
check(feat["levels"][0]["featured"] is True, "featured flag rides the listing")
r = client.post(f"/levels/{plain_id}/feature",
                json={"secret_id": ADMIN_SECRET, "featured": False})
check(r.status_code == 200 and client.get("/levels?featured=true").json()["total"] == 0,
      "unfeaturing empties the featured list")
check(client.get("/levels/nope000/stats").status_code == 200, "stats route unaffected")
r = client.post("/levels/nope000/feature", json={"secret_id": ADMIN_SECRET})
check(r.status_code == 404, "featuring an unknown level 404s")

# stats dashboard: admin only
check(client.get(f"/admin/{USER_SECRET}/stats").status_code == 403,
      "non-admin cannot read admin stats")
r = client.get(f"/admin/{ADMIN_SECRET}/stats")
check(r.status_code == 200, "admin stats 200")
body = r.json()
check({"users", "levels", "interactions", "top_levels", "top_players"} <= set(body),
      "stats payload carries every section")
check(body["users"]["total"] >= 2 and body["levels"]["total"] >= 2,
      "stats counters are populated")

# --- replays ----------------------------------------------------------------
section("Replays")
SAMPLE_REPLAY = {
    "snapshot": {"gravity": 14, "launch": 6.5},
    "events": [{"t": 3, "type": "grab", "x": 3, "y": 20},
               {"t": 40, "type": "release", "x": 4, "y": 22}],
    "endTick": 300,
}


def post_replay(**over):
    body = {"secret_id": USER_SECRET, "level_id": "forest-2", "level_type": "game",
            "title": "Forest Two", "level_data": SAMPLE_LEVEL,
            "replay": SAMPLE_REPLAY, "points": 3, "points_total": 4,
            "time_ms": 5100, "star": False, "won": True}
    body.update(over)
    return client.post("/replays", json=body)


r = post_replay()
check(r.status_code == 200 and r.json()["stored"] is True, "replay stored")
rid = r.json()["replay_id"]
r = post_replay(secret_id=OTHER_SECRET, won=False, star=False, points=1,
                title="  Forest   Two  ", time_ms=None)
check(r.json()["stored"] is True, "second replay (a defeat) stored")

r = post_replay(level_type="bogus")
check(r.status_code == 400, "unknown level_type rejected")
r = post_replay(level_id="  ")
check(r.status_code == 400, "blank level_id rejected")
r = post_replay(replay={"events": "nope", "endTick": 1, "snapshot": {}})
check(r.status_code == 400, "malformed replay blob rejected")
r = post_replay(replay=dict(SAMPLE_REPLAY,
                            events=[{"t": i, "type": "aim", "x": 1.23456789, "y": 2.3456789}
                                    for i in range(20000)]))
check(r.status_code == 200 and r.json()["stored"] is False,
      "oversized replay answered softly (stored=false)")
r = post_replay(time_ms=-5, title="x" * 500)
check(r.json()["stored"] is True, "bad telemetry dropped, replay still stored")

listing = client.get("/replays").json()
check(listing["total"] == 3 and len(listing["replays"]) == 3, "listing counts stored replays")
check(listing["replays"][0]["title"] == "x" * main.MAX_REPLAY_TITLE,
      "newest first; long title clamped")
check(listing["replays"][0]["time_ms"] is None, "out-of-range time_ms dropped")
check("replay" not in listing["replays"][0] and "level_data" not in listing["replays"][0],
      "listing carries metadata only (no blobs)")
check(listing["replays"][1]["title"] == "Forest Two", "title whitespace normalised")
won_only = client.get("/replays?won=true").json()
check(won_only["total"] == 2, "won=true filter")
check(client.get("/replays?won=false").json()["total"] == 1, "won=false filter")

full = client.get(f"/replays/{rid}").json()
check(full["replay"] == SAMPLE_REPLAY, "replay blob round-trips")
check(full["level_data"] == SAMPLE_LEVEL, "level snapshot round-trips")
check(full["player_name"] and full["won"] is True and full["points"] == 3,
      "full record carries player + outcome")
check(client.get("/replays/999999").status_code == 404, "unknown replay 404s")

# the ingestion kill-switch: reads stay up, writes answer stored=false
main.STORE_REPLAYS = False
r = post_replay()
check(r.status_code == 200 and r.json()["stored"] is False,
      "STORE_REPLAYS off → soft refusal")
check(client.get("/replays").json()["total"] == 3, "…and nothing was written")
main.STORE_REPLAYS = True

body = client.get(f"/admin/{ADMIN_SECRET}/stats").json()
check(body.get("replays", {}).get("total") == 3, "admin stats count replays")

# --- votes ------------------------------------------------------------------
section("Votes")
# plain_id and free_id were both published above; free_id stays at zero votes
r = client.post(f"/levels/{plain_id}/vote", json={"secret_id": USER_SECRET})
check(r.status_code == 200 and r.json()["voted"] is True and r.json()["votes"] == 1,
      "first upvote counts")
r = client.post(f"/levels/{plain_id}/vote", json={"secret_id": USER_SECRET})
check(r.json()["votes"] == 1, "same user voting again is a no-op (still 1)")
r = client.post(f"/levels/{plain_id}/vote", json={"secret_id": OTHER_SECRET})
check(r.json()["votes"] == 2, "second user's vote counts (2)")

check(client.get(f"/levels/{plain_id}").json()["votes"] == 2,
      "level record carries its vote count")
top = client.get("/levels?sort=top").json()
check(top["levels"][0]["level_id"] == plain_id and top["levels"][0]["votes"] == 2,
      "sort=top ranks the most-voted level first")
check("votes" in top["levels"][-1], "listing carries votes on every level")

r = client.get(f"/users/{USER_SECRET}/votes")
check(r.status_code == 200 and r.json()["level_ids"] == [plain_id],
      "user's voted-level list round-trips")

r = client.post(f"/levels/{plain_id}/vote",
                json={"secret_id": OTHER_SECRET, "vote": False})
check(r.json()["voted"] is False and r.json()["votes"] == 1, "un-vote takes the thumb back")
r = client.post(f"/levels/{plain_id}/vote",
                json={"secret_id": OTHER_SECRET, "vote": False})
check(r.json()["votes"] == 1, "un-voting twice is a no-op")

r = client.post("/levels/nope000/vote", json={"secret_id": USER_SECRET})
check(r.status_code == 404, "voting on an unknown level 404s")
r = client.post("/levels", json={"secret_id": USER_SECRET,
                                 "title": "Mossy Newt Gully", "level_data": SAMPLE_LEVEL})
draft_id = r.json()["level_id"]
r = client.post(f"/levels/{draft_id}/vote", json={"secret_id": USER_SECRET})
check(r.status_code == 400, "voting on a draft rejected 400")

# the counter is a rebuildable read model: init_db recomputes it from level_votes
conn = sqlite3.connect(DB_PATH)
conn.execute("UPDATE levels SET votes = 99 WHERE level_id = ?", (plain_id,))
conn.commit()
conn.close()
main.init_db()
check(client.get(f"/levels/{plain_id}").json()["votes"] == 1,
      "init_db rebuilds levels.votes from level_votes")

# deleting a level clears its vote rows so the id can't inherit stale votes
r = client.request("DELETE", f"/levels/{draft_id}", json={"secret_id": USER_SECRET})
check(r.status_code == 200, "cleanup: draft deleted")
conn = sqlite3.connect(DB_PATH)
n = conn.execute("SELECT COUNT(*) FROM level_votes WHERE level_id = ?",
                 (draft_id,)).fetchone()[0]
check(n == 0, "deleted level leaves no vote rows behind")
conn.close()

# --- admin takedown (unpublish) ---------------------------------------------
section("Unpublish (admin takedown)")
check(client.get(f"/levels/{plain_id}").json()["published"] is True,
      "precondition: level is live")
client.post(f"/levels/{plain_id}/feature", json={"secret_id": ADMIN_SECRET})
r = client.post(f"/levels/{plain_id}/unpublish", json={"secret_id": USER_SECRET})
check(r.status_code == 403, "creator cannot unpublish via the takedown route")
r = client.post(f"/levels/{plain_id}/unpublish", json={"secret_id": ADMIN_SECRET})
check(r.status_code == 200 and r.json()["published"] is False, "admin takes the level down")
lv = client.get(f"/levels/{plain_id}").json()
check(lv["published"] is False and lv["featured"] is False,
      "takedown unpublishes AND unfeatures")
listed = [l["level_id"] for l in client.get("/levels?sort=new&limit=100").json()["levels"]]
check(plain_id not in listed, "taken-down level leaves public browsing")
mine = client.get(f"/users/{USER_SECRET}/levels").json()["levels"]
check(any(l["level_id"] == plain_id and l["published"] is False for l in mine),
      "creator keeps the level as a draft (hidden, not destroyed)")
r = client.post("/levels/nope000/unpublish", json={"secret_id": ADMIN_SECRET})
check(r.status_code == 404, "unpublishing an unknown level 404s")

# --- rate limiting -----------------------------------------------------------
section("Rate limiting")
main.RATE_WRITES_PER_MIN = 5
main._buckets.clear()
codes = [client.post("/interactions", json={
    "secret_id": USER_SECRET, "level_id": "forest-1",
    "level_type": "game", "event": "load"}).status_code for _ in range(8)]
check(codes[:5] == [200] * 5 and codes[5:] == [429] * 3,
      "write burst over the limit answers 429")
check(client.get("/levels").status_code == 200,
      "reads have their own bucket (unlimited here) and stay up")
main.RATE_WRITES_PER_MIN = 0
main._buckets.clear()
check(client.post("/interactions", json={
    "secret_id": USER_SECRET, "level_id": "forest-1",
    "level_type": "game", "event": "load"}).status_code == 200,
      "limit 0 disables the limiter")

# --- summary --------------------------------------------------------------
print(f"\n{'='*40}")
print(f"  {_passed} passed, {_failed} failed")
print(f"{'='*40}")
sys.exit(1 if _failed else 0)
