"""
Slang API — level sharing + interaction tracking for the axolotl sling game.

Three storage layers:

  1. Game levels  → the curated, shipped campaign. Stored as ONE JSON FILE PER
     LEVEL on disk (game_levels/<slug>.json) so they diff and commit cleanly.
     The API only READS them — a separate offline tool writes the files when we
     promote a hand-made level into the canonical campaign.

  2. User levels  → community submissions, in the SQLite `levels` table.

  3. Interactions → every load / death / reset / complete a player triggers,
     in the SQLite `interactions` table. Watching it fill up tells us which
     community levels are worth surfacing.

The secret_id a client holds simply IS its account. One account is special:
the one whose secret_id equals ADMIN_SECRET (.env). That account can feature
levels, save levels carrying tutorial text, and read user statistics — all
enforced server-side in this file; the client merely hides or shows buttons.

Deliberately dependency-light (stdlib sqlite3, like the marble-run api it's
modelled on) so it stays trivial to run and commit alongside the game.
"""
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from datetime import datetime, timedelta
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import os
import json
import re
import secrets
import string
import random
import time

from dotenv import load_dotenv

load_dotenv()

# --- Config ---------------------------------------------------------------
DB_NAME = os.getenv("DATABASE_NAME", "slang.db")
GAME_LEVELS_DIR = Path(os.getenv("GAME_LEVELS_DIR", "game_levels"))

# The one privileged account ("me"). Whoever holds this secret_id can feature
# levels, save levels that carry tutorial text, and read the stats dashboard.
# Unset (e.g. a fresh checkout) means NO admin exists — nothing falls open.
ADMIN_SECRET = os.getenv("ADMIN_SECRET") or None
ADMIN_NAME = os.getenv("ADMIN_NAME") or None

# a slug is a filename — keep it filesystem-safe and traversal-proof
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

INTERACTION_EVENTS = {"load", "death", "reset", "complete"}
LEVEL_TYPES = {"game", "user"}

# bounds on admin-authored tutorial text riding inside level_data
MAX_TEXTS = 24                             # labels per level
MAX_TEXT_LEN = 300                         # characters per label

# Replays: every finished levels-mode attempt uploads its input recording
# (see frontend src/game/replay.js — {snapshot, events, endTick} re-simulates
# the run exactly). STORE_REPLAYS=0 switches ingestion off if the table grows
# too fast for the server; reads stay available either way.
STORE_REPLAYS = (os.getenv("STORE_REPLAYS") or "1").lower() not in {"0", "false", "no", "off"}
MAX_REPLAY_JSON = 400_000                  # serialized replay blob size cap
MAX_REPLAY_LEVEL_JSON = 400_000            # serialized level snapshot size cap
MAX_REPLAY_TITLE = 80                      # display title riding on a replay

# sanity bounds on the optional per-event telemetry. Out-of-range values are
# DROPPED (not 400d) — tracking is fire-and-forget on the client, so a bad
# field must never cost us the whole event.
MAX_TIME_MS = 24 * 60 * 60 * 1000          # nobody plays one attempt for a day
MAX_STATS_JSON = 2000                      # serialized stats blob size cap

# --- Rate limiting ---------------------------------------------------------
# Every endpoint is deliberately unauthenticated (the secret_id IS the
# account), so without a brake anyone with curl can flood the DB with users,
# draft levels and 400KB replay rows for free. This is a per-IP token bucket,
# in-process and stdlib-only like everything else here. Limits are per minute,
# generous enough that no real player ever sees a 429 (rapid-reset play peaks
# around 30 writes/min); 0 disables a limit. If the API sits behind a reverse
# proxy, set TRUST_PROXY=1 so the client IP comes from X-Forwarded-For —
# without a proxy that header is attacker-controlled, so it's off by default.
RATE_WRITES_PER_MIN = int(os.getenv("RATE_LIMIT_WRITES") or 120)
RATE_READS_PER_MIN = int(os.getenv("RATE_LIMIT_READS") or 300)
TRUST_PROXY = (os.getenv("TRUST_PROXY") or "").lower() in {"1", "true", "yes", "on"}
_buckets: dict = {}          # (kind, ip) → [tokens, last_refill_monotonic]


def _client_ip(request: Request) -> str:
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "?"


def rate_limited(kind: str, ip: str) -> bool:
    """Take one token from (kind, ip)'s bucket; True means over the limit.
    Runs on the event loop (no await between read and write), so the plain
    dict needs no lock."""
    per_min = RATE_WRITES_PER_MIN if kind == "write" else RATE_READS_PER_MIN
    if per_min <= 0:
        return False
    now = time.monotonic()
    # cap memory under an address-rotating flood: drop idle buckets in bulk
    if len(_buckets) > 20_000:
        stale = [k for k, v in _buckets.items() if now - v[1] > 120]
        for k in stale:
            del _buckets[k]
    key = (kind, ip)
    bucket = _buckets.get(key)
    if bucket is None:
        bucket = _buckets[key] = [float(per_min), now]
    tokens = min(per_min, bucket[0] + (now - bucket[1]) * per_min / 60.0)
    bucket[1] = now
    if tokens < 1.0:
        bucket[0] = tokens
        return True
    bucket[0] = tokens - 1.0
    return False


app = FastAPI(title="Slang API")


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    kind = "write" if request.method in ("POST", "PUT", "DELETE") else "read"
    if rate_limited(kind, _client_ip(request)):
        return JSONResponse({"detail": "Too many requests — slow down"}, status_code=429)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],          # tighten to the game's origin in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Name / id generation -------------------------------------------------
ADJECTIVES = [
    "Swift", "Quick", "Brave", "Clever", "Lucky", "Mighty", "Jolly", "Wild",
    "Cosmic", "Golden", "Crystal", "Shadow", "Neon", "Frosty", "Blazing",
    "Zesty", "Plucky", "Radiant", "Mystic", "Turbo", "Sunny", "Bold",
]
NOUNS = [
    "Axolotl", "Newt", "Otter", "Frog", "Gecko", "Salamander", "Tadpole",
    "Wolf", "Falcon", "Fox", "Panda", "Dragon", "Sprite", "Comet", "Pixel",
    "Phoenix", "Lynx", "Raven", "Koi", "Heron", "Marmot", "Wren",
]


ADJECTIVE_SET = set(ADJECTIVES)
NOUN_SET = set(NOUNS)
NAME_RE = re.compile(r"^([A-Za-z]+)(\d{1,3})$")


def generate_public_name() -> str:
    return f"{random.choice(ADJECTIVES)}{random.choice(NOUNS)}{random.randint(1, 999)}"


def validate_public_name(name: str) -> tuple[bool, str]:
    """Names are Adjective + Noun + Number, drawn from the curated word lists.

    No free text — this keeps public names (shown on shared levels) clean and
    impersonation-free. The frontend generates candidates from the same lists,
    so anything it produces passes here.
    """
    m = NAME_RE.match(name or "")
    if not m:
        return False, "Name must be Adjective + Noun + Number (e.g. SwiftAxolotl42)"
    letters, num_str = m.groups()
    num = int(num_str)
    if not (1 <= num <= 999):
        return False, "Number must be between 1 and 999"
    for i in range(1, len(letters)):
        if letters[:i] in ADJECTIVE_SET and letters[i:] in NOUN_SET:
            return True, ""
    return False, "Name must combine a known adjective and noun (try generating one)"


