# Deterministic Replay + Replay Feed

Status: **exploratory plan** (not started). Captures the design discussion for making
levels deterministic so runs can be recorded, replayed exactly, verified, and served
in a scrollable feed.

## Vision

- Record a player's run (down to mouse movements while aiming) and let them watch it back exactly.
- Build **verified, shareable leaderboards with ghosts** on community levels — a claimed
  record can be re-simulated and confirmed, so fake scores can't poison a competitive scene.
- A **TikTok-style vertical feed** of top replays: scroll through great runs, and tap
  "try to beat it" to load the exact level with the ghost overlaid and race it.

Watch-back is the visible tip; the real payoff is compact storage (the input stream *is*
the recording), cheat-proof verification, and "race the best run" as a retention hook.

## Why we're ~85% there already

The simulation is already a **fixed-timestep, wall-clock-free** system:

- Accumulator loop at a pinned 60 Hz: `src/game/loop.js:310-322`, `world.timestep = DT` (`DT = 1/60`, `src/game/generate.js:18`, `src/core.js:15`).
- `tick()` reads **no wall-clock time**. All in-sim time is derived from `G.ticks`
  (e.g. `patrolOffset(p.patrol, G.ticks*DT)`). `performance.now()` is used only for loop
  pacing and the stats timer — never inside the physics.

So the sim is effectively a **pure function of `(initial state, per-tick input)`**.
Determinism is mostly about capturing and re-injecting input at the right ticks, not
re-architecting the engine.

## Nondeterminism inventory

### Affects the simulation (must handle)

1. **Human input applied asynchronously** (the core work). Physics-mutating input happens
   *outside* the tick, at DOM-event time:
   - Grab / start-aim — `src/input/pointer.js:85-104` (`setBodyType` kinematic + `G.state='aiming'`)
   - Aim movement — `src/input/pointer.js:125` sets `G.aim`, consumed next tick by `clampAim()` at `src/game/loop.js:90`
   - Release — `up()` → `release()` (`src/game/mechanics.js:91`, launch velocity from `G.aim`)
   - Puffs — `down()` / keydown → `puff()` (`src/game/mechanics.js:162`, `applyImpulse`)
   - Note: the auto-climber's release is already tick-synchronous (`src/game/loop.js:57`); only *human* input is async.
2. **Live-tunable params.** Everything reads `P.*` live; gravity is re-applied every tick
   (`src/game/loop.js:44`). A slider moved mid-run changes the physics → need a `P`
   snapshot at record-start (and freeze/record slider changes during replay).

### Cosmetic only (optional, for pixel-exact playback)

3. **Death ragdoll** — `src/game/loop.js:342-343` uses `Math.random()` for the death-hop
   impulse. Fires *after* `G.state='done'`, so it never changes the outcome — the only
   random thing touching a physics body.
4. **Particles** — `burst` / `puff` streaks / `portalHop` / `breakPoly` randoms
   (`src/game/mechanics.js`) write to `G.particles` / `G.winds`, which **never feed back
   into physics**. Purely visual.

### Not a factor for hand-built levels

5. **Procedural generation** — all `Math.random()` in `src/game/generate.js` is
   `genPegsUpTo` / `genFlyUpTo`, i.e. **endless mode only**. Loading a hand-built level
   maps its JSON deterministically with zero randomness. (Endless would additionally need
   a seeded PRNG — out of scope unless wanted.)

Body-creation order in `makeWorld` / `reset` is deterministic array iteration, so RAPIER
gets identical inputs in identical order.

## Architecture: two representations

The feed needs dozens of replays autoplaying smoothly on any device while scrolling.
Re-simulating Rapier per feed card is wasteful and reintroduces cross-device determinism
risk for *viewing*. So split into two artifacts:

1. **Input record** — tick-stamped aim samples + discrete actions (`grab`, `release`,
   `puff(dir)`), plus level id/JSON + `P` snapshot (+ RNG seed if seeding). Tiny,
   authoritative, **re-simulatable**. Powers server verification and the live ghost race.
2. **Render trace** (derived) — decimated per-tick axolotl pose (`x, y, angle`, ~every
   2nd–3rd tick) plus the existing `G.trail` (`src/game/loop.js:191`). Pure coordinates,
   **no physics to play back** — just lerp a sprite along recorded poses.

**Key consequence:** viewing a replay becomes animating recorded points — bit-identical
on any device, no Rapier needed. Determinism only has to hold in two narrow places:
(a) the **server verifying** a submitted input record on one canonical build, and (b) a
player's **own live attempt** being recorded consistently. The 90% case (scroll + watch)
sidesteps determinism entirely.

