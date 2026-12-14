"""
Spinner API: players, the daily level, attempts and stars, community levels
with hearts, and challenge links.

Modelled on Slang's API: FastAPI + stdlib sqlite3, no accounts. A player is a
random secret key the server hands out on first visit; the client keeps it in
localStorage and sends it as the X-Player header. No logins, emails or SSO.

Official levels are files, not rows: ../levels/<slug>.json, released one per
day in the order ../levels/schedule.json lists them, starting at its "start"
date. Day boundaries are midnight in New York (America/New_York, so they follow
daylight saving). Unreleased levels are never served (no spoilers), except to
a dev server started with SPINNER_DEV=1.

Scoring is attempts only, never time:
  * Every started attempt is logged (attempts table, append-only). One that
    is never finished (tab closed) still counts as a failed attempt.
  * Attempt numbers count per player, per level, per New York day.
  * Winning an official level on today's 1st attempt is 3 stars, by the 5th is
    2, later is 1. A level's stars are its best single day (at most 3), so a
    level can be improved by coming back another day; the total is the sum.
  * Community levels earn no stars. Their creators get hearts when players
    who have beaten the level like it.

Admins: players whose numeric id is in ADMIN_IDS (comma-separated, e.g.
"1,7"; each device is its own player, so list every device you use) can see
upcoming levels and change the official set from the live site: publish a
level file, reorder the unreleased ones, make one today's level, or take one
out of the schedule. A player's id is shown on their You page. The level
files live in LEVELS_DIR, which in Docker is under the data volume so those
changes survive rebuilds; it is seeded from the levels in the image the first
time (LEVELS_SEED).
"""
from fastapi import FastAPI, HTTPException, Request, Header, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from contextlib import contextmanager
from datetime import datetime, date, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
import json
import os
import random
import re
import secrets
import shutil
import sqlite3
import time

DB_NAME = os.getenv("DATABASE_NAME", str(Path(__file__).parent / "spinner.db"))
LEVELS_DIR = Path(os.getenv("LEVELS_DIR", str(Path(__file__).parent.parent / "levels")))
DEV = (os.getenv("SPINNER_DEV") or "").lower() in {"1", "true", "yes", "on"}
ADMIN_IDS = {int(x) for x in re.split(r"[,\s]+", os.getenv("ADMIN_IDS") or "") if x.strip().isdigit()}
LEVELS_SEED = os.getenv("LEVELS_SEED")
NY = ZoneInfo("America/New_York")

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
COMMUNITY_RE = re.compile(r"^[a-z0-9]{6,12}$")
OUTCOMES = {"won", "lost", "restart", "quit"}
MAX_LEVEL_JSON = 60_000
MAX_INPUTS_JSON = 60_000


def stars_for(attempt_n: int) -> int:
    return 3 if attempt_n <= 1 else 2 if attempt_n <= 5 else 1


# --- Marbles ------------------------------------------------------------------
# A marble is a rarity plus a seed; the client grows the same design from them
# (src/marbles.js), so the server only stores those, plus the owner's colour
# choices. Beating an official level for the first time on a day rolls one.
RARITIES = ["common", "uncommon", "rare", "epic", "legendary"]
DROP_ODDS = {  # percent, by tier
    "normal": [56, 27, 12, 4.5, 0.5],
    "first_try": [30, 34, 22, 11, 3],
}
COLOR_SLOTS = {"base", "edge", "accent", "accent2", "core"}
HEX_RE = re.compile(r"^#[0-9a-f]{6}$")


def roll_rarity(first_try: bool, rng=random) -> str:
    return rng.choices(RARITIES, weights=DROP_ODDS["first_try" if first_try else "normal"])[0]


def marble_spec(row) -> dict | None:
    """The public shape of a marble: what any client needs to draw it."""
    if not row or row["rarity"] is None:
        return None
    return {"rarity": row["rarity"], "seed": row["seed"], "colors": json.loads(row["colors"]) if row["colors"] else None}


# --- Rate limiting (same token bucket as Slang) ------------------------------
RATE_WRITES_PER_MIN = int(os.getenv("RATE_LIMIT_WRITES") or 240)
RATE_READS_PER_MIN = int(os.getenv("RATE_LIMIT_READS") or 600)
TRUST_PROXY = (os.getenv("TRUST_PROXY") or "").lower() in {"1", "true", "yes", "on"}
_buckets: dict = {}


def _client_ip(request: Request) -> str:
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "?"


def rate_limited(kind: str, ip: str) -> bool:
    per_min = RATE_WRITES_PER_MIN if kind == "write" else RATE_READS_PER_MIN
    if per_min <= 0:
        return False
    now = time.monotonic()
    if len(_buckets) > 20_000:
        for k in [k for k, v in _buckets.items() if now - v[1] > 120]:
            del _buckets[k]
    b = _buckets.get((kind, ip))
    if b is None:
        b = _buckets[(kind, ip)] = [float(per_min), now]
    tokens = min(per_min, b[0] + (now - b[1]) * per_min / 60.0)
    b[1] = now
    if tokens < 1.0:
        b[0] = tokens
        return True
    b[0] = tokens - 1.0
    return False


