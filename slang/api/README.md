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

Every account is equal — the `secret_id` a client holds simply *is* its
account. There is no privileged/admin user.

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
| GET    | `/levels?sort=new\|played\|completed\|hardest` | list + aggregates |
| GET    | `/levels/{level_id}` | full level + stats |
| DELETE | `/levels/{level_id}` | creator only |

### Interactions
| Method | Endpoint | Notes |
|--------|----------|-------|
| POST | `/interactions` | log `{secret_id, level_id, level_type, event}` |
| GET  | `/levels/{level_id}/stats?level_type=game\|user` | per-level counts |
| GET  | `/stats/{secret_id}` | one player's history |

`event` ∈ `load, death, reset, complete` · `level_type` ∈ `game, user`.

## Database

`users`, `levels`, `interactions`. Created automatically on first run.