# --- Level names: the word bank -------------------------------------------
# A level title is not free text: it is exactly three words drawn from this
# bank, in any order ("Sleepy Otter Orchard", "Fling Apple Canyon"). The bank
# lives HERE, on the server, and the client renders its picker from
# /word-bank — so the words a player can click are by construction the words
# the validator below accepts, and a hand-crafted request can't smuggle
# anything else into a public level name.
LEVEL_WORD_BANK = {
    "Describing": [
        "Ancient", "Bottomless", "Bright", "Brittle", "Brutal", "Crooked",
        "Crystal", "Dizzy", "Endless", "Frantic", "Frosty", "Gentle", "Golden",
        "Lonely", "Lucky", "Mossy", "Narrow", "Prickly", "Quiet", "Rusty",
        "Silent", "Sleepy", "Slippery", "Stormy", "Sunken", "Sunny", "Tangled",
        "Tiny", "Vast", "Windy", "Wobbly",
    ],
    "Doing": [
        "Bounce", "Chase", "Cling", "Climb", "Dangle", "Dive", "Drift",
        "Escape", "Fall", "Fling", "Glide", "Hang", "Hover", "Launch", "Leap",
        "Plummet", "Reach", "Rise", "Scramble", "Sling", "Soar", "Spin",
        "Swing", "Tumble", "Vault", "Wobble",
    ],
    "Creatures": [
        "Axolotl", "Bat", "Beetle", "Crab", "Crow", "Firefly", "Fox", "Frog",
        "Gecko", "Hare", "Heron", "Jellyfish", "Koi", "Lynx", "Mantis",
        "Marmot", "Minnow", "Moth", "Newt", "Otter", "Owl", "Raven",
        "Salamander", "Snail", "Sparrow", "Squirrel", "Tadpole", "Toad",
        "Wren",
    ],
    "Places": [
        "Abyss", "Burrow", "Canopy", "Canyon", "Cavern", "Chimney", "Cloudtop",
        "Glacier", "Grove", "Gully", "Hollow", "Kelp", "Lagoon", "Marsh",
        "Meadow", "Orchard", "Reef", "Ridge", "Rooftop", "Skyline", "Spire",
        "Summit", "Thicket", "Treetop", "Tundra",
    ],
    "Things": [
        "Acorn", "Anchor", "Apple", "Balloon", "Beam", "Bramble", "Branch",
        "Bridge", "Cannon", "Cog", "Coin", "Feather", "Icicle", "Kite",
        "Ladder", "Lantern", "Nest", "Pebble", "Pendulum", "Portal", "Rope",
        "Saw", "Shard", "Spike", "Trapdoor", "Twig", "Vine", "Windmill",
    ],
}
LEVEL_TITLE_LEN = 3
LEVEL_WORD_SET = {w for words in LEVEL_WORD_BANK.values() for w in words}


def generate_level_title() -> str:
    return " ".join(random.sample(sorted(LEVEL_WORD_SET), LEVEL_TITLE_LEN))


def validate_level_title(title: str) -> tuple[bool, str]:
    """Exactly LEVEL_TITLE_LEN bank words, space-separated, any order.

    Repeats are allowed ("Wobbly Wobbly Bridge" is a fine joke); anything
    outside the bank is not.
    """
    words = (title or "").split()
    if len(words) != LEVEL_TITLE_LEN:
        return False, f"A level name is exactly {LEVEL_TITLE_LEN} words from the word bank"
    unknown = [w for w in words if w not in LEVEL_WORD_SET]
    if unknown:
        return False, f"Not in the word bank: {', '.join(unknown)}"
    return True, ""


def clean_level_title(title: str | None) -> str | None:
    """Normalise whitespace; an empty title means 'not named yet' (a legal
    state for a draft — see create_level)."""
    t = " ".join((title or "").split())
    return t or None


# The admin curates the whole gallery, so their titles aren't held to the word
# bank — they may name a level anything (a real display name, a joke, a theme).
# Everyone else is confined to the bank so public names stay safe by construction.
ADMIN_TITLE_MAX = 60


def check_level_title(title: str | None, admin: bool) -> None:
    """Raise 400 if `title` isn't a legal name for this author. A None title is
    'unnamed' — always fine for a draft; callers that forbid it check separately."""
    if title is None:
        return
    if admin:
        if len(title) > ADMIN_TITLE_MAX:
            raise HTTPException(status_code=400,
                                detail=f"A level name is at most {ADMIN_TITLE_MAX} characters")
        return
    ok, msg = validate_level_title(title)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)


def generate_level_id(length: int = 8) -> str:
    chars = string.ascii_lowercase + string.digits
    return "".join(secrets.choice(chars) for _ in range(length))


def now_iso() -> str:
    return datetime.utcnow().isoformat()