app = FastAPI(title="Spinner API")


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    kind = "write" if request.method in ("POST", "PUT", "DELETE") else "read"
    if rate_limited(kind, _client_ip(request)):
        return JSONResponse({"detail": "Too many requests, slow down"}, status_code=429)
    return await call_next(request)


# --- Time -----------------------------------------------------------------
def now_utc() -> datetime:
    # tests monkeypatch this to move the clock
    return datetime.now(timezone.utc)


def ny_today() -> date:
    return now_utc().astimezone(NY).date()


def next_reset_iso() -> str:
    """The next New York midnight, as a UTC ISO string."""
    tomorrow = ny_today() + timedelta(days=1)
    return datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=NY).astimezone(timezone.utc).isoformat()


# --- Official levels (files) ---------------------------------------------
_file_cache: dict = {}


def _read_json(path: Path):
    st = path.stat()
    hit = _file_cache.get(path)
    if hit and hit[0] == st.st_mtime_ns:
        return hit[1]
    data = json.loads(path.read_text())
    _file_cache[path] = (st.st_mtime_ns, data)
    return data


def seed_levels():
    """First start with an empty LEVELS_DIR: copy in the levels the image shipped with."""
    if LEVELS_SEED and not (LEVELS_DIR / "schedule.json").exists() and Path(LEVELS_SEED).is_dir():
        shutil.copytree(LEVELS_SEED, LEVELS_DIR, dirs_exist_ok=True)


seed_levels()


def schedule() -> dict:
    p = LEVELS_DIR / "schedule.json"
    if not p.exists():
        return {"start": ny_today().isoformat(), "levels": []}
    return _read_json(p)


def official_list(include_unreleased: bool = False) -> list[dict]:
    """[{number, slug, date, released}] in schedule order."""
    sch = schedule()
    start = date.fromisoformat(sch["start"])
    today = ny_today()
    out = []
    for i, slug in enumerate(sch["levels"]):
        d = start + timedelta(days=i)
        released = d <= today
        if not released and not include_unreleased:
            break
        if not (LEVELS_DIR / f"{slug}.json").exists():
            continue
        out.append({"number": i + 1, "slug": slug, "date": d.isoformat(), "released": released})
    return out


def official_level(slug: str, upcoming: bool = False) -> dict:
    if not SLUG_RE.match(slug or ""):
        raise HTTPException(404, "No such level")
    entry = next((e for e in official_list(include_unreleased=DEV or upcoming) if e["slug"] == slug), None)
    if not entry:
        raise HTTPException(404, "No such level")
    return {**entry, "level": _read_json(LEVELS_DIR / f"{slug}.json")}


