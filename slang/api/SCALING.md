# Scaling notes — where the API slows down and what to fix first

Assessment of `main.py` as of 2026-07-18 (launched as-is; this is the punch
list for when traffic arrives). TL;DR: **interactions, votes, and level
browsing scale to a few thousand concurrent players untouched. The replay
system is the wall** — `/feed` cost grows with the total replay count and
degrades once the table reaches tens of thousands of rows, which at a couple
hundred active players is days, not months.

## What already scales (leave alone)

The hot paths are O(1) or O(page) thanks to the read-model tables:

- `POST /interactions` — one indexed insert + two PK upserts (`level_stats`,
  `user_progress`) per event. WAL SQLite sustains thousands of small
  transactions/sec; even 5,000 concurrent players is only ~330 writes/sec.
- `POST /levels/{id}/vote` — PK insert + one-row counter bump, same class.
- `GET /users/{secret}/progress` and `/votes` — indexed by user, O(levels touched).
- `GET /game-levels` — served from the in-process cache.

## Bottlenecks, in the order they'll be felt

### 1. `GET /feed` — O(entire replays table) per request ← fix first

The window functions (`ROW_NUMBER / COUNT / MAX OVER (PARTITION BY level_id)`)
scan every replay row on every feed request. No read model exists for it.

It's worse than a plain scan: in the `replays` table the metadata columns
(`points`, `time_ms`, `star`, `won`, `created_at`) are declared **after** the
`level_data` and `replay` blobs (up to ~800KB/row). SQLite stores row values
sequentially, so reading the trailing columns walks each row's overflow-page
chain past both blobs — a "metadata-only" query effectively reads the whole
database file. At ~100K replays that's a multi-second, IO-bound request.

Routes are sync `def`, so each slow feed request pins one of FastAPI's ~40
threadpool threads. A handful of concurrent Watch-tab users during
degradation starves the pool and stalls **every** endpoint, not just the feed.

**Fix:** a `feed_cards` read model — one row per (level_id, level_type)
holding hero replay id, `replay_count`, `last_replay_id` — upserted in the
same transaction as each replay insert, exactly like `level_stats`. Turns the
feed into O(page). Rebuildable from `replays` in `init_db`, same backfill
pattern as the other read models. (`/replays?sort=best` shares the
full-scan-and-sort problem; the covering index in #3 or a per-level cap in #2
largely handles it.)

### 2. Replay ingestion — disk growth and writer contention

Every finished levels-mode attempt (win *and* death) uploads 50–400KB. At
~200 concurrent players finishing ~2 attempts/min, that's ~1MB/sec of
database growth — **~90GB/day**. `STORE_REPLAYS=0` is the kill switch, but it
kills Watch with it. Each big insert also holds the single writer lock for
5–20ms; at a few hundred concurrent players, interaction writes queue behind
replay inserts (the 10s busy timeout turns that into latency, not errors).

**Fix:** prune. Keep the hero run plus the last N per level (periodic
`DELETE` + `PRAGMA incremental_vacuum`), which bounds both disk and every
replay-table query. Cheaper still: stop storing most defeats — they're the
bulk of the volume and the least of the watch value (sample them, or only
store wins).

### 3. Blob placement in the `replays` table

Even after #1 and #2, any listing that touches replay metadata pays the
overflow-chain tax described above.

**Fix:** move `level_data` and `replay` to a side table
(`replay_blobs(replay_id, level_data, replay)`), fetched only by
`GET /replays/{id}`. A covering index on the metadata columns also works but
the side table is cleaner and shrinks the main table's B-tree dramatically.

### 4. `GET /levels` listings — full scan of published levels

Every page request computes the sort over *all* published levels before
`LIMIT`. Fine to ~10K published levels (few ms), noticeable near ~100K.
Level creation is slow compared to replay creation, so this is far off.
If it ever matters: precomputed sort columns + partial indexes on
`published = 1`, or accept it and cache the first page.

### 5. `GET /admin/{secret}/stats` — O(full interaction history)

The `GROUP BY event` over all interactions takes seconds at 10M+ rows.
Admin-only, so it's an annoyance, not an outage. Fix by counting events into
a tiny `event_totals` read model, or just live with it.

### 6. Single process

`uvicorn.run` is one worker; parsing + re-serializing 400KB replay JSON costs
a few ms of GIL each. Practical ceiling ~50–100 mixed req/sec.

**Fix:** `uvicorn main:app --workers 4` — WAL handles multi-process fine and
this is a 3–4× on CPU-bound paths for free. (Writes still serialize across
workers; that's inherent to SQLite.)

## Rough capacity

| Load | Verdict |
|---|---|
| ~50 concurrent (≈1–2K DAU) | Fine for weeks; feed noticeable after ~1–2 months of replay accumulation |
| ~200–300 concurrent (≈5–10K DAU) | Interactions/votes/browsing fine; feed degrades within days; disk fills within weeks |
| ~1,000+ concurrent | Writer contention + threadpool starvation compound; needs fixes 1–3 and 6 first |

The ceiling is really a **replay row count (~50–100K)**, not a user count.
With fixes 1–3 in place, SQLite carries a few thousand DAU indefinitely;
Postgres + object storage for blobs is the eventual move only if the game
outgrows that.

## Early-warning signals

- `levels.db` size (and `-wal` size — a ballooning WAL means long reads are
  starving checkpoints during write bursts).
- `/feed` response time; it degrades first and drags the threadpool with it.
- `SELECT COUNT(*) FROM replays` — trouble starts in the tens of thousands.