# --- Database -------------------------------------------------------------
@contextmanager
def get_db():
    # busy timeout + WAL: interaction logging writes constantly, so readers
    # (level browsing) must not block behind writers or error out "locked"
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
    GAME_LEVELS_DIR.mkdir(parents=True, exist_ok=True)
    with get_db() as conn:
        cur = conn.cursor()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                secret_id TEXT UNIQUE NOT NULL,
                public_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)

        # Community submissions. level_data is the same JSON the designer emits.
        # `published` starts 0 — every level a player saves lands here as a
        # draft, so we can see what's being built before anyone publishes.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS levels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                level_id TEXT UNIQUE NOT NULL,
                creator_id INTEGER NOT NULL,
                title TEXT,
                level_data TEXT NOT NULL,
                published INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT,
                FOREIGN KEY (creator_id) REFERENCES users (id)
            )
        """)
        # migrate older DBs that predate these columns
        cols = {r["name"] for r in cur.execute("PRAGMA table_info(levels)").fetchall()}
        if "published" not in cols:
            cur.execute("ALTER TABLE levels ADD COLUMN published INTEGER NOT NULL DEFAULT 0")
        if "updated_at" not in cols:
            cur.execute("ALTER TABLE levels ADD COLUMN updated_at TEXT")
        # featured: hand-picked by the admin; surfaces in the browser's Featured tab
        if "featured" not in cols:
            cur.execute("ALTER TABLE levels ADD COLUMN featured INTEGER NOT NULL DEFAULT 0")
        # votes: denormalised thumbs-up counter (level_votes is the source of
        # truth) so browsing/sorting by rating never counts the votes table
        if "votes" not in cols:
            cur.execute("ALTER TABLE levels ADD COLUMN votes INTEGER NOT NULL DEFAULT 0")

        # One thumbs-up per player per level, enforced by the primary key —
        # the vote route's INSERT OR IGNORE makes a repeat vote a no-op.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS level_votes (
                user_id INTEGER NOT NULL,
                level_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (user_id, level_id),
                FOREIGN KEY (user_id) REFERENCES users (id)
            )
        """)
        # rebuild the levels.votes read model in case it drifted (cheap: both
        # tables are small next to interactions)
        cur.execute("""
            UPDATE levels SET votes = COALESCE(
                (SELECT COUNT(*) FROM level_votes v WHERE v.level_id = levels.level_id), 0)
        """)

        # Every gameplay touch. level_id references a game slug OR a user
        # level_id; level_type disambiguates. Kept append-only on purpose.
        #   time_ms — how long the attempt ran (all outcome events carry it)
        #   star    — complete with every apple collected (denormalised from
        #             stats at insert time so aggregates never parse JSON)
        #   stats   — small free-form JSON blob per event (apples, shots,
        #             endless height, …); schema-less so new modes can report
        #             new numbers without a migration
        cur.execute("""
            CREATE TABLE IF NOT EXISTS interactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                level_id TEXT NOT NULL,
                level_type TEXT NOT NULL,
                event TEXT NOT NULL,
                time_ms INTEGER,
                star INTEGER NOT NULL DEFAULT 0,
                stats TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id)
            )
        """)
        inter_cols = {r["name"] for r in cur.execute("PRAGMA table_info(interactions)").fetchall()}
        if "time_ms" not in inter_cols:
            cur.execute("ALTER TABLE interactions ADD COLUMN time_ms INTEGER")
        if "star" not in inter_cols:
            cur.execute("ALTER TABLE interactions ADD COLUMN star INTEGER NOT NULL DEFAULT 0")
        if "stats" not in inter_cols:
            cur.execute("ALTER TABLE interactions ADD COLUMN stats TEXT")

        # Per-level outcome counters, bumped in the same transaction as each
        # interaction insert. The interactions table stays the append-only
        # source of truth; this is the read model, so browsing never has to
        # aggregate the (ever-growing) interactions table.
        had_stats = cur.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='level_stats'"
        ).fetchone()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS level_stats (
                level_id TEXT NOT NULL,
                level_type TEXT NOT NULL,
                deaths INTEGER NOT NULL DEFAULT 0,
                resets INTEGER NOT NULL DEFAULT 0,
                completes INTEGER NOT NULL DEFAULT 0,
                stars INTEGER NOT NULL DEFAULT 0,
                timed_completes INTEGER NOT NULL DEFAULT 0,
                sum_time_ms INTEGER NOT NULL DEFAULT 0,
                best_time_ms INTEGER,
                PRIMARY KEY (level_id, level_type)
            )
        """)
        stat_cols = {r["name"] for r in cur.execute("PRAGMA table_info(level_stats)").fetchall()}
        if "stars" not in stat_cols:
            cur.execute("ALTER TABLE level_stats ADD COLUMN stars INTEGER NOT NULL DEFAULT 0")
        if "timed_completes" not in stat_cols:
            cur.execute("ALTER TABLE level_stats ADD COLUMN timed_completes INTEGER NOT NULL DEFAULT 0")
        if "sum_time_ms" not in stat_cols:
            cur.execute("ALTER TABLE level_stats ADD COLUMN sum_time_ms INTEGER NOT NULL DEFAULT 0")
        if "best_time_ms" not in stat_cols:
            cur.execute("ALTER TABLE level_stats ADD COLUMN best_time_ms INTEGER")
        if not had_stats:
            # one-time backfill from the existing interaction history
            cur.execute("""
                INSERT INTO level_stats (level_id, level_type, deaths, resets, completes,
                                         stars, timed_completes, sum_time_ms, best_time_ms)
                SELECT level_id, level_type,
                       SUM(event = 'death'), SUM(event = 'reset'), SUM(event = 'complete'),
                       SUM(event = 'complete' AND star = 1),
                       SUM(event = 'complete' AND time_ms IS NOT NULL),
                       COALESCE(SUM(CASE WHEN event = 'complete' THEN time_ms END), 0),
                       MIN(CASE WHEN event = 'complete' THEN time_ms END)
                FROM interactions
                WHERE event IN ('death', 'reset', 'complete')
                GROUP BY level_id, level_type
            """)

        # Per-player progress, the read model behind the level browser's
        # played/star marks (GET /users/{secret_id}/progress). Upserted in the
        # same transaction as each interaction insert, so reading a player's
        # whole progress is O(levels they touched), never a history scan.
        had_progress = cur.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_progress'"
        ).fetchone()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_progress (
                user_id INTEGER NOT NULL,
                level_id TEXT NOT NULL,
                level_type TEXT NOT NULL,
                plays INTEGER NOT NULL DEFAULT 0,
                completes INTEGER NOT NULL DEFAULT 0,
                stars INTEGER NOT NULL DEFAULT 0,
                best_time_ms INTEGER,
                last_played_at TEXT,
                PRIMARY KEY (user_id, level_id, level_type),
                FOREIGN KEY (user_id) REFERENCES users (id)
            )
        """)
        if not had_progress:
            # one-time backfill from the existing interaction history
            cur.execute("""
                INSERT INTO user_progress (user_id, level_id, level_type, plays,
                                           completes, stars, best_time_ms, last_played_at)
                SELECT user_id, level_id, level_type,
                       SUM(event IN ('death', 'reset', 'complete')),
                       SUM(event = 'complete'),
                       SUM(event = 'complete' AND star = 1),
                       MIN(CASE WHEN event = 'complete' THEN time_ms END),
                       MAX(created_at)
                FROM interactions
                GROUP BY user_id, level_id, level_type
            """)

        # Finished-attempt input recordings, the data behind the "Watch replays"
        # feed. Each row is self-contained: `level_data` snapshots the level as
        # it was played (levels get edited and deleted; a replay must not care)
        # and `replay` is the {snapshot, events, endTick} blob the client
        # re-simulates. Append-only, like interactions.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS replays (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                level_id TEXT NOT NULL,
                level_type TEXT NOT NULL,
                title TEXT,
                level_data TEXT NOT NULL,
                replay TEXT NOT NULL,
                points INTEGER NOT NULL DEFAULT 0,
                points_total INTEGER NOT NULL DEFAULT 0,
                time_ms INTEGER,
                star INTEGER NOT NULL DEFAULT 0,
                won INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id)
            )
        """)

        cur.execute("CREATE INDEX IF NOT EXISTS idx_votes_level ON level_votes (level_id)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_creator ON levels (creator_id)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_created ON levels (created_at)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_published ON levels (published)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_level ON interactions (level_id, level_type)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_event ON interactions (event)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_created ON interactions (created_at)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_user ON interactions (user_id)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_replays_created ON replays (id DESC)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_replays_level ON replays (level_id, level_type)")
        conn.commit()


init_db()


# --- User helpers ---------------------------------------------------------
def get_or_create_user(secret_id: str) -> dict:
    if not secret_id or not secret_id.strip():
        raise HTTPException(status_code=400, detail="secret_id is required")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT * FROM users WHERE secret_id = ?", (secret_id,))
        user = cur.fetchone()
        if user:
            return dict(user)
        # the admin account gets its configured display name; everyone else rolls
        public_name = (ADMIN_NAME if is_admin(secret_id) and ADMIN_NAME
                       else generate_public_name())
        created_at = now_iso()
        cur.execute(
            "INSERT INTO users (secret_id, public_name, created_at) VALUES (?, ?, ?)",
            (secret_id, public_name, created_at),
        )
        conn.commit()
        return {"id": cur.lastrowid, "secret_id": secret_id,
                "public_name": public_name, "created_at": created_at}


def get_user_by_secret(secret_id: str) -> dict | None:
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT * FROM users WHERE secret_id = ?", (secret_id,))
        user = cur.fetchone()
        return dict(user) if user else None


# --- Admin ------------------------------------------------------------------
def is_admin(secret_id: str | None) -> bool:
    return bool(ADMIN_SECRET) and secrets.compare_digest(secret_id or "", ADMIN_SECRET)


def require_admin(secret_id: str | None):
    # same 403 as any other unauthorized action — no hint that an admin exists
    if not is_admin(secret_id):
        raise HTTPException(status_code=403, detail="Not authorized")


def sanitize_level_texts(level_data: dict, admin: bool):
    """Tutorial text (`texts` inside level_data) is an admin-only feature:
    anyone else's save silently loses it rather than failing — the level
    itself is always welcome. Admin saves get the labels clamped to sane
    bounds so a bad client can't bloat the row."""
    if not isinstance(level_data, dict):
        return
    texts = level_data.get("texts")
    if not admin or not isinstance(texts, list):
        level_data.pop("texts", None)
        return
    clean = []
    for t in texts[:MAX_TEXTS]:
        if not isinstance(t, dict):
            continue
        body = str(t.get("text", ""))[:MAX_TEXT_LEN].strip()
        if not body:
            continue
        try:
            x, y = float(t.get("x", 0)), float(t.get("y", 0))
            size = float(t.get("size") or 0.7)
        except (TypeError, ValueError):
            continue
        clean.append({"x": x, "y": y, "text": body,
                      "size": min(max(size, 0.2), 3.0)})
    if clean:
        level_data["texts"] = clean
    else:
        level_data.pop("texts", None)


