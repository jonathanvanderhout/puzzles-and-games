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

Every account is equal — the secret_id a client holds simply IS its account.
There is no privileged user.

Deliberately dependency-light (stdlib sqlite3, like the marble-run api it's
modelled on) so it stays trivial to run and commit alongside the game.
"""
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from datetime import datetime
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import os
import json
import re
import secrets
import string
import random

from dotenv import load_dotenv

load_dotenv()

# --- Config ---------------------------------------------------------------
DB_NAME = os.getenv("DATABASE_NAME", "slang.db")
GAME_LEVELS_DIR = Path(os.getenv("GAME_LEVELS_DIR", "game_levels"))

# a slug is a filename — keep it filesystem-safe and traversal-proof
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

INTERACTION_EVENTS = {"load", "death", "reset", "complete"}
LEVEL_TYPES = {"game", "user"}

app = FastAPI(title="Slang API")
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


def generate_level_id(length: int = 8) -> str:
    chars = string.ascii_lowercase + string.digits
    return "".join(secrets.choice(chars) for _ in range(length))


def now_iso() -> str:
    return datetime.utcnow().isoformat()


# --- Database -------------------------------------------------------------
@contextmanager
def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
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

        # Every gameplay touch. level_id references a game slug OR a user
        # level_id; level_type disambiguates. Kept append-only on purpose.
        cur.execute("""
            CREATE TABLE IF NOT EXISTS interactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                level_id TEXT NOT NULL,
                level_type TEXT NOT NULL,
                event TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id)
            )
        """)

        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_creator ON levels (creator_id)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_created ON levels (created_at)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_levels_published ON levels (published)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_level ON interactions (level_id, level_type)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_event ON interactions (event)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_created ON interactions (created_at)")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_inter_user ON interactions (user_id)")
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
        public_name = generate_public_name()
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


# --- Game-level (file) helpers -------------------------------------------
# The API only reads these; a separate offline tool writes the JSON files.
def _game_level_path(slug: str) -> Path:
    if not SLUG_RE.match(slug or "") or len(slug) > 64:
        raise HTTPException(status_code=400, detail="Invalid slug (use lowercase letters, digits, hyphens)")
    return GAME_LEVELS_DIR / f"{slug}.json"


def _read_game_level(slug: str) -> dict:
    path = _game_level_path(slug)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Game level not found")
    try:
        return json.loads(path.read_text())
    except (json.JSONDecodeError, OSError) as e:
        raise HTTPException(status_code=500, detail=f"Corrupt game level file: {e}")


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
            "SELECT event, COUNT(*) AS n FROM interactions "
            "WHERE level_id = ? AND level_type = ? GROUP BY event",
            (level_id, level_type),
        )
        counts = {e: 0 for e in INTERACTION_EVENTS}
        for row in cur.fetchall():
            counts[row["event"]] = row["n"]
    deaths = counts["death"]
    resets = counts["reset"]
    completes = counts["complete"]
    failures = deaths + resets
    plays = failures + completes
    return {
        "level_id": level_id,
        "level_type": level_type,
        "deaths": deaths,
        "resets": resets,
        "completes": completes,
        "failures": failures,
        "plays": plays,
        # how often an attempt ends in a win — handy for ranking
        "win_rate": round(completes / plays, 3) if plays else None,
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


class InteractionCreate(BaseModel):
    secret_id: str
    level_id: str
    level_type: str
    event: str


# --- Routes: root ---------------------------------------------------------
@app.get("/")
def read_root():
    return {"message": "Slang API running"}


# --- Routes: users --------------------------------------------------------
@app.post("/users")
def create_or_get_user(user: UserCreate):
    u = get_or_create_user(user.secret_id)
    return {"public_name": u["public_name"], "created_at": u["created_at"]}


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
            "SELECT level_id, title, published, created_at, updated_at "
            "FROM levels WHERE creator_id = ? ORDER BY created_at DESC",
            (user["id"],),
        )
        levels = [dict(row) for row in cur.fetchall()]
    for lv in levels:
        lv["published"] = bool(lv["published"])
        lv["stats"] = level_stats(lv["level_id"], "user")
    return {"levels": levels, "count": len(levels)}


# --- Routes: game levels (read-only; files placed by a separate tool) -----
@app.get("/game-levels")
def list_game_levels(full: bool = Query(False)):
    """Public campaign listing, ordered by each level's `order` then slug.

    Pass ?full=true to include each level's `level_data` (what the game needs
    to actually build the level); the default lightweight listing omits it.
    """
    out = []
    for path in sorted(GAME_LEVELS_DIR.glob("*.json")):
        try:
            doc = json.loads(path.read_text())
        except (json.JSONDecodeError, OSError):
            continue
        entry = {
            "slug": path.stem,
            "title": doc.get("title"),
            "order": doc.get("order", 0),
            "updated_at": doc.get("updated_at"),
        }
        if full:
            entry["level_data"] = doc.get("level_data")
        out.append(entry)
    out.sort(key=lambda d: (d["order"], d["slug"]))
    return {"levels": out, "count": len(out)}


@app.get("/game-levels/{slug}")
def get_game_level(slug: str):
    doc = _read_game_level(slug)
    doc["slug"] = slug
    return doc


# --- Routes: user levels --------------------------------------------------
@app.post("/levels")
def create_level(data: LevelCreate):
    """Save a level as a DRAFT (published=0). Every save goes through here so
    we capture what players build; publishing is a separate, win-gated step."""
    user = get_or_create_user(data.secret_id)
    ts = now_iso()
    with get_db() as conn:
        cur = conn.cursor()
        level_id = generate_level_id()
        while cur.execute("SELECT 1 FROM levels WHERE level_id = ?", (level_id,)).fetchone():
            level_id = generate_level_id()
        cur.execute(
            "INSERT INTO levels (level_id, creator_id, title, level_data, published, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, 0, ?, ?)",
            (level_id, user["id"], data.title, json.dumps(data.level_data), ts, ts),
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
        title = data.title if data.title is not None else level["title"]
        cur.execute(
            "UPDATE levels SET title = ?, level_data = ?, updated_at = ? WHERE level_id = ?",
            (title, json.dumps(data.level_data), now_iso(), level_id),
        )
        conn.commit()
    return {"status": "success", "level_id": level_id}


@app.post("/levels/{level_id}/publish")
def publish_level(level_id: str, data: LevelPublish):
    """Mark a level published so it appears in public browsing. Creator only.
    (The 'must win first' rule is enforced client-side.)"""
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
            raise HTTPException(status_code=403, detail="Not authorized to publish this level")
        cur.execute("UPDATE levels SET published = 1, updated_at = ? WHERE level_id = ?",
                    (now_iso(), level_id))
        conn.commit()
    return {"status": "success", "level_id": level_id, "published": True}


@app.get("/levels")
def list_levels(
    sort: str = Query("new", pattern="^(new|played|completed|hardest)$"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
):
    """Community levels with interaction aggregates.

    Every attempt ends in one recorded outcome (death / reset / win); `plays` is
    their total, `failures` is deaths+resets, `win_rate` is wins / plays.

    sort: new (default) · played (most plays) · completed (most wins) ·
          hardest (lowest win rate).
    """
    with get_db() as conn:
        cur = conn.cursor()
        # public browsing only shows PUBLISHED levels; drafts stay private to
        # their creator (see /users/{secret_id}/levels)
        cur.execute("""
            SELECT l.level_id, l.title, l.created_at, u.public_name AS creator_name,
                   COALESCE(s.deaths, 0)    AS deaths,
                   COALESCE(s.resets, 0)    AS resets,
                   COALESCE(s.completes, 0) AS completes
            FROM levels l
            JOIN users u ON l.creator_id = u.id
            LEFT JOIN (
                SELECT level_id,
                       SUM(event = 'death')    AS deaths,
                       SUM(event = 'reset')    AS resets,
                       SUM(event = 'complete') AS completes
                FROM interactions
                WHERE level_type = 'user'
                GROUP BY level_id
            ) s ON s.level_id = l.level_id
            WHERE l.published = 1
        """)
        rows = [dict(r) for r in cur.fetchall()]

    for r in rows:
        r["failures"] = r["deaths"] + r["resets"]
        r["plays"] = r["failures"] + r["completes"]
        r["win_rate"] = round(r["completes"] / r["plays"], 3) if r["plays"] else None

    if sort == "played":
        rows.sort(key=lambda r: (r["plays"], r["created_at"]), reverse=True)
    elif sort == "completed":
        rows.sort(key=lambda r: (r["completes"], r["created_at"]), reverse=True)
    elif sort == "hardest":
        # lowest win rate first, but only among levels with enough plays to mean
        # something; unplayed levels sink to the bottom
        rows.sort(key=lambda r: (r["plays"] >= 3, -(r["win_rate"] if r["win_rate"] is not None else 1),
                                 r["failures"]), reverse=True)
    else:  # new
        rows.sort(key=lambda r: r["created_at"], reverse=True)

    return {"levels": rows[offset:offset + limit], "sort": sort,
            "limit": limit, "offset": offset, "total": len(rows)}


@app.get("/levels/{level_id}")
def get_level(level_id: str):
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("""
            SELECT l.level_id, l.title, l.level_data, l.published, l.created_at,
                   u.public_name AS creator_name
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
        conn.commit()
    return {"status": "success", "level_id": level_id}