# --- Database -------------------------------------------------------------
@contextmanager
def db():
    conn = sqlite3.connect(DB_NAME, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    try:
        yield conn
    finally:
        conn.close()


def init_db():
    with db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS players (
                id INTEGER PRIMARY KEY,
                secret TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            -- every attempt ever started; outcome NULL = never finished (counts as a failure)
            CREATE TABLE IF NOT EXISTS attempts (
                id INTEGER PRIMARY KEY,
                player_id INTEGER NOT NULL REFERENCES players(id),
                level TEXT NOT NULL,          -- 'o:<slug>' official | 'c:<id>' community
                day TEXT NOT NULL,            -- New York date
                n INTEGER NOT NULL,           -- attempt number for this player+level+day
                outcome TEXT,                 -- won | lost | restart | quit | NULL
                ticks INTEGER,
                inputs TEXT,                  -- RLE of the run, kept for wins (replays, challenges)
                code TEXT UNIQUE,             -- challenge code, set on wins
                started_at TEXT NOT NULL,
                ended_at TEXT
            );
            CREATE INDEX IF NOT EXISTS attempts_pld ON attempts(player_id, level, day);
            CREATE INDEX IF NOT EXISTS attempts_pday ON attempts(player_id, day);
            -- one row per player+level+day: the read model behind history and stars
            CREATE TABLE IF NOT EXISTS days (
                player_id INTEGER NOT NULL REFERENCES players(id),
                level TEXT NOT NULL,
                day TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                won_at INTEGER,               -- attempt number of the day's first win
                stars INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (player_id, level, day)
            );
            -- best result per player+level (stars = best day)
            CREATE TABLE IF NOT EXISTS progress (
                player_id INTEGER NOT NULL REFERENCES players(id),
                level TEXT NOT NULL,
                stars INTEGER NOT NULL DEFAULT 0,
                best_attempts INTEGER,        -- fewest attempts on a winning day
                wins INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (player_id, level)
            );
            CREATE TABLE IF NOT EXISTS community (
                id TEXT PRIMARY KEY,
                player_id INTEGER NOT NULL REFERENCES players(id),
                title TEXT NOT NULL,
                level TEXT NOT NULL,
                hearts INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                removed INTEGER NOT NULL DEFAULT 0
            );
            -- marbles a player owns (rarity + seed draw the design; colors = their recolour)
            CREATE TABLE IF NOT EXISTS marbles (
                id INTEGER PRIMARY KEY,
                player_id INTEGER NOT NULL REFERENCES players(id),
                rarity TEXT NOT NULL,
                seed INTEGER NOT NULL,
                colors TEXT,
                level TEXT,                   -- the win that dropped it
                day TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS marbles_player ON marbles(player_id);
            CREATE TABLE IF NOT EXISTS hearts (
                level_id TEXT NOT NULL REFERENCES community(id),
                player_id INTEGER NOT NULL REFERENCES players(id),
                created_at TEXT NOT NULL,
                PRIMARY KEY (level_id, player_id)
            );
            """
        )
        # columns added after launch: the selected marble, and the marble a
        # winning run was played with (so challenge replays show it)
        for table, col, decl in [("players", "marble_id", "INTEGER"), ("attempts", "marble", "TEXT")]:
            if col not in {r[1] for r in c.execute(f"PRAGMA table_info({table})")}:
                c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
        c.commit()


init_db()


def iso() -> str:
    return now_utc().isoformat()


ADJECTIVES = ["Swift", "Quick", "Brave", "Clever", "Lucky", "Mighty", "Jolly", "Wild", "Cosmic", "Golden",
              "Crystal", "Neon", "Frosty", "Plucky", "Radiant", "Turbo", "Sunny", "Bold", "Calm", "Nimble"]
NOUNS = ["Spinner", "Marble", "Comet", "Pixel", "Falcon", "Fox", "Otter", "Wren", "Heron", "Lynx",
         "Gear", "Pebble", "Rocket", "Koi", "Sprocket", "Pinwheel", "Orbit", "Badger", "Finch", "Gecko"]
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{1,22}[A-Za-z0-9]$")


def player_by_secret(secret: str | None, required: bool = True):
    if not secret:
        if required:
            raise HTTPException(401, "Missing X-Player")
        return None
    with db() as c:
        row = c.execute("SELECT * FROM players WHERE secret = ?", (secret,)).fetchone()
    if not row and required:
        raise HTTPException(401, "Unknown player")
    return dict(row) if row else None


def is_admin(p: dict | None) -> bool:
    return bool(p) and p["id"] in ADMIN_IDS


def selected_marble(c, pid: int) -> dict | None:
    return marble_spec(c.execute(
        "SELECT m.* FROM players p JOIN marbles m ON m.id = p.marble_id AND m.player_id = p.id WHERE p.id = ?", (pid,)
    ).fetchone())


def player_totals(c, pid: int) -> dict:
    stars = c.execute(
        "SELECT COALESCE(SUM(stars), 0) FROM progress WHERE player_id = ? AND level LIKE 'o:%'", (pid,)
    ).fetchone()[0]
    hearts = c.execute(
        "SELECT COALESCE(SUM(hearts), 0) FROM community WHERE player_id = ? AND removed = 0", (pid,)
    ).fetchone()[0]
    return {"stars": stars, "hearts": hearts}


# --- Players ----------------------------------------------------------------
@app.get("/")
def root():
    return {"ok": True, "today": ny_today().isoformat(), "dev": DEV}


@app.post("/players")
def create_player():
    secret = secrets.token_urlsafe(18)
    name = f"{random.choice(ADJECTIVES)}{random.choice(NOUNS)}{random.randint(1, 999)}"
    with db() as c:
        c.execute("INSERT INTO players (secret, name, created_at) VALUES (?, ?, ?)", (secret, name, iso()))
        c.commit()
        pid = c.execute("SELECT id FROM players WHERE secret = ?", (secret,)).fetchone()[0]
    return {"secret": secret, "name": name, "id": pid, "admin": pid in ADMIN_IDS, "stars": 0, "hearts": 0}


@app.get("/me")
def me(x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        return {"name": p["name"], "id": p["id"], "admin": is_admin(p), "created_at": p["created_at"], **player_totals(c, p["id"]),
                "marble": selected_marble(c, p["id"]), "today": ny_today().isoformat(), "next_reset": next_reset_iso()}


class NameIn(BaseModel):
    name: str


@app.put("/me/name")
def rename(data: NameIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    name = data.name.strip()
    if not NAME_RE.match(name):
        raise HTTPException(400, "Names are 3–24 letters, numbers, spaces, - or _")
    with db() as c:
        c.execute("UPDATE players SET name = ? WHERE id = ?", (name, p["id"]))
        c.commit()
    return {"name": name}


# --- Official levels --------------------------------------------------------
def progress_map(c, pid: int | None, refs: list[str]) -> dict:
    if not pid or not refs:
        return {}
    today = ny_today().isoformat()
    q = ",".join("?" * len(refs))
    out = {r: {"stars": 0, "best_attempts": None, "wins": 0, "today": None} for r in refs}
    for row in c.execute(f"SELECT * FROM progress WHERE player_id = ? AND level IN ({q})", (pid, *refs)):
        out[row["level"]].update(stars=row["stars"], best_attempts=row["best_attempts"], wins=row["wins"])
    for row in c.execute(f"SELECT * FROM days WHERE player_id = ? AND day = ? AND level IN ({q})", (pid, today, *refs)):
        out[row["level"]]["today"] = {"attempts": row["attempts"], "won_at": row["won_at"], "stars": row["stars"]}
    return out


@app.get("/daily")
def daily(x_player: str | None = Header(None)):
    lst = official_list()
    if not lst:
        raise HTTPException(404, "No levels released yet")
    e = lst[-1]
    p = player_by_secret(x_player, required=False)
    with db() as c:
        prog = progress_map(c, p and p["id"], ["o:" + e["slug"]]).get("o:" + e["slug"])
    return {**e, "level": _read_json(LEVELS_DIR / f"{e['slug']}.json"), "progress": prog,
            "today": ny_today().isoformat(), "next_reset": next_reset_iso()}


@app.get("/official")
def official_index(x_player: str | None = Header(None)):
    """Every released level (plus upcoming ones on a dev server or for an admin), with the player's progress."""
    p = player_by_secret(x_player, required=False)
    lst = official_list(include_unreleased=DEV or is_admin(p))
    with db() as c:
        prog = progress_map(c, p and p["id"], ["o:" + e["slug"] for e in lst])
    levels = [{**e, "level": _read_json(LEVELS_DIR / f"{e['slug']}.json"), "progress": prog.get("o:" + e["slug"])} for e in lst]
    return {"levels": levels, "today": ny_today().isoformat(), "next_reset": next_reset_iso()}


@app.get("/official/{slug}")
def official_one(slug: str, x_player: str | None = Header(None)):
    p = player_by_secret(x_player, required=False)
    e = official_level(slug, upcoming=is_admin(p))
    with db() as c:
        e["progress"] = progress_map(c, p and p["id"], ["o:" + slug]).get("o:" + slug)
    return e


# --- Admin: the official set -------------------------------------------------
# Upcoming levels are attempted by nobody but admins, whose attempts on them
# aren't recorded (check_ref only knows released levels), so no stars early.
def require_admin(x_player: str | None) -> dict:
    p = player_by_secret(x_player)
    if not is_admin(p):
        raise HTTPException(403, "Admins only")
    return p


def released_count(sch: dict) -> int:
    """How many scheduled levels are out (today's included); they keep their place."""
    return max(0, (ny_today() - date.fromisoformat(sch["start"])).days + 1)


def write_schedule(sch: dict):
    LEVELS_DIR.mkdir(parents=True, exist_ok=True)
    tmp = LEVELS_DIR / "schedule.json.tmp"
    tmp.write_text(json.dumps(sch, indent=2) + "\n")
    tmp.replace(LEVELS_DIR / "schedule.json")


def editable_schedule() -> dict:
    sch = schedule()
    return {"start": sch["start"], "levels": list(sch["levels"])}


class OfficialIn(BaseModel):
    slug: str | None = None
    text: str = Field(..., max_length=MAX_LEVEL_JSON)  # the level file, as the editor formats it
    proof: list | None = None                           # the editor's winning run, if this version was beaten


@app.post("/admin/levels")
def admin_save_level(data: OfficialIn, x_player: str | None = Header(None)):
    """Write levels/<slug>.json (slug null = a new one, named from the level) and add it to the end of the schedule."""
    require_admin(x_player)
    try:
        level = json.loads(data.text)
    except ValueError:
        raise HTTPException(400, "Not a level")
    if not isinstance(level, dict) or not isinstance(level.get("ball"), dict):
        raise HTTPException(400, "Not a level")
    slug = data.slug
    if slug is not None and (not SLUG_RE.match(slug) or len(slug) > 40):
        raise HTTPException(400, "Bad slug")
    LEVELS_DIR.mkdir(parents=True, exist_ok=True)
    if slug is None:
        base = re.sub(r"[^a-z0-9]+", "-", str(level.get("name") or "level").lower()).strip("-")[:32] or "level"
        slug, n = base, 2
        while (LEVELS_DIR / f"{slug}.json").exists():
            slug, n = f"{base}-{n}", n + 1
    (LEVELS_DIR / f"{slug}.json").write_text(data.text if data.text.endswith("\n") else data.text + "\n")
    # a proof for an older version would be stale, so it goes
    proof = LEVELS_DIR / "proofs" / f"{slug}.json"
    if data.proof:
        if len(json.dumps(data.proof)) > MAX_INPUTS_JSON:
            raise HTTPException(400, "Proof too long")
        proof.parent.mkdir(parents=True, exist_ok=True)
        proof.write_text(json.dumps({"inputs": data.proof}) + "\n")
    elif proof.exists():
        proof.unlink()
    sch = editable_schedule()
    if slug not in sch["levels"]:
        sch["levels"].append(slug)
        write_schedule(sch)
    return {"slug": slug, "number": sch["levels"].index(slug) + 1}


class SlugIn(BaseModel):
    slug: str
    delta: int = 0


def _scheduled_upcoming(sch: dict, slug: str) -> int:
    if slug not in sch["levels"]:
        raise HTTPException(404, "Not in the schedule")
    i = sch["levels"].index(slug)
    if i < released_count(sch):
        raise HTTPException(400, "Released levels keep their place")
    return i


@app.post("/admin/schedule/move")
def admin_move(data: SlugIn, x_player: str | None = Header(None)):
    """Swap an upcoming level with its neighbour (delta -1 = a day earlier, +1 = later)."""
    require_admin(x_player)
    sch = editable_schedule()
    i = _scheduled_upcoming(sch, data.slug)
    j = i + (1 if data.delta > 0 else -1)
    if j < released_count(sch) or j >= len(sch["levels"]):
        raise HTTPException(400, "Can't move it further")
    sch["levels"][i], sch["levels"][j] = sch["levels"][j], sch["levels"][i]
    write_schedule(sch)
    return {"ok": True}


@app.post("/admin/schedule/today")
def admin_make_today(data: SlugIn, x_player: str | None = Header(None)):
    """Make an upcoming level today's: it takes today's slot and every level from
    today's on (today's old one included) moves a day later."""
    require_admin(x_player)
    sch = editable_schedule()
    i = _scheduled_upcoming(sch, data.slug)
    today = released_count(sch) - 1
    if today < 0:
        raise HTTPException(400, "The schedule hasn't started yet")
    sch["levels"].pop(i)
    sch["levels"].insert(today, data.slug)
    write_schedule(sch)
    return {"ok": True, "number": today + 1}


@app.post("/admin/schedule/remove")
def admin_unschedule(data: SlugIn, x_player: str | None = Header(None)):
    """Take an upcoming level out of the schedule (its file stays)."""
    require_admin(x_player)
    sch = editable_schedule()
    i = _scheduled_upcoming(sch, data.slug)
    sch["levels"].pop(i)
    write_schedule(sch)
    return {"ok": True}


# --- Attempts ---------------------------------------------------------------
def check_ref(ref: str) -> str:
    if ref.startswith("o:"):
        official_level(ref[2:])
        return ref
    if ref.startswith("c:") and COMMUNITY_RE.match(ref[2:]):
        with db() as c:
            if not c.execute("SELECT 1 FROM community WHERE id = ? AND removed = 0", (ref[2:],)).fetchone():
                raise HTTPException(404, "No such level")
        return ref
    raise HTTPException(400, "Bad level reference")


class StartIn(BaseModel):
    level: str


@app.post("/attempts")
def start_attempt(data: StartIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    ref = check_ref(data.level)
    day = ny_today().isoformat()
    with db() as c:
        c.execute(
            "INSERT INTO days (player_id, level, day, attempts) VALUES (?, ?, ?, 1) "
            "ON CONFLICT(player_id, level, day) DO UPDATE SET attempts = attempts + 1",
            (p["id"], ref, day),
        )
        n = c.execute("SELECT attempts FROM days WHERE player_id = ? AND level = ? AND day = ?", (p["id"], ref, day)).fetchone()[0]
        cur = c.execute(
            "INSERT INTO attempts (player_id, level, day, n, started_at) VALUES (?, ?, ?, ?, ?)",
            (p["id"], ref, day, n, iso()),
        )
        c.commit()
    return {"id": cur.lastrowid, "n": n, "day": day}


class EndIn(BaseModel):
    outcome: str
    ticks: int | None = Field(None, ge=0, le=60 * 60 * 60)
    inputs: list | None = None


@app.post("/attempts/{attempt_id}/end")
def end_attempt(attempt_id: int, data: EndIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    if data.outcome not in OUTCOMES:
        raise HTTPException(400, "Bad outcome")
    with db() as c:
        a = c.execute("SELECT * FROM attempts WHERE id = ? AND player_id = ?", (attempt_id, p["id"])).fetchone()
        if not a:
            raise HTTPException(404, "No such attempt")
        if a["outcome"] is not None:
            raise HTTPException(409, "Attempt already ended")
        inputs = None
        code = None
        if data.outcome == "won" and data.inputs is not None:
            inputs = json.dumps(data.inputs, separators=(",", ":"))
            if len(inputs) > MAX_INPUTS_JSON:
                inputs = None
        marble = None
        if data.outcome == "won":
            code = secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")
            sel = selected_marble(c, p["id"])
            marble = json.dumps(sel, separators=(",", ":")) if sel else None
        c.execute(
            "UPDATE attempts SET outcome = ?, ticks = ?, inputs = ?, code = ?, marble = ?, ended_at = ? WHERE id = ?",
            (data.outcome, data.ticks, inputs, code, marble, iso(), attempt_id),
        )
        result = {"outcome": data.outcome, "n": a["n"]}
        if data.outcome == "won":
            ref, day, pid = a["level"], a["day"], p["id"]
            drow = c.execute("SELECT * FROM days WHERE player_id = ? AND level = ? AND day = ?", (pid, ref, day)).fetchone()
            official = ref.startswith("o:")
            first_today = drow["won_at"] is None
            prev = c.execute("SELECT * FROM progress WHERE player_id = ? AND level = ?", (pid, ref)).fetchone()
            prev_stars = prev["stars"] if prev else 0
            if first_today:
                day_stars = stars_for(a["n"]) if official else 0
                c.execute("UPDATE days SET won_at = ?, stars = ? WHERE player_id = ? AND level = ? AND day = ?",
                          (a["n"], day_stars, pid, ref, day))
                c.execute(
                    "INSERT INTO progress (player_id, level, stars, best_attempts, wins) VALUES (?, ?, ?, ?, 1) "
                    "ON CONFLICT(player_id, level) DO UPDATE SET stars = MAX(stars, excluded.stars), "
                    "best_attempts = MIN(COALESCE(best_attempts, excluded.best_attempts), excluded.best_attempts), "
                    "wins = wins + 1",
                    (pid, ref, day_stars, a["n"]),
                )
            else:
                day_stars = drow["stars"]
            best = max(prev_stars, day_stars)
            # the first win of an official level on a day drops a marble
            drop = None
            if official and first_today:
                rarity = roll_rarity(a["n"] == 1)
                seed = random.randrange(1, 2**31 - 1)
                cur = c.execute(
                    "INSERT INTO marbles (player_id, rarity, seed, level, day, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (pid, rarity, seed, ref, day, iso()),
                )
                drop = {"id": cur.lastrowid, "rarity": rarity, "seed": seed, "colors": None}
            result.update(
                marble=drop,
                first_win_today=first_today,
                won_at=a["n"] if first_today else drow["won_at"],
                day_stars=day_stars,
                stars=best,
                gained=best - prev_stars,
                code=code,
            )
        c.commit()
        result["totals"] = player_totals(c, p["id"])
    return result


# --- History ----------------------------------------------------------------
def level_names(refs: set[str]) -> dict:
    out = {}
    numbers = {e["slug"]: e["number"] for e in official_list(include_unreleased=True)}
    with db() as c:
        for r in refs:
            if r.startswith("o:"):
                slug = r[2:]
                try:
                    name = _read_json(LEVELS_DIR / f"{slug}.json").get("name") or slug
                except (FileNotFoundError, json.JSONDecodeError):
                    name = slug
                out[r] = {"name": name, "number": numbers.get(slug)}
            else:
                row = c.execute("SELECT title FROM community WHERE id = ?", (r[2:],)).fetchone()
                out[r] = {"name": row["title"] if row else "Removed level", "number": None}
    return out


@app.get("/history")
def history(x_player: str | None = Header(None), before: str | None = None, days: int = Query(30, ge=1, le=120)):
    """Everything you did, a day at a time: per level, how many attempts and
    which one won. GET /history/attempts lists the attempts themselves."""
    p = player_by_secret(x_player)
    with db() as c:
        q = "SELECT DISTINCT day FROM days WHERE player_id = ?" + (" AND day < ?" if before else "") + " ORDER BY day DESC LIMIT ?"
        day_list = [r[0] for r in c.execute(q, (p["id"], before, days) if before else (p["id"], days))]
        rows = []
        if day_list:
            qm = ",".join("?" * len(day_list))
            rows = [dict(r) for r in c.execute(
                f"SELECT * FROM days WHERE player_id = ? AND day IN ({qm}) ORDER BY day DESC, rowid", (p["id"], *day_list))]
        totals = player_totals(c, p["id"])
        counts = c.execute(
            "SELECT COUNT(*) AS attempts, SUM(outcome = 'won') AS wins, COUNT(DISTINCT day) AS days FROM attempts WHERE player_id = ?",
            (p["id"],),
        ).fetchone()
    names = level_names({r["level"] for r in rows})
    out = {}
    for r in rows:
        out.setdefault(r["day"], []).append({**r, **names[r["level"]]})
    return {
        "days": [{"day": d, "levels": out[d]} for d in day_list],
        "more": len(day_list) == days,
        "totals": {**totals, "attempts": counts["attempts"], "wins": counts["wins"] or 0, "days": counts["days"]},
    }


@app.get("/history/attempts")
def history_attempts(level: str, day: str, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        rows = c.execute(
            "SELECT id, n, outcome, ticks, code, started_at, ended_at, inputs IS NOT NULL AS has_replay "
            "FROM attempts WHERE player_id = ? AND level = ? AND day = ? ORDER BY n",
            (p["id"], level, day),
        ).fetchall()
    return {"attempts": [dict(r) for r in rows]}


@app.get("/replays/{attempt_id}")
def replay(attempt_id: int, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        a = c.execute("SELECT level, inputs, ticks, marble FROM attempts WHERE id = ? AND player_id = ?", (attempt_id, p["id"])).fetchone()
    if not a or not a["inputs"]:
        raise HTTPException(404, "No replay")
    return {"level": a["level"], "inputs": json.loads(a["inputs"]), "ticks": a["ticks"],
            "marble": json.loads(a["marble"]) if a["marble"] else None}


# --- Challenges -------------------------------------------------------------
@app.get("/challenges/{code}")
def challenge(code: str):
    """A challenge link is a winning attempt: the level, who won it, and in how
    many attempts that day. Its run can be watched once you have played."""
    if not re.match(r"^[A-Za-z0-9]{4,16}$", code):
        raise HTTPException(404, "No such challenge")
    with db() as c:
        a = c.execute(
            "SELECT a.level, a.day, a.n, a.inputs, a.marble, p.name FROM attempts a JOIN players p ON p.id = a.player_id WHERE a.code = ?",
            (code,),
        ).fetchone()
        if not a:
            raise HTTPException(404, "No such challenge")
        won_at = c.execute("SELECT won_at FROM days d JOIN attempts a ON a.player_id = d.player_id AND a.level = d.level AND a.day = d.day WHERE a.code = ?", (code,)).fetchone()[0]
    ref = a["level"]
    level, number, title = None, None, None
    if ref.startswith("o:"):
        e = official_level(ref[2:])
        level, number, title = e["level"], e["number"], e["level"].get("name")
    else:
        lv = community_row(ref[2:])
        level, title = lv["level"], lv["title"]
    return {"ref": ref, "level": level, "number": number, "title": title, "name": a["name"], "day": a["day"],
            "attempts": won_at or a["n"], "inputs": json.loads(a["inputs"]) if a["inputs"] else None,
            "marble": json.loads(a["marble"]) if a["marble"] else None}


# --- Community levels ---------------------------------------------------------
class LevelIn(BaseModel):
    title: str
    level: dict


def clean_title(t: str) -> str:
    t = re.sub(r"\s+", " ", (t or "").strip())[:45]
    if len(t) < 2:
        raise HTTPException(400, "Give the level a name")
    return t


def community_row(level_id: str) -> dict:
    with db() as c:
        r = c.execute(
            "SELECT l.*, p.name AS author FROM community l JOIN players p ON p.id = l.player_id WHERE l.id = ? AND l.removed = 0",
            (level_id,),
        ).fetchone()
    if not r:
        raise HTTPException(404, "No such level")
    d = dict(r)
    d["level"] = json.loads(d["level"])
    return d


def community_out(c, rows, pid):
    ids = [r["id"] for r in rows]
    mine = set()
    stats = {}
    if ids:
        q = ",".join("?" * len(ids))
        if pid:
            mine = {r[0] for r in c.execute(f"SELECT level_id FROM hearts WHERE player_id = ? AND level_id IN ({q})", (pid, *ids))}
        for r in c.execute(
            f"SELECT substr(level, 3) AS id, COUNT(DISTINCT player_id) AS players, "
            f"COUNT(DISTINCT CASE WHEN outcome = 'won' THEN player_id END) AS winners "
            f"FROM attempts WHERE level IN ({','.join('?' * len(ids))}) GROUP BY level",
            ["c:" + i for i in ids],
        ):
            stats[r["id"]] = {"players": r["players"], "winners": r["winners"]}
    prog = progress_map(c, pid, ["c:" + i for i in ids])
    authors = {r["player_id"] for r in rows}
    marbles = {a: selected_marble(c, a) for a in authors}
    return [{
        "id": r["id"], "title": r["title"], "author": r["author"], "author_marble": marbles.get(r["player_id"]), "hearts": r["hearts"],
        "created_at": r["created_at"], "level": json.loads(r["level"]), "hearted": r["id"] in mine,
        "mine": bool(pid and r["player_id"] == pid), "progress": prog.get("c:" + r["id"]),
        **stats.get(r["id"], {"players": 0, "winners": 0}),
    } for r in rows]


@app.get("/community")
def community_list(sort: str = Query("new", pattern="^(new|hearts|mine)$"), offset: int = Query(0, ge=0),
                   limit: int = Query(30, ge=1, le=60), x_player: str | None = Header(None)):
    p = player_by_secret(x_player, required=False)
    pid = p and p["id"]
    where = "l.removed = 0"
    args: list = []
    if sort == "mine":
        if not pid:
            return {"levels": [], "more": False}
        where += " AND l.player_id = ?"
        args.append(pid)
    order = "l.hearts DESC, l.created_at DESC" if sort == "hearts" else "l.created_at DESC"
    with db() as c:
        rows = c.execute(
            f"SELECT l.*, p.name AS author FROM community l JOIN players p ON p.id = l.player_id WHERE {where} "
            f"ORDER BY {order} LIMIT ? OFFSET ?",
            (*args, limit + 1, offset),
        ).fetchall()
        more = len(rows) > limit
        return {"levels": community_out(c, rows[:limit], pid), "more": more}


@app.get("/community/{level_id}")
def community_get(level_id: str, x_player: str | None = Header(None)):
    p = player_by_secret(x_player, required=False)
    with db() as c:
        rows = c.execute(
            "SELECT l.*, p.name AS author FROM community l JOIN players p ON p.id = l.player_id WHERE l.id = ? AND l.removed = 0",
            (level_id,),
        ).fetchall()
        if not rows:
            raise HTTPException(404, "No such level")
        return community_out(c, rows, p and p["id"])[0]


@app.post("/community")
def community_publish(data: LevelIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    title = clean_title(data.title)
    blob = json.dumps(data.level, separators=(",", ":"))
    if len(blob) > MAX_LEVEL_JSON:
        raise HTTPException(413, "Level too large")
    lid = "".join(random.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(8))
    with db() as c:
        c.execute(
            "INSERT INTO community (id, player_id, title, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (lid, p["id"], title, blob, iso(), iso()),
        )
        c.commit()
    return {"id": lid}


@app.put("/community/{level_id}")
def community_update(level_id: str, data: LevelIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    title = clean_title(data.title)
    blob = json.dumps(data.level, separators=(",", ":"))
    if len(blob) > MAX_LEVEL_JSON:
        raise HTTPException(413, "Level too large")
    with db() as c:
        n = c.execute(
            "UPDATE community SET title = ?, level = ?, updated_at = ? WHERE id = ? AND player_id = ? AND removed = 0",
            (title, blob, iso(), level_id, p["id"]),
        ).rowcount
        c.commit()
    if not n:
        raise HTTPException(404, "No such level")
    return {"id": level_id}


@app.delete("/community/{level_id}")
def community_delete(level_id: str, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        n = c.execute("UPDATE community SET removed = 1 WHERE id = ? AND player_id = ?", (level_id, p["id"])).rowcount
        c.commit()
    if not n:
        raise HTTPException(404, "No such level")
    return {"ok": True}


class HeartIn(BaseModel):
    on: bool = True


@app.post("/community/{level_id}/heart")
def community_heart(level_id: str, data: HeartIn, x_player: str | None = Header(None)):
    """Like a level. Only players who have beaten it can, and not their own."""
    p = player_by_secret(x_player)
    lv = community_row(level_id)
    if lv["player_id"] == p["id"]:
        raise HTTPException(403, "That's your own level")
    with db() as c:
        beaten = c.execute(
            "SELECT 1 FROM attempts WHERE player_id = ? AND level = ? AND outcome = 'won' LIMIT 1", (p["id"], "c:" + level_id)
        ).fetchone()
        if not beaten:
            raise HTTPException(403, "Beat the level first")
        if data.on:
            c.execute("INSERT OR IGNORE INTO hearts (level_id, player_id, created_at) VALUES (?, ?, ?)", (level_id, p["id"], iso()))
        else:
            c.execute("DELETE FROM hearts WHERE level_id = ? AND player_id = ?", (level_id, p["id"]))
        c.execute("UPDATE community SET hearts = (SELECT COUNT(*) FROM hearts WHERE level_id = ?) WHERE id = ?", (level_id, level_id))
        c.commit()
        hearts = c.execute("SELECT hearts FROM community WHERE id = ?", (level_id,)).fetchone()[0]
    return {"hearts": hearts, "hearted": data.on}


# --- Marble collection ----------------------------------------------------------
@app.get("/marbles")
def marbles_list(x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        rows = c.execute("SELECT * FROM marbles WHERE player_id = ? ORDER BY id DESC", (p["id"],)).fetchall()
        sel = c.execute("SELECT marble_id FROM players WHERE id = ?", (p["id"],)).fetchone()[0]
    names = level_names({r["level"] for r in rows if r["level"]})
    return {
        "selected": sel,
        "odds": DROP_ODDS,
        "marbles": [{"id": r["id"], **marble_spec(r), "level": r["level"], "from": names.get(r["level"]),
                     "day": r["day"], "created_at": r["created_at"]} for r in rows],
    }


class SelectIn(BaseModel):
    id: int | None = None  # None = the conker everyone starts with


@app.put("/me/marble")
def marble_select(data: SelectIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    with db() as c:
        if data.id is not None and not c.execute(
            "SELECT 1 FROM marbles WHERE id = ? AND player_id = ?", (data.id, p["id"])
        ).fetchone():
            raise HTTPException(404, "Not your marble")
        c.execute("UPDATE players SET marble_id = ? WHERE id = ?", (data.id, p["id"]))
        c.commit()
        return {"selected": data.id, "marble": selected_marble(c, p["id"])}


class ColorsIn(BaseModel):
    colors: dict | None = None  # slot -> "#rrggbb"; None = back to the original


@app.put("/marbles/{marble_id}")
def marble_recolor(marble_id: int, data: ColorsIn, x_player: str | None = Header(None)):
    p = player_by_secret(x_player)
    colors = None
    if data.colors:
        if not set(data.colors) <= COLOR_SLOTS or not all(isinstance(v, str) and HEX_RE.match(v) for v in data.colors.values()):
            raise HTTPException(400, "Colours are #rrggbb for base, edge, accent, accent2 or core")
        colors = json.dumps(data.colors, separators=(",", ":"), sort_keys=True)
    with db() as c:
        n = c.execute("UPDATE marbles SET colors = ? WHERE id = ? AND player_id = ?", (colors, marble_id, p["id"])).rowcount
        c.commit()
        if not n:
            raise HTTPException(404, "Not your marble")
        row = c.execute("SELECT * FROM marbles WHERE id = ?", (marble_id,)).fetchone()
    return {"id": marble_id, **marble_spec(row)}