# --- Game-level (file) helpers -------------------------------------------
# The API only reads these; a separate offline tool writes the JSON files.
# Layout: game_levels/<campaign>/<slug>.json — one subdirectory per campaign,
# each with an optional _campaign.json meta ({"title", "order"}) that names it
# and fixes its position (Tutorial first, then the rest). Loose *.json files
# directly in game_levels/ still work and form an untitled campaign, so a flat
# pre-campaign checkout serves unchanged. Level slugs (filenames) are globally
# unique across campaigns — they key player progress, so moving a file between
# campaign dirs preserves progress but renaming it resets it.

# Every client fetches the full campaign at startup, so don't re-read and
# re-parse every file per request — cache the parsed docs, keyed on a cheap
# stat() snapshot of the directory so the offline tool's edits show up.
_game_levels_cache = {"snap": None, "docs": [], "campaigns": []}


def _scan_game_levels():
    paths = sorted(GAME_LEVELS_DIR.glob("*.json")) + sorted(GAME_LEVELS_DIR.glob("*/*.json"))
    snap = tuple((str(p.relative_to(GAME_LEVELS_DIR)), p.stat().st_mtime_ns, p.stat().st_size)
                 for p in paths)
    if snap == _game_levels_cache["snap"]:
        return
    metas, docs = {}, []
    for path in paths:
        try:
            doc = json.loads(path.read_text())
        except (json.JSONDecodeError, OSError):
            continue
        campaign = path.parent.name if path.parent != GAME_LEVELS_DIR else ""
        if path.name == "_campaign.json":
            metas[campaign] = doc
            continue
        docs.append({
            "slug": path.stem,
            "campaign": campaign,
            "title": doc.get("title"),
            "order": doc.get("order", 0),
            "updated_at": doc.get("updated_at"),
            "level_data": doc.get("level_data"),
        })
    def ckey(slug):
        m = metas.get(slug, {})
        return (m.get("order", 0), slug)
    docs.sort(key=lambda d: (*ckey(d["campaign"]), d["order"], d["slug"]))
    seen = sorted({d["campaign"] for d in docs}, key=ckey)
    campaigns = [{
        "slug": c,
        "title": metas.get(c, {}).get("title") or c.replace("-", " ").title(),
        "order": metas.get(c, {}).get("order", 0),
        "count": sum(1 for d in docs if d["campaign"] == c),
    } for c in seen]
    for d in docs:
        d["campaign_title"] = next(c["title"] for c in campaigns if c["slug"] == d["campaign"])
    _game_levels_cache.update(snap=snap, docs=docs, campaigns=campaigns)


def _game_level_docs() -> list[dict]:
    _scan_game_levels()
    return _game_levels_cache["docs"]


def _game_campaigns() -> list[dict]:
    _scan_game_levels()
    return _game_levels_cache["campaigns"]


def _read_game_level(slug: str) -> dict:
    if not SLUG_RE.match(slug or "") or len(slug) > 64:
        raise HTTPException(status_code=400, detail="Invalid slug (use lowercase letters, digits, hyphens)")
    for d in _game_level_docs():
        if d["slug"] == slug:
            return dict(d)
    raise HTTPException(status_code=404, detail="Game level not found")


# --- Interaction aggregation ---------------------------------------------
def level_stats(level_id: str, level_type: str) -> dict:
    """Counts per outcome for one level, plus a win rate.

    Every attempt ends in exactly one recorded outcome: a death, a reset, or a
    win (complete). `plays` is the total of those; `failures` is deaths+resets;
    `win_rate` is wins / plays. (We no longer track attempt *starts*.)
    """
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "SELECT deaths, resets, completes, stars, timed_completes, "
            "       sum_time_ms, best_time_ms FROM level_stats "
            "WHERE level_id = ? AND level_type = ?",
            (level_id, level_type),
        )
        row = cur.fetchone()
    deaths = row["deaths"] if row else 0
    resets = row["resets"] if row else 0
    completes = row["completes"] if row else 0
    stars = row["stars"] if row else 0
    timed = row["timed_completes"] if row else 0
    failures = deaths + resets
    plays = failures + completes
    return {
        "level_id": level_id,
        "level_type": level_type,
        "deaths": deaths,
        "resets": resets,
        "completes": completes,
        "stars": stars,                    # wins with every apple collected
        "failures": failures,
        "plays": plays,
        # how often an attempt ends in a win — handy for ranking
        "win_rate": round(completes / plays, 3) if plays else None,
        # completion-time aggregates (only completes that reported a time)
        "avg_time_ms": round(row["sum_time_ms"] / timed) if row and timed else None,
        "best_time_ms": row["best_time_ms"] if row else None,
    }


# --- Pydantic models ------------------------------------------------------
class UserCreate(BaseModel):
    secret_id: str


class UserUpdateName(BaseModel):
    secret_id: str
    public_name: str


class LevelCreate(BaseModel):
    secret_id: str
    title: str | None = None
    level_data: dict


class LevelUpdate(BaseModel):
    secret_id: str
    title: str | None = None
    level_data: dict


class LevelDelete(BaseModel):
    secret_id: str


class LevelPublish(BaseModel):
    secret_id: str
    title: str | None = None      # optional: name-and-publish in one step


class LevelFeature(BaseModel):
    secret_id: str                # must be the admin
    featured: bool = True


class LevelUnpublish(BaseModel):
    secret_id: str                # must be the admin


class LevelVote(BaseModel):
    secret_id: str
    vote: bool = True             # false takes a thumbs-up back


class ReplayCreate(BaseModel):
    secret_id: str
    level_id: str
    level_type: str
    title: str | None = None      # display name of the level, snapshotted
    level_data: dict              # the level exactly as it was played
    replay: dict                  # {snapshot, events, endTick} from the client recorder
    points: int = 0
    points_total: int = 0
    time_ms: int | None = None
    star: bool = False
    won: bool = False


class InteractionCreate(BaseModel):
    secret_id: str
    level_id: str
    level_type: str
    event: str
    time_ms: int | None = None    # attempt duration; outcome events carry it
    stats: dict | None = None     # small free-form per-event blob (apples, height, …)


# --- Routes: root ---------------------------------------------------------
@app.get("/")
def read_root():
    return {"message": "Slang API running"}


@app.get("/word-bank")
def get_word_bank():
    """The words a level name may be built from, grouped for the picker.

    The client builds its name picker straight from this, so there is exactly
    one copy of the list and it is the one the validator checks against.
    """
    return {"categories": LEVEL_WORD_BANK, "words": LEVEL_TITLE_LEN}


# --- Routes: users --------------------------------------------------------
@app.post("/users")
def create_or_get_user(user: UserCreate):
    u = get_or_create_user(user.secret_id)
    # is_admin just tells the client which buttons to show — every privileged
    # route re-checks the secret server-side
    return {"public_name": u["public_name"], "created_at": u["created_at"],
            "is_admin": is_admin(user.secret_id)}