# --- Routes: interactions -------------------------------------------------
@app.post("/interactions")
def log_interaction(data: InteractionCreate):
    """Record one gameplay event (load / death / reset / complete)."""
    if data.event not in INTERACTION_EVENTS:
        raise HTTPException(status_code=400, detail=f"Unknown event: {data.event}")
    if data.level_type not in LEVEL_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown level_type: {data.level_type}")
    if not data.level_id or not data.level_id.strip():
        raise HTTPException(status_code=400, detail="level_id is required")
    user = get_or_create_user(data.secret_id)
    created_at = now_iso()
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO interactions (user_id, level_id, level_type, event, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (user["id"], data.level_id, data.level_type, data.event, created_at),
        )
        conn.commit()
    return {"status": "success", "event": data.event, "level_id": data.level_id,
            "level_type": data.level_type, "created_at": created_at}


@app.get("/levels/{level_id}/stats")
def get_level_stats(level_id: str, level_type: str = Query("user", pattern="^(game|user)$")):
    return level_stats(level_id, level_type)


@app.get("/stats/{secret_id}")
def get_user_stats(secret_id: str):
    """A single player's interaction history (most recent first)."""
    user = get_user_by_secret(secret_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute(
            "SELECT level_id, level_type, event, created_at FROM interactions "
            "WHERE user_id = ? ORDER BY created_at DESC",
            (user["id"],),
        )
        events = [dict(r) for r in cur.fetchall()]
    return {"public_name": user["public_name"], "events": events, "total_events": len(events)}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
