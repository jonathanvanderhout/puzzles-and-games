# Slang API

Level sharing + interaction tracking for the axolotl sling game. FastAPI +
stdlib `sqlite3`, modelled on the marble-run API.

## Storage layers

1. **Game levels** — the shipped campaign, stored as **one JSON file per level**
   in `game_levels/<slug>.json` so they diff and commit cleanly. The API only
   **reads** these; a separate offline tool writes the files when a hand-made
   level is promoted into the canonical campaign.
2. **User levels** — community submissions, in the `levels` table.
3. **Interactions** — every `load` / `death` / `reset` / `complete`, in the
   `interactions` table. Aggregated to rank which community levels to surface.

The `secret_id` a client holds simply *is* its account. One account is
special: the one whose secret matches `ADMIN_SECRET` (.env) can feature
levels, take published levels down, save tutorial text, and read stats —
all enforced server-side. Unset means no admin exists.

## Setup

```bash
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload   # http://localhost:8000  (docs at /docs)
```

## Tests

```bash
source venv/bin/activate
python test_api.py          # runs against a throwaway temp DB + temp levels dir
```

## Endpoints

### Users
| Method | Endpoint | Notes |
|--------|----------|-------|
| POST | `/users` | get-or-create by `secret_id`; returns `public_name` |
| PUT  | `/users/name` | rename (unique) |
| GET  | `/users/{secret_id}/levels` | a user's submissions + per-level stats |

### Game levels (read-only; files placed by a separate offline tool)
| Method | Endpoint | Notes |
|--------|----------|-------|
| GET    | `/game-levels` | list `{slug, title, order, updated_at}`; `?full=true` adds `level_data` |
| GET    | `/game-levels/{slug}` | full level document |

### User levels
| Method | Endpoint | Notes |
|--------|----------|-------|
| POST   | `/levels` | save a draft; returns short `level_id` |
| PUT    | `/levels/{level_id}` | re-save data (creator) |
| POST   | `/levels/{level_id}/publish` | make public (creator) |
| POST   | `/levels/{level_id}/unpublish` | takedown → back to draft (admin only) |
| POST   | `/levels/{level_id}/feature` | curate into the Featured tab (admin only) |
| POST   | `/levels/{level_id}/vote` | thumbs-up, once per account; `vote:false` retracts |
| GET    | `/users/{secret_id}/votes` | level_ids this account upvoted |
| GET    | `/levels?sort=new\|played\|completed\|hardest\|top` | list + aggregates |
| GET    | `/levels/{level_id}` | full level + stats |
| DELETE | `/levels/{level_id}` | creator only |

### Interactions
| Method | Endpoint | Notes |
|--------|----------|-------|
| POST | `/interactions` | log `{secret_id, level_id, level_type, event}` |
| GET  | `/levels/{level_id}/stats?level_type=game\|user` | per-level counts |
| GET  | `/stats/{secret_id}` | one player's history |

`event` ∈ `load, death, reset, complete` · `level_type` ∈ `game, user`.

## Rate limiting

Every endpoint is unauthenticated by design, so the app carries its own
per-IP token-bucket brake (stdlib, in-process). Env knobs:

| Var | Default | Meaning |
|-----|---------|---------|
| `RATE_LIMIT_WRITES` | `120` | POST/PUT/DELETE per IP per minute (`0` = off) |
| `RATE_LIMIT_READS` | `300` | GETs per IP per minute (`0` = off) |
| `TRUST_PROXY` | off | set `1` when behind a reverse proxy so the client IP comes from `X-Forwarded-For` |

**`TRUST_PROXY=1` is required in production** — behind the reverse proxy
every request otherwise shares the proxy's IP and one bucket throttles all
players at once. Leave it off when the API is directly exposed, where the
header would be attacker-controlled. Over the limit answers `429`; the
client's fire-and-forget calls already swallow those.

## Database

`users`, `levels`, `level_votes`, `interactions`, `replays`, plus the
`level_stats` / `user_progress` read models. Created automatically on
first run. See `SCALING.md` for growth limits and the scaling punch list.