@app.put("/users/name")
def update_public_name(data: UserUpdateName):
    user = get_user_by_secret(data.secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    name = (data.public_name or "").strip()
    ok, msg = validate_public_name(name)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT id FROM users WHERE public_name = ? AND id != ?", (name, user["id"]))
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="This name is already taken")
        cur.execute("UPDATE users SET public_name = ? WHERE id = ?", (name, user["id"]))
        conn.commit()
    return {"status": "success", "public_name": name}


@app.get("/users/{secret_id}/levels")
def get_user_levels(secret_id: str):
    user = get_user_by_secret(secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "SELECT l.level_id, l.title, l.published, l.created_at, l.updated_at, "
            "       COALESCE(s.deaths, 0)    AS deaths, "
            "       COALESCE(s.resets, 0)    AS resets, "
            "       COALESCE(s.completes, 0) AS completes, "
            "       COALESCE(s.stars, 0)     AS stars "
            "FROM levels l "
            "LEFT JOIN level_stats s ON s.level_id = l.level_id AND s.level_type = 'user' "
            "WHERE l.creator_id = ? ORDER BY l.created_at DESC",
            (user["id"],),
        )
        rows = cur.fetchall()
    levels = []
    for row in rows:
        failures = row["deaths"] + row["resets"]
        plays = failures + row["completes"]
        levels.append({
            "level_id": row["level_id"],
            "title": row["title"],
            "published": bool(row["published"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "stats": {
                "level_id": row["level_id"],
                "level_type": "user",
                "deaths": row["deaths"],
                "resets": row["resets"],
                "completes": row["completes"],
                "stars": row["stars"],
                "failures": failures,
                "plays": plays,
                "win_rate": round(row["completes"] / plays, 3) if plays else None,
            },
        })
    return {"levels": levels, "count": len(levels)}


# --- Routes: game levels (read-only; files placed by a separate tool) -----
@app.get("/game-levels")
def list_game_levels(full: bool = Query(False)):
    """Public campaign listing: campaigns in their _campaign.json order, levels
    within each by `order` then slug. `levels` stays one flat list (each entry
    tagged with its campaign) so clients that predate campaigns keep working;
    `campaigns` carries the per-campaign titles/counts for grouped UIs.

    Pass ?full=true to include each level's `level_data` (what the game needs
    to actually build the level); the default lightweight listing omits it.
    """
    docs = _game_level_docs()
    out = [d if full else {k: v for k, v in d.items() if k != "level_data"}
           for d in docs]
    return {"levels": out, "count": len(out), "campaigns": _game_campaigns()}


@app.get("/game-levels/{slug}")
def get_game_level(slug: str):
    doc = _read_game_level(slug)
    doc["slug"] = slug
    return doc


# --- Routes: user levels --------------------------------------------------
@app.post("/levels")
def create_level(data: LevelCreate):
    """Save a level as a DRAFT (published=0). Every save goes through here so
    we capture what players build; publishing is a separate, win-gated step.

    A draft may be unnamed (the player hasn't picked words yet), but any title
    it does carry must be a real word-bank name — publishing later demands one.
    """
    user = get_or_create_user(data.secret_id)
    title = clean_level_title(data.title)
    check_level_title(title, is_admin(data.secret_id))
    sanitize_level_texts(data.level_data, is_admin(data.secret_id))
    ts = now_iso()
    with get_db() as conn:
        cur = conn.cursor()
        level_id = generate_level_id()
        while cur.execute("SELECT 1 FROM levels WHERE level_id = ?", (level_id,)).fetchone():
            level_id = generate_level_id()
        cur.execute(
            "INSERT INTO levels (level_id, creator_id, title, level_data, published, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, 0, ?, ?)",
            (level_id, user["id"], title, json.dumps(data.level_data), ts, ts),
        )
        conn.commit()
    return {"status": "success", "level_id": level_id, "published": False, "created_at": ts}


@app.put("/levels/{level_id}")
def update_level(level_id: str, data: LevelUpdate):
    """Overwrite a draft/level's data (re-saving from the designer). Creator
    only; leaves the published flag untouched."""
    user = get_user_by_secret(data.secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT id, creator_id, title FROM levels WHERE level_id = ?", (level_id,))
        level = cur.fetchone()
        if not level:
            raise HTTPException(status_code=404, detail="Level not found")
        if level["creator_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Not authorized to edit this level")
        # only a title the client actually sends is checked — a data-only save of
        # an old, pre-word-bank level must not be rejected for its legacy name
        # (publishing it is what forces a real one; see publish_level)
        if data.title is None:
            title = level["title"]
        else:
            title = clean_level_title(data.title)
            check_level_title(title, is_admin(data.secret_id))
        sanitize_level_texts(data.level_data, is_admin(data.secret_id))
        cur.execute(
            "UPDATE levels SET title = ?, level_data = ?, updated_at = ? WHERE level_id = ?",
            (title, json.dumps(data.level_data), now_iso(), level_id),
        )
        conn.commit()
    return {"status": "success", "level_id": level_id}


@app.post("/levels/{level_id}/publish")
def publish_level(level_id: str, data: LevelPublish):
    """Mark a level published so it appears in public browsing. Creator only.
    (The 'must win first' rule is enforced client-side.)

    Going public is where the name stops being the creator's business, so this
    is the hard gate: no word-bank title, no publish. `title` may be sent here
    to name-and-publish in one step.
    """
    user = get_user_by_secret(data.secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT creator_id, title FROM levels WHERE level_id = ?", (level_id,))
        level = cur.fetchone()
        if not level:
            raise HTTPException(status_code=404, detail="Level not found")
        if level["creator_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Not authorized to publish this level")
        title = clean_level_title(data.title) if data.title is not None else level["title"]
        if is_admin(data.secret_id):
            # admin names are free text, but a public level still needs *some* name
            if not title:
                raise HTTPException(status_code=400, detail="A published level needs a name")
            check_level_title(title, admin=True)
        else:
            ok, msg = validate_level_title(title or "")
            if not ok:
                raise HTTPException(status_code=400, detail=msg)
        cur.execute("UPDATE levels SET published = 1, title = ?, updated_at = ? WHERE level_id = ?",
                    (title, now_iso(), level_id))
        conn.commit()
    return {"status": "success", "level_id": level_id, "published": True, "title": title}


@app.post("/levels/{level_id}/feature")
def feature_level(level_id: str, data: LevelFeature):
    """Mark / unmark a level as featured. Admin only — this is the curation
    lever behind the browser's Featured tab. (A featured level still only
    shows publicly once published; featuring a draft just pre-stages it.)"""
    require_admin(data.secret_id)
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM levels WHERE level_id = ?", (level_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Level not found")
        cur.execute("UPDATE levels SET featured = ?, updated_at = ? WHERE level_id = ?",
                    (int(bool(data.featured)), now_iso(), level_id))
        conn.commit()
    return {"status": "success", "level_id": level_id, "featured": bool(data.featured)}


@app.post("/levels/{level_id}/unpublish")
def unpublish_level(level_id: str, data: LevelUnpublish):
    """Take a published level down (back to draft). Admin only — the
    moderation lever: a level's NAME is word-bank-safe by construction, but
    its geometry is user content and needs a takedown path. Unfeatures it in
    the same stroke so a takedown can't leave the level pre-staged in
    Featured. The creator keeps the draft — this hides, it doesn't destroy."""
    require_admin(data.secret_id)
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM levels WHERE level_id = ?", (level_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Level not found")
        cur.execute("UPDATE levels SET published = 0, featured = 0, updated_at = ? "
                    "WHERE level_id = ?", (now_iso(), level_id))
        conn.commit()
    return {"status": "success", "level_id": level_id, "published": False}


@app.post("/levels/{level_id}/vote")
def vote_level(level_id: str, data: LevelVote):
    """Thumbs-up a community level (vote=false takes it back). Idempotent:
    the (user, level) primary key on level_votes means voting twice is a
    no-op, and the denormalised levels.votes counter only moves when a vote
    row actually appears or disappears — all in one transaction, so the
    counter can't drift under concurrent taps."""
    user = get_or_create_user(data.secret_id)
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT published FROM levels WHERE level_id = ?", (level_id,))
        level = cur.fetchone()
        if not level:
            raise HTTPException(status_code=404, detail="Level not found")
        if not level["published"]:
            raise HTTPException(status_code=400, detail="Only published levels can be upvoted")
        if data.vote:
            cur.execute(
                "INSERT OR IGNORE INTO level_votes (user_id, level_id, created_at) "
                "VALUES (?, ?, ?)",
                (user["id"], level_id, now_iso()),
            )
        else:
            cur.execute("DELETE FROM level_votes WHERE user_id = ? AND level_id = ?",
                        (user["id"], level_id))
        changed = cur.execute("SELECT changes()").fetchone()[0]
        if changed:
            cur.execute("UPDATE levels SET votes = votes + ? WHERE level_id = ?",
                        (1 if data.vote else -1, level_id))
        votes = cur.execute("SELECT votes FROM levels WHERE level_id = ?",
                            (level_id,)).fetchone()[0]
        conn.commit()
    return {"status": "success", "level_id": level_id,
            "voted": bool(data.vote), "votes": votes}


@app.get("/users/{secret_id}/votes")
def get_user_votes(secret_id: str):
    """The level_ids this player has upvoted — lets a signed-in client render
    already-voted state across devices. O(levels voted) via the primary key."""
    user = get_user_by_secret(secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT level_id FROM level_votes WHERE user_id = ?", (user["id"],))
        ids = [r["level_id"] for r in cur.fetchall()]
    return {"level_ids": ids, "count": len(ids)}


@app.get("/levels")
def list_levels(
    sort: str = Query("new", pattern="^(new|played|completed|hardest|top)$"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    featured: bool = Query(False),
):
    """Community levels with interaction aggregates.

    Every attempt ends in one recorded outcome (death / reset / win); `plays` is
    their total, `failures` is deaths+resets, `win_rate` is wins / plays.

    sort: new (default) · played (most plays) · completed (most wins) ·
          hardest (lowest win rate) · top (most upvotes).
    featured=true narrows to admin-picked levels (still published-only).
    """
    # sorting + pagination happen in SQL over the level_stats counters, so a
    # page costs O(page), not O(all levels + all interactions ever logged)
    order = {
        "new": "q.created_at DESC",
        "played": "q.plays DESC, q.created_at DESC",
        "completed": "q.completes DESC, q.created_at DESC",
        # lowest win rate first, but only among levels with enough plays to
        # mean something; unplayed levels sink to the bottom
        "hardest": "(q.plays >= 3) DESC, COALESCE(win_rate, 1) ASC, q.failures DESC",
        "top": "q.votes DESC, q.plays DESC, q.created_at DESC",
    }[sort]
    with get_db() as conn:
        cur = conn.cursor()
        # public browsing only shows PUBLISHED levels; drafts stay private to
        # their creator (see /users/{secret_id}/levels)
        feat_clause = "AND l.featured = 1" if featured else ""
        cur.execute(f"""
            SELECT q.*,
                   CASE WHEN q.plays > 0
                        THEN ROUND(CAST(q.completes AS REAL) / q.plays, 3)
                   END AS win_rate
            FROM (
                SELECT l.level_id, l.title, l.created_at, l.featured, l.votes,
                       u.public_name AS creator_name,
                       COALESCE(s.deaths, 0)    AS deaths,
                       COALESCE(s.resets, 0)    AS resets,
                       COALESCE(s.completes, 0) AS completes,
                       COALESCE(s.stars, 0)     AS stars,
                       COALESCE(s.deaths, 0) + COALESCE(s.resets, 0) AS failures,
                       COALESCE(s.deaths, 0) + COALESCE(s.resets, 0)
                         + COALESCE(s.completes, 0) AS plays
                FROM levels l
                JOIN users u ON l.creator_id = u.id
                LEFT JOIN level_stats s
                       ON s.level_id = l.level_id AND s.level_type = 'user'
                WHERE l.published = 1 {feat_clause}
            ) q
            ORDER BY {order}
            LIMIT ? OFFSET ?
        """, (limit, offset))
        rows = [dict(r) for r in cur.fetchall()]
        for r in rows:
            r["featured"] = bool(r["featured"])
        total = cur.execute(
            f"SELECT COUNT(*) FROM levels l WHERE l.published = 1 {feat_clause}"
        ).fetchone()[0]

    return {"levels": rows, "sort": sort,
            "limit": limit, "offset": offset, "total": total}


@app.get("/levels/{level_id}")
def get_level(level_id: str):
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("""
            SELECT l.level_id, l.title, l.level_data, l.published, l.featured,
                   l.votes, l.created_at, u.public_name AS creator_name
            FROM levels l JOIN users u ON l.creator_id = u.id
            WHERE l.level_id = ?
        """, (level_id,))
        level = cur.fetchone()
    if not level:
        raise HTTPException(status_code=404, detail="Level not found")
    return {
        "level_id": level["level_id"],
        "title": level["title"],
        "level_data": json.loads(level["level_data"]),
        "creator_name": level["creator_name"],
        "published": bool(level["published"]),
        "featured": bool(level["featured"]),
        "votes": level["votes"],
        "created_at": level["created_at"],
        "stats": level_stats(level_id, "user"),
    }


@app.delete("/levels/{level_id}")
def delete_level(level_id: str, data: LevelDelete):
    """Delete a community level. Creator only."""
    user = get_user_by_secret(data.secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("SELECT creator_id FROM levels WHERE level_id = ?", (level_id,))
        level = cur.fetchone()
        if not level:
            raise HTTPException(status_code=404, detail="Level not found")
        if level["creator_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Not authorized to delete this level")
        cur.execute("DELETE FROM levels WHERE level_id = ?", (level_id,))
        # votes are a live tally, not history — clear them so a future level
        # that happens to reuse this level_id can't inherit stale thumbs-ups
        cur.execute("DELETE FROM level_votes WHERE level_id = ?", (level_id,))
        conn.commit()
    return {"status": "success", "level_id": level_id}


# --- Routes: replays --------------------------------------------------------
@app.post("/replays")
def create_replay(data: ReplayCreate):
    """Store one finished attempt's recording for the Watch Replays feed.

    The client fires-and-forgets these after every win/death in levels mode,
    so ingestion being off (STORE_REPLAYS=0) or a too-big blob answers softly
    (stored:false) rather than erroring — only malformed requests 400.
    """
    if data.level_type not in LEVEL_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown level_type: {data.level_type}")
    if not data.level_id or not data.level_id.strip():
        raise HTTPException(status_code=400, detail="level_id is required")
    if not isinstance(data.replay.get("events"), list) \
       or not isinstance(data.replay.get("endTick"), int) \
       or not isinstance(data.replay.get("snapshot"), dict):
        raise HTTPException(status_code=400,
                            detail="replay must carry events (list), endTick (int), snapshot (dict)")
    if not STORE_REPLAYS:
        return {"status": "disabled", "stored": False}

    replay_json = json.dumps(data.replay, separators=(",", ":"))
    level_json = json.dumps(data.level_data, separators=(",", ":"))
    if len(replay_json) > MAX_REPLAY_JSON or len(level_json) > MAX_REPLAY_LEVEL_JSON:
        return {"status": "too_large", "stored": False}

    user = get_or_create_user(data.secret_id)
    title = " ".join((data.title or "").split())[:MAX_REPLAY_TITLE] or None
    time_ms = data.time_ms
    if time_ms is not None and not (0 <= time_ms <= MAX_TIME_MS):
        time_ms = None
    points = max(0, int(data.points))
    points_total = max(0, int(data.points_total))
    created_at = now_iso()
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO replays (user_id, level_id, level_type, title, level_data, "
            "                     replay, points, points_total, time_ms, star, won, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (user["id"], data.level_id, data.level_type, title, level_json, replay_json,
             points, points_total, time_ms, int(bool(data.star)), int(bool(data.won)),
             created_at),
        )
        conn.commit()
        replay_id = cur.lastrowid
    return {"status": "success", "stored": True, "replay_id": replay_id,
            "created_at": created_at}


# Hero-run ordering shared by /replays?sort=best and /feed: victories first,
# starred runs next, then fastest (missing times last), newest as tiebreak.
BEST_ORDER = "r.won DESC, r.star DESC, (r.time_ms IS NULL), r.time_ms ASC, r.id DESC"


@app.get("/replays")
def list_replays(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    won: bool | None = Query(None),
    level_id: str | None = Query(None),
    level_type: str | None = Query(None),
    sort: str = Query("new"),
):
    """Replay metadata listing (the blobs ride on GET /replays/{id}).

    won=true/false narrows to victories/defeats; level_id (+level_type)
    scopes to one level's runs; sort=new (default) is newest first,
    sort=best is the hero-run ordering."""
    if sort not in ("new", "best"):
        raise HTTPException(status_code=400, detail=f"Unknown sort: {sort}")
    if level_type is not None and level_type not in LEVEL_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown level_type: {level_type}")
    where, params = [], []
    if won is not None:
        where.append("r.won = ?")
        params.append(int(won))
    if level_id is not None:
        where.append("r.level_id = ?")
        params.append(level_id)
    if level_type is not None:
        where.append("r.level_type = ?")
        params.append(level_type)
    won_clause = f"WHERE {' AND '.join(where)}" if where else ""
    order = BEST_ORDER if sort == "best" else "r.id DESC"
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(f"""
            SELECT r.id, r.level_id, r.level_type, r.title, r.points, r.points_total,
                   r.time_ms, r.star, r.won, r.created_at,
                   u.public_name AS player_name
            FROM replays r JOIN users u ON u.id = r.user_id
            {won_clause}
            ORDER BY {order} LIMIT ? OFFSET ?
        """, (*params, limit, offset))
        rows = [dict(r) for r in cur.fetchall()]
        total = cur.execute(
            f"SELECT COUNT(*) FROM replays r {won_clause}", params).fetchone()[0]
    for r in rows:
        r["star"], r["won"] = bool(r["star"]), bool(r["won"])
    return {"replays": rows, "limit": limit, "offset": offset, "total": total}


@app.get("/feed")
def replay_feed(
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
):
    """The Watch feed: one card per level that has at least one replay.

    Each card carries the level's identity, its replay count, and the
    metadata of its hero run (BEST_ORDER pick) — the run that autoplays
    when the viewer lands on the card. Featured levels lead; after that,
    levels sort by most recent replay activity. Cards are self-contained:
    user levels that were since deleted still appear (replays snapshot the
    level), they just lose the live title/creator/featured joins.
    """
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(f"""
            WITH ranked AS (
                SELECT r.id, r.level_id, r.level_type, r.title, r.points,
                       r.points_total, r.time_ms, r.star, r.won, r.created_at,
                       u.public_name AS player_name,
                       ROW_NUMBER() OVER (
                           PARTITION BY r.level_id, r.level_type
                           ORDER BY {BEST_ORDER}) AS rn,
                       COUNT(*) OVER (
                           PARTITION BY r.level_id, r.level_type) AS replay_count,
                       MAX(r.id) OVER (
                           PARTITION BY r.level_id, r.level_type) AS last_replay_id
                FROM replays r JOIN users u ON u.id = r.user_id
            )
            SELECT ranked.*,
                   COALESCE(l.title, ranked.title) AS level_title,
                   COALESCE(l.featured, 0) AS featured,
                   cu.public_name AS creator_name
            FROM ranked
            LEFT JOIN levels l
                ON ranked.level_type = 'user' AND l.level_id = ranked.level_id
            LEFT JOIN users cu ON cu.id = l.creator_id
            WHERE ranked.rn = 1
            ORDER BY featured DESC, last_replay_id DESC
            LIMIT ? OFFSET ?
        """, (limit, offset))
        rows = [dict(r) for r in cur.fetchall()]
        total = cur.execute(
            "SELECT COUNT(*) FROM (SELECT DISTINCT level_id, level_type FROM replays)"
        ).fetchone()[0]
    cards = []
    for r in rows:
        cards.append({
            "level_id": r["level_id"],
            "level_type": r["level_type"],
            "title": r["level_title"],
            "creator_name": r["creator_name"],
            "featured": bool(r["featured"]),
            "replay_count": r["replay_count"],
            "hero": {
                "id": r["id"], "level_id": r["level_id"],
                "level_type": r["level_type"], "title": r["title"],
                "points": r["points"], "points_total": r["points_total"],
                "time_ms": r["time_ms"], "star": bool(r["star"]),
                "won": bool(r["won"]), "created_at": r["created_at"],
                "player_name": r["player_name"],
            },
        })
    return {"cards": cards, "limit": limit, "offset": offset, "total": total}


@app.get("/replays/{replay_id}")
def get_replay(replay_id: int):
    """One full replay record — everything the client needs to rebuild the
    level and re-simulate the run."""
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("""
            SELECT r.*, u.public_name AS player_name
            FROM replays r JOIN users u ON u.id = r.user_id
            WHERE r.id = ?
        """, (replay_id,))
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Replay not found")
    return {
        "id": row["id"],
        "level_id": row["level_id"],
        "level_type": row["level_type"],
        "title": row["title"],
        "player_name": row["player_name"],
        "level_data": json.loads(row["level_data"]),
        "replay": json.loads(row["replay"]),
        "points": row["points"],
        "points_total": row["points_total"],
        "time_ms": row["time_ms"],
        "star": bool(row["star"]),
        "won": bool(row["won"]),
        "created_at": row["created_at"],
    }


# --- Routes: interactions -------------------------------------------------
@app.post("/interactions")
def log_interaction(data: InteractionCreate):
    """Record one gameplay event (load / death / reset / complete).

    Optional telemetry rides along: `time_ms` (attempt duration) and `stats`
    (a small free-form blob — apples collected, shots, endless height, …).
    Out-of-range telemetry is dropped rather than rejected: the client fires
    and forgets, so a bad field must never lose the event itself.
    """
    if data.event not in INTERACTION_EVENTS:
        raise HTTPException(status_code=400, detail=f"Unknown event: {data.event}")
    if data.level_type not in LEVEL_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown level_type: {data.level_type}")
    if not data.level_id or not data.level_id.strip():
        raise HTTPException(status_code=400, detail="level_id is required")
    user = get_or_create_user(data.secret_id)
    created_at = now_iso()

    time_ms = data.time_ms
    if time_ms is not None and not (0 <= time_ms <= MAX_TIME_MS):
        time_ms = None
    stats_json = None
    if data.stats:
        blob = json.dumps(data.stats, separators=(",", ":"))
        if len(blob) <= MAX_STATS_JSON:
            stats_json = blob

    # a "star" completion collected every apple — denormalised here so the
    # counters (and the browser's ★ marks) never have to parse stats JSON
    star = 0
    if data.event == "complete" and data.stats:
        apples, total = data.stats.get("apples"), data.stats.get("apples_total")
        if isinstance(apples, int) and isinstance(total, int) and total > 0 and apples >= total:
            star = 1

    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO interactions (user_id, level_id, level_type, event, "
            "                          time_ms, star, stats, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (user["id"], data.level_id, data.level_type, data.event,
             time_ms, star, stats_json, created_at),
        )
        # keep the read-model counters in the same transaction;
        # 'load' events are logged but don't count toward outcomes
        if data.event in ("death", "reset", "complete"):
            complete_time = time_ms if data.event == "complete" else None
            cur.execute(
                "INSERT INTO level_stats (level_id, level_type, deaths, resets, completes, "
                "                         stars, timed_completes, sum_time_ms, best_time_ms) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (level_id, level_type) DO UPDATE SET "
                "  deaths = deaths + excluded.deaths, "
                "  resets = resets + excluded.resets, "
                "  completes = completes + excluded.completes, "
                "  stars = stars + excluded.stars, "
                "  timed_completes = timed_completes + excluded.timed_completes, "
                "  sum_time_ms = sum_time_ms + excluded.sum_time_ms, "
                "  best_time_ms = CASE "
                "    WHEN excluded.best_time_ms IS NULL THEN best_time_ms "
                "    WHEN best_time_ms IS NULL THEN excluded.best_time_ms "
                "    ELSE MIN(best_time_ms, excluded.best_time_ms) END",
                (data.level_id, data.level_type,
                 int(data.event == "death"), int(data.event == "reset"),
                 int(data.event == "complete"), star,
                 int(complete_time is not None), complete_time or 0, complete_time),
            )
            cur.execute(
                "INSERT INTO user_progress (user_id, level_id, level_type, plays, "
                "                           completes, stars, best_time_ms, last_played_at) "
                "VALUES (?, ?, ?, 1, ?, ?, ?, ?) "
                "ON CONFLICT (user_id, level_id, level_type) DO UPDATE SET "
                "  plays = plays + 1, "
                "  completes = completes + excluded.completes, "
                "  stars = stars + excluded.stars, "
                "  best_time_ms = CASE "
                "    WHEN excluded.best_time_ms IS NULL THEN best_time_ms "
                "    WHEN best_time_ms IS NULL THEN excluded.best_time_ms "
                "    ELSE MIN(best_time_ms, excluded.best_time_ms) END, "
                "  last_played_at = excluded.last_played_at",
                (user["id"], data.level_id, data.level_type,
                 int(data.event == "complete"), star, complete_time, created_at),
            )
        conn.commit()
    return {"status": "success", "event": data.event, "level_id": data.level_id,
            "level_type": data.level_type, "star": bool(star), "created_at": created_at}


@app.get("/levels/{level_id}/stats")
def get_level_stats(level_id: str, level_type: str = Query("user", pattern="^(game|user)$")):
    return level_stats(level_id, level_type)


@app.get("/users/{secret_id}/progress")
def get_user_progress(secret_id: str):
    """One row per level this player has finished an attempt on — the data
    behind the level browser's played/★ marks. Reads the user_progress
    read model, so the cost is O(levels touched), not O(history)."""
    user = get_user_by_secret(secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "SELECT level_id, level_type, plays, completes, stars, "
            "       best_time_ms, last_played_at "
            "FROM user_progress WHERE user_id = ?",
            (user["id"],),
        )
        rows = [dict(r) for r in cur.fetchall()]
    for r in rows:
        r["completed"] = r["completes"] > 0
        r["star"] = r["stars"] > 0
    return {"public_name": user["public_name"], "progress": rows, "count": len(rows)}


@app.get("/stats/{secret_id}")
def get_user_stats(
    secret_id: str,
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
):
    """A single player's interaction history (most recent first), paginated —
    the raw history grows forever, so it must never be returned whole."""
    user = get_user_by_secret(secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "SELECT level_id, level_type, event, time_ms, star, stats, created_at "
            "FROM interactions WHERE user_id = ? "
            "ORDER BY id DESC LIMIT ? OFFSET ?",
            (user["id"], limit, offset),
        )
        events = []
        for r in cur.fetchall():
            e = dict(r)
            e["star"] = bool(e["star"])
            e["stats"] = json.loads(e["stats"]) if e["stats"] else None
            events.append(e)
        total = cur.execute(
            "SELECT COUNT(*) FROM interactions WHERE user_id = ?", (user["id"],)
        ).fetchone()[0]
    return {"public_name": user["public_name"], "events": events,
            "limit": limit, "offset": offset, "total_events": total}


# --- Routes: admin ----------------------------------------------------------
@app.get("/admin/{secret_id}/stats")
def get_admin_stats(secret_id: str):
    """The moderation dashboard: who's playing, what's being built, what's
    getting played. Admin only. Everything reads counters or indexed columns,
    so it stays cheap as the interactions table grows."""
    require_admin(secret_id)
    week_ago = (datetime.utcnow() - timedelta(days=7)).isoformat()
    with get_db() as conn:
        cur = conn.cursor()
        one = lambda sql, *a: cur.execute(sql, a).fetchone()[0]
        users = {
            "total": one("SELECT COUNT(*) FROM users"),
            "new_7d": one("SELECT COUNT(*) FROM users WHERE created_at >= ?", week_ago),
            "active_7d": one("SELECT COUNT(DISTINCT user_id) FROM interactions "
                             "WHERE created_at >= ?", week_ago),
        }
        levels = {
            "total": one("SELECT COUNT(*) FROM levels"),
            "published": one("SELECT COUNT(*) FROM levels WHERE published = 1"),
            "featured": one("SELECT COUNT(*) FROM levels WHERE featured = 1"),
            "new_7d": one("SELECT COUNT(*) FROM levels WHERE created_at >= ?", week_ago),
        }
        replays = {
            "total": one("SELECT COUNT(*) FROM replays"),
            "new_7d": one("SELECT COUNT(*) FROM replays WHERE created_at >= ?", week_ago),
            "storing": STORE_REPLAYS,
        }
        by_event = {r["event"]: r["n"] for r in cur.execute(
            "SELECT event, COUNT(*) AS n FROM interactions GROUP BY event")}
        interactions = {
            "total": sum(by_event.values()),
            "by_event": by_event,
            "last_7d": one("SELECT COUNT(*) FROM interactions WHERE created_at >= ?", week_ago),
        }
        top_levels = [dict(r) for r in cur.execute("""
            SELECT l.level_id, l.title, l.published, l.featured,
                   u.public_name AS creator_name,
                   s.deaths + s.resets + s.completes AS plays, s.completes
            FROM level_stats s
            JOIN levels l ON l.level_id = s.level_id AND s.level_type = 'user'
            JOIN users u ON u.id = l.creator_id
            ORDER BY plays DESC LIMIT 10
        """)]
        top_players = [dict(r) for r in cur.execute("""
            SELECT u.public_name, u.created_at,
                   SUM(p.plays) AS plays, SUM(p.completes) AS completes,
                   MAX(p.last_played_at) AS last_played_at
            FROM user_progress p JOIN users u ON u.id = p.user_id
            GROUP BY p.user_id ORDER BY plays DESC LIMIT 10
        """)]
    for r in top_levels:
        r["published"], r["featured"] = bool(r["published"]), bool(r["featured"])
    return {"users": users, "levels": levels, "interactions": interactions,
            "replays": replays, "top_levels": top_levels, "top_players": top_players,
            "generated_at": now_iso()}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