## Freebies that fall out of this

- **Thumbnails are free.** The render trace *is* the trajectory — render `G.trail` as a
  glowing arc over the level for a distinctive, information-dense feed card. A clever
  2-shot run reads differently from a flailing 11-shot run at a glance.
- **"Try to beat it" is instant.** The input record carries the level id + `P` snapshot,
  so tapping a card loads the exact level state and overlays the ghost (from its render
  trace) while you play live. No ghost re-sim required.
- **Head-to-head is already built.** The win screen (`src/ui/winScreen.js`) shows shots /
  time / winds. A ghost-race ending is that card with two columns (you vs ghost) + a
  "beat it by 1.2s" line.

## Determinism proof (do this first)

Before any UI, prove the core assumption on the real target (RAPIER via the CDN
`rapier2d-compat` build, real browser):

1. Record `G.aim`-per-tick + discrete actions for a real run.
2. Reset, replay the identical input stream, and **hash `G.head.translation()` every
   tick**; compare the two runs tick-for-tick.
3. Match to the last tick → determinism holds; the rest is recorder/player/scrubber UI.
   Divergence tick → tells you exactly what leaked (input applied one tick off, or a stray
   `P` read).

Slots into the existing Playwright / `_checkrefs` harness. ~80 lines. Converts "is this
possible?" into a measured yes/no in an afternoon.

## Sequencing (two parallel tracks)

**Track A — the feed (physics-free, demoable fast):**
- Render-trace recorder → render a ghost from a trace → trajectory-thumbnail card →
  scrollable list. Doesn't depend on determinism being perfect.

**Track B — integrity:**
- Determinism-proof harness → tick-synchronized input record → server-side verification of
  input records → ranked/trusted leaderboard.

Track A gets the fun; Track B makes it trustworthy before opening the floodgates.

### Input capture options (Track B)

- **Clean:** an *intent queue* — input handlers enqueue intents (`grab`, `aim(x,y)`,
  `release`, `puff(dir)`); `tick()` drains it at one fixed point. Record = the per-tick
  queue; replay = feed the same queue. Standard deterministic-lockstep pattern.
- **Lighter:** tick-stamp the existing handlers `(G.ticks, action, payload)` and sample
  `G.aim` inside `tick()` on aiming ticks. Small refactor: extract the inline grab logic
  (`src/input/pointer.js:85-104`) into a callable `beginAim(p)` in mechanics so live and
  replay share it. `release()` / `puff()` are already exported.

Recording is sparse and tiny: flying/falling ticks record nothing; only aiming ticks carry
a 2-float aim sample plus occasional discrete actions. A 30-second run ≈ a few KB.

## RAPIER determinism caveat

WASM float math is deterministic, and RAPIER's solver is deterministic given identical
build + body order + inputs → **same-device, same-session replay is reliable**. Cross-
device bit-exactness is *not* guaranteed unless RAPIER is compiled with its
`enhanced-determinism` feature (the CDN `compat` build isn't). Mitigation: verify submitted
input records **server-side on one canonical build**, and keep the feed on render traces
(physics-free), so cross-device determinism is only needed for validation, not viewing.

## Effort estimate

- Determinism-proof harness: **~half a day.**
- Intent-queue (or tick-stamp) record + replay driver, `P` / level snapshot: **~1–2 days.**
- Seeded RNG for exact visuals + record camera for exact viewport: **~half a day, optional.**
- Persistence / share format + scrubber UI: separate; sizes with the player's polish.

Low risk overall — the hard prerequisite (fixed-timestep, wall-clock-free sim) is done.

## Open decisions

1. **Fidelity target:** trajectory/outcome-exact (skip RNG seeding + particle capture) vs
   pixel-exact (seed RNG, capture particles + death ragdoll + camera). The former roughly
   halves the work.
2. **Ghost interaction:** re-simulatable ghost that can *collide/interact* with the live
   run (needs cross-device determinism — hard) vs a translucent, non-colliding **shadow**
   you race (render trace is enough — easy). Recommendation: **shadow for v1**
   (Trackmania / Mario Kart style).
3. **Where replays are watched:** same-session only vs saved/shared across devices. Drives
   whether server-side canonical verification (or `enhanced-determinism`) is required.
4. **Endless mode:** in scope? If so, its procedural generator needs a seeded PRNG.

## Suggested first step

Build the **determinism-proof harness** (highest-information, commits to nothing) and, in
parallel, the **render-trace recorder + ghost-overlay renderer** (turns the concept into
something scrollable you can feel).
