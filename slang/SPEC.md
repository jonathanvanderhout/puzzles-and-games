# Axolotl Apple Climb — Product & Technical Specification

This document specifies a complete product: a free, browser-based 2D physics
game with an online backend. It is written to be handed to a developer (or an
AI) with **no other context**. Everything needed to rebuild the product —
gameplay rules, tuning values, data shapes, server behaviour, UI flows, and
deployment — is described here. It deliberately contains **no code**.

---

## 1. Product overview

**Elevator pitch.** You are an axolotl with a stretchy tongue. Latch onto an
apple, pull back, let go — the sling fires you *through* the anchor point and
momentum does the rest. Sling from apple to apple to climb.

The product has four player-facing pillars:

1. **Continuous modes** — infinite, procedurally generated climbs
   ("Fling" and "Fly"), each with a personal best height.
2. **Levels** — a hand-built shipped campaign, community-published levels,
   and the player's own creations, all with completion/star tracking.
3. **A level editor** — a rich desktop-style designer. Players save drafts,
   must beat their own level to unlock publishing, and publish under a
   curated three-word name.
4. **Watch replays** — a TikTok/Shorts-style feed of other players' recorded
   runs (wins and wipeouts), re-simulated deterministically on the real game
   engine, plus per-run shareable MP4 export.

**Platforms.** Mobile and desktop web. No download, no sign-up, free. The
game is a single-page app; the play surface is an HTML canvas in a fixed
phone-shaped format (3:5), with an optional desktop "wide view" that shows
more of the world without changing world scale.

**Identity.** Anonymous-first. A random secret ID generated on first visit
*is* the account (stored locally). Players get an auto-generated public name
and can transfer their account to another device by copying the secret ID.

**Tone and art.** Flat, friendly, hand-drawn-feeling vector art rendered
procedurally on canvas. No lighting, gradients-as-shading, bevels or sheens
on game materials — flat fill + procedural texture + outline. UI effects are
understated: static badges, soft sine-wave chimes; visual exuberance is
reserved for in-world physics events (bursts, shards, shockwaves).

---

## 2. System architecture

Two components, one deployable image:

- **Frontend** — a single-page browser game. Vanilla JS ES modules, bundled
  by a standard bundler. One HTML page, one canvas, DOM for all chrome/UI.
  Physics via a 2D rigid-body engine compiled to WebAssembly (the reference
  implementation uses Rapier2D; the requirement is: rigid bodies with
  fixed/dynamic/kinematic types, ball & triangle colliders, collision
  groups, revolute joints with motors, ray casts, per-collider friction/
  restitution/density with min/max combine rules, and a fixed timestep).
- **API** — a small Python HTTP service (FastAPI-style) over a single SQLite
  database file. Deliberately dependency-light. Serves level sharing,
  interaction telemetry, replays, users, and admin surfaces.

**Origin layout.** The frontend always calls the API same-origin under
`/api/...`. In development, the dev server proxies `/api/*` (prefix
stripped) to the API process. In production a tiny wrapper app mounts the
API under `/api` and serves the built frontend as static files at `/`.

**Offline-first contract.** Every API call from the game is best-effort. If
the server is unreachable: the game still fully plays (endless modes + local
custom levels), tracking calls are silently dropped, the campaign list is
simply empty, and profile shows "Guest". Only explicitly user-initiated
flows (rename, publish, account switch) surface errors.

---

## 3. Core gameplay

### 3.1 World and units

- Physics world units are **metres**; rendering is **50 px per metre** at
  base scale. Gravity points **down = +y** (y grows downward).
- Base (design-format) world size: **9.6 m wide × 16 m tall** — exactly one
  phone screen (480×800 px). Hand-built levels may be larger (up to
  96×96 m); the camera then scrolls. Desktop wide view enlarges the
  *viewport*, never the world.
- Fixed simulation timestep: **60 Hz** (1/60 s). Rendering happens once per
  animation frame with an accumulator (catch-up capped at 250 ms). The
  simulation must be a **pure function of (initial state, per-tick input)**:
  no wall-clock reads inside the tick, patrol phases derived from tick
  count, resets re-zero the tick counter. This purity is what makes replays
  work (see §7).

### 3.2 The player character

A single dynamic circle body (the axolotl, drawn as a curled axolotl with a
face, gill frills and a tail; the tail streams in flight and dangles at
rest). Default radius 0.3 m. It carries friction, restitution, air drag
(linear damping in flight), and roll resistance (angular damping).

### 3.3 The launch state machine

The character is always in exactly one of these states:

- **resting** — hanging from a "peg" (an apple or wood stub) by the tongue.
  The tongue is a soft constraint: no force until stretched past its rest
  length (0.8 m), then a spring (stiffness 40, with radial damping ≈
  0.45 × critical) that can only *pull*, never push. If a moving anchor
  stretches it past rest + max-stretch, the tongue slips off cleanly (no
  yank) and the character goes to flying.
- **aiming** — the player is dragging. The body becomes kinematic and is
  dragged to the clamped aim point. While aiming, the body's collider is
  "ghosted" (collides with nothing) so the kinematic body can't shove
  dynamic objects with infinite force; geometric clamping keeps it out of
  solids instead (see 3.5).
- **flying** — ballistic, after a launch or slip.
- **grounded** — rolled to a stop somewhere (speed < 0.5 m/s sustained for
  0.4 s); can be grabbed in place.
- **done** — the run ended (win or death).

### 3.4 Grab, aim, launch

- **What a touch means depends on the character's situation, not where you
  tap.** If the character can be grabbed (resting, grounded, or flying but
  within 0.45 m of a surface) a drag begins aiming; if it is loose in the
  air, a tap fires a wind puff (3.6).
- **Relative aiming**: the drag can start anywhere on screen. The pull is
  the drag *delta* applied from the character's rest position — the finger
  never needs to cover the character.
- **Anchoring**: from a peg, the tongue keeps its rest length. Otherwise the
  anchor is the nearest point on any solid surface: the floor, the ceiling
  (levels only, not endless), placed blocks, placed polygons, and material
  balls. Side walls are deliberately **not** grabbable (so wind puffs can
  climb along a wall without the tongue sticking). Deadly (thorn) surfaces
  are never grabbable but still kill on contact. If the anchor lands on a
  moving body, it is remembered in body-local coordinates and rides along.
- **Launch**: on release, the character fires along the line from the pull
  position *through* the anchor. Only the pull beyond the tongue's rest
  length counts: `tension = min(pull − restLength, maxStretch)`, launch
  speed = `tension × launchPower`. A pull with < 0.05 m tension just lets
  go (re-attach if on a peg, else grounded). Each real launch increments a
  per-attempt shot counter.
- **Harvesting**: launching *off* an apple kills that apple — it breaks
  free, tumbles away under gravity and fades out. Wood pegs are permanent
  structure and survive launches. The just-launched-from peg only becomes
  catchable again after the character passes through its catch radius and
  leaves it again (or after a ~0.8 s timeout), plus a global re-grab
  cooldown of 10 ticks.
- **Catching**: while flying, coming within `headRadius + 0.4 m` of a live
  peg attaches to it (momentum is kept; the soft tongue catches and springs
  back). First-ever attach to a peg "lights" it: +1 apple to the score,
  a particle burst, a chime; wind apples instead grant +10 wind puffs.

### 3.5 Aim clamping (collide-and-slide)

While aiming, the drag must never pull the character through or into a
solid, but it may slide along surfaces. Implementation contract: clamp the
raw aim to the pull limit (`maxStretch + restLength`) and world bounds, then
march from the body's last resolved position to the target in increments no
larger than half the body radius, pushing the point out of every solid
(blocks as inflated AABBs, polygons via nearest-boundary-point in local
space, balls radially) after each increment, with two relaxation passes for
corners. Only the into-surface component of motion is cancelled.

### 3.6 Wind puffs

A limited resource for mid-air steering. Tapping while flying (further than
1.5 m from the character — closer is a dead zone with no clear direction)
spends one puff: an impulse of 7.3 m/s Δv toward the tap, plus a stream of
wind-streak particles spawned upwind and a filtered-noise "whoosh". Puffing
while grounded pops the character back to flying. Out of puffs → a dull
"dud" thunk. Puffs are stocked by collecting **wind apples** (pegs) or
**wind coins** (+10 each). Desktop keyboard: arrows/WASD each fire exactly
one puff per key-down (auto-repeat ignored) in that direction; horizontal
key-puffs are 1/3 strength.

### 3.7 Pickups: coins

Coins are collected by simply flying/rolling through them (reach:
`headRadius + 0.34 m`), no aiming: **red coins** score like apples;
**wind coins** restock puffs. Collected coins tumble away and fade like
harvested apples. Coins may patrol (see 3.9).

### 3.8 Hazards and death

Everything deadly kills on *touch* (distance checks, generously padded),
in any state including aiming:

- **Thorn-material** polygons and balls (see materials, §4.2).
- **Enemy balls** (§3.10).
- **Fly-mode spike blocks** (§5.3).
- In endless Fling, the **rising thorn floor** (§5.2).

Death: a "reset-proof" recorded outcome; the character ragdolls (random
impulse + torque, a thorn-coloured particle burst), the scene holds for a
~1 s "outro" beat, then a death overlay appears ("Ouch! That stings." /
endless: "Ouch! {height} m · {apples} · Best: {best} m").

### 3.9 Patrols (moving things)

Pegs, coins, spike blocks, kinematic polygons and kinematic material balls
can patrol. A patrol is: a list of waypoints relative to the rest pose,
walked at constant speed; `loop` closes the circuit (needs ≥ 2 points),
otherwise it ping-pongs (a single-waypoint ping-pong is eased with
smoothstep). Patrol phase is a pure function of tick time, so replays are
exact. A patrolling peg's anchor and any tongue attached to a moving body
ride along each tick.

### 3.10 Enemy balls

Dynamic circles (default r 0.45), deadly on touch, in four kinds:

- **passive** — a free-rolling spiked boulder, no brain.
- **ghost** — no gravity, no collisions (passes through walls); drifts
  toward the player at 1.35 m/s with a gentle perpendicular sway
  (per-enemy phase so packs don't sync), steering by velocity-lerp 0.04 per
  tick. Stops chasing when the run is over.
- **rolly** — passive plus a motor: when resting on a surface (short
  downward ray test) it torques toward the player, angular acceleration
  26 rad/s², top spin 9 rad/s.
- **jumper** — heavy damping so it sits still; when the player comes within
  4.2 m and it is grounded, it telegraphs an aim wind-up for 48 ticks
  (visibly tracking the player), then launches itself ballistically to land
  on the player after ~0.55 s (speed capped at 12.5 m/s), then a 75-tick
  cooldown. Stands down if the player retreats past 1.5× range.

Enemy balls collide with everything including wood pegs (wood pegs carry a
small enemy-only collider so balls can be blocked, parked on, or ramped by
them); the player's collision with enemies is *not* physical (they'd be
"physics toys") — the kill check is purely distance-based.

### 3.11 Teleport portals

Portals come in pairs (A ⇄ B, trigger radius 0.55 m). Any of: the player
(flying/grounded), enemy balls, and free dynamic material balls (not pinned
ones) whose centre enters one ring pops out of the other with velocity
intact, with spark particles at both ends and a warp chirp. Each body
remembers the exit ring and cannot re-teleport until it has fully left it
(release radius = trigger radius — any gap would create a dead band).

### 3.12 Unlock gates

Any placed polygon, material ball, or enemy ball may carry a **cost** (a
positive integer). The moment the level score (lit apples + collected red
coins) reaches that cost, the object is removed from the world — a
threshold, not a spend. Removal is celebrated: a shockwave ring, a spray of
spinning shards in the material's colour scaled to the shape's footprint, a
warm spark burst, and a soft two-note downward chime over a mellow noise
puff. If the tongue was anchored to (or riding) the vanishing body, it slips
off cleanly. Gate checks run right after pickups in the tick so a gate never
survives the tick that paid for it. Being a pure function of sim state,
gates need no replay events.

### 3.13 Spinners and pinned shapes

A *dynamic* polygon or material ball may carry a **pin**: a fixed world
point it is bolted to by a revolute joint (it swings/spins freely about the
pin; zero damping so pendulums keep their energy). Optionally:

- a **motor** (speed in turns/s, negative reverses) drives the joint at
  constant rate; driven spinners get gravity scale 0 so they don't sag.
- an **attachment arm**: a second point on the shape; a rigid, collisionless,
  weightless arm links pin→attachment and the shape hangs from a second
  revolute joint there (Ferris-wheel style). Each joint is independently
  free or driven. A motor that still carries gravity load (the other joint
  free) needs very high motor authority so large shapes don't stall.

### 3.14 The exit and winning

Levels have an **exit**: a burrow door / vortex (drawn as a warm wooden door
with a glow). Reaching within 0.7 m wins. Win sequence: freeze the
character, warm golden burst, a four-note rising jingle, ~1 s on-canvas
outro (the door swings open flooding friendly light), then the win overlay.

**Scoring**: apples (non-wood pegs) and red coins are one fungible score.
The win screen shows: points got/total, shots used, winds used, time. A
**star (★)** means every apple *and* every red coin was collected
("Perfect!" prefixes the title).

### 3.15 Camera

- Levels: follows the player, X centred, Y half-screen, clamped to level
  bounds; frozen while aiming (the world must not slide under the finger);
  smoothed by exponential lerp (factor 0.08/tick).
- Endless: ratchets upward only (downward only during a real fall), keeping
  the character at 58% down the screen so the space above — where the next
  jump goes — dominates. Fly mode also scrolls horizontally (not while
  aiming).
- **Peek**: two-finger drag (touch) or right-drag (mouse) pans to scout,
  with 2.5× gain, only while at rest (anchored, aiming, or settled). While
  at rest, panning "parks" the camera — it holds until the character
  actually moves. Release eases the camera home.
- If the viewport outgrows the level (wide view): X centres the level,
  Y anchors the ground to the bottom edge; toggling glides, never snaps.

### 3.16 Tunable parameters (the "feel" — treat as spec)

| Group | Parameter | Default | Range |
|---|---|---|---|
| Physics | gravity | 14 | 0–30 |
| | restitution (bounciness) | 0.3 | 0–1 |
| | skin friction | 0.8 | 0–2 |
| | floor friction | 1.0 | 0–2 |
| | roll resist (angular damping) | 1.2 | 0–5 |
| | air drag (linear damping) | 0.05 | 0–3 |
| | axolotl radius (m) | 0.3 | 0.15–0.8 |
| Sling | launch power | 7.5 | 1–16 |
| | max stretch (m) | 2.5 | 0.5–5 |
| | tongue rest length (m) | 0.8 | 0.2–2 |
| | tongue stiffness | 40 | 5–200 |
| | tongue damping | 1.6 | 0–5 |
| | grab radius | 1.0 | 0.3–2 |
| Wind | puff strength (Δv m/s) | 7.3 | 0–10 |
| | puff dead zone (m) | 1.5 | 0.5–4 |
| | puffs per wind apple/coin | 10 | 1–30 |
| Endless | thorn rise (m/s) | 0.5 | 0–3 |
| Assist | apple catch pad (m) | 0.4 | 0–1.5 |
| | re-grab delay (ticks) | 10 | 0–40 |
| | exit (vortex) radius (m) | 0.7 | 0.3–2 |
| | settle→grab time (s) | 0.4 | 0.1–3 |

A hidden developer panel (URL `?dev` or `#dev`) exposes all of these as
live sliders (plus per-material friction/bounce/density and a full UI theme
editor with presets), with "reset to defaults" and "copy values to
clipboard" actions. It is a right-hand rail, not part of the casual UX.

---

## 4. World content and materials

### 4.1 Level ingredients

A hand-built level consists of: world size (w×h m), a biome (visual style
only), pegs (start peg first; types apple/wood/wind; optional patrol), an
exit, legacy rectangular blocks (AABBs with optional material), polygons,
material balls, enemy balls, portal pairs, coins (red/wind, optional
patrol), and optional tutorial **text labels** (position, text, size —
draw-only, no physics; an admin-only feature, see §8.4).

Polygons and material balls carry: material, body type (static / dynamic /
kinematic), optional patrol (kinematic), optional pin + motor + attachment
(dynamic), optional gate cost. Dynamic polygons are triangulated into
triangle colliders about their centroid.

### 4.2 Materials

One shared table drives both physics and look, for the runtime *and* the
editor:

| Material | Friction | Restitution | Density | Special |
|---|---|---|---|---|
| Stone | 1.0 | 0.3 | 2.0 | |
| Wood | 1.2 | 0.8 | 0.7 | |
| Ice | 0.04 | 0.05 | 0.9 | friction combine rule **min** (ice actually slides) |
| Bouncy | 0.9 | 0.95 | 0.5 | restitution combine rule **max** (bouncy actually launches) |
| Thorns | 1.0 | 0.2 | 1.5 | **deadly**; never tongue-anchorable |

Rendering per material is flat fill + a deterministic procedural texture
(seeded per shape so it never shimmers frame to frame) + outline stroke:
stone gets mineral speckle and hairline cracks; wood gets plank seams,
wavering grain and knots (discs get end-grain rings); ice gets slanted
internal fractures and frost sparkles; bouncy gets soft candy stripes;
thorns get dark mottling, bramble scratches, and a spiked fringe drawn
outward along the outline (winding-aware so concave notches point
correctly). Textures for static geometry are rasterised once to offscreen
canvases and stamped per frame (performance requirement — re-painting
procedural textures every frame is the top frame-drop source at desktop
sizes); dynamic bodies stamp in local space and ride their transform.

### 4.3 Biomes (visual only)

Five biomes restyle the sky, parallax layers, the support structures that
"hold up" pegs, the ground band, and ambient weather; physics never changes:
**Orchard** (trees), **Frostpeak** (ice spires, snowfall), **Crystal
cavern** (rock pillars, glow), **Cloudtop** (beanstalks), **Kelp abyss**
(kelp, bubbles). Every peg grows a deterministic branch from the nearest
trunk/spire so randomly placed pegs look supported. Endless runs pick a
random biome per attempt; levels store their biome.

---

## 5. Game modes

### 5.1 Mode structure

Home screen offers: **Continuous** (opens a selector listing the endless
modes), **Levels** (opens the level browser), **Watch replays**, plus
"Make a level" and Settings. The continuous-mode registry is data-driven:
each entry has a key, display name, one-line description, card icon, and an
"auto-climber applies" flag — adding a mode must require only a registry
entry plus generator logic, no UI wiring.

### 5.2 Fling (endless, default)

- One-screen-wide shaft (9.6 m), open-topped; floor and 1000 m side walls;
  no ceiling. Starts hanging from one apple at (4.8, 8.5).
- Pegs generate ahead of the camera as the player climbs: dense at first
  (mostly pairs), thinning over the first 60 m of climb; per peg the type
  roll is 15% wood, 9% wind, 76% apple; vertical step grows from ~1.2–2 m
  to ~3.4–5 m at full sparseness.
- After the **first launch**, a thorn floor rises forever at 0.5 m/s — no
  camping. Touching it kills.
- Score: apples collected; **height** in metres (start hang point = 0) is
  the headline number with a persistent local best.
- Unused apples stay forever (catchable on the way down).
- An optional **Auto** toggle runs an AI climber (§5.4).

### 5.3 Fly (endless)

A wall-climbing gauntlet through spike rows, flown with wind puffs:

- Shaft is 3 screens wide with half-screen-thick side walls (so the camera
  never clamps and the character stays centred); horizontal camera follow.
  Starts on a neutral wood ledge (no score) centred in the shaft.
- **Warm-up**: first 22 m is blue (wind) coins only, spaced 2 m, no danger.
- **Danger rows**: after warm-up, rows of deadly spike blocks with one gap
  to thread. Difficulty ramps linearly over 90 m: gap narrows 3.2→2.2 m,
  row spacing 6 m + 0–2 m random, tightening by 0.6 m at max. The gap hugs
  a wall or (45% chance) floats mid-shaft. Some rows (12% ramping to 42%)
  have one block sliding toward the gap, sweeping 60% of the gap width
  (never sealing it). A trail of 5 coins runs up each gap (spacing 0.85 m);
  the middle one is red 55% of the time; 18% of rows also drop a lone red
  in the open as a detour.
- **Enemies** from 25 m past warm-up: ghosts drift in through the walls
  (6% per row ramping to 16%, max 2 alive); thorn-ball sentries sweep the
  shaft width below a row (10% ramping to 25%, kinematic patrol).
- Off-screen content (a screen + 8 m below the view) is culled so a long
  climb never grows without bound.
- Red coins score; the HUD counts them into the same apple tally.

### 5.4 Auto-climber (Fling only)

A visible "Auto" toggle plays Fling by itself, and cancels itself when
stuck. Behaviour contract: on each rest, wait ~0.8 s, then sweep launch
angle (88 steps across the upward arc) × tension (7 steps), simulating each
shot with the *same* integration as the physics (gravity + air drag Euler at
60 Hz, 240 ticks), rejecting arcs that clip walls or the rising thorns, and
take the one catching the best target (highest peg, wind apples worth a
bonus detour — bigger when puff stock ≤ 3). If nothing is reachable but
puffs remain, launch straight up at full stretch and steer mid-air: every 6
ticks (throttled), if the current arc catches nothing, spend one puff on the
best direction found by the same sweep. The pull-back animates in (~0.57 s,
ease-out) then holds briefly and releases — it looks like a player.
Grounded with no reachable target: puff toward one, or straight up to buy
time when the thorns are closing in. Nothing left → toggle itself off.

### 5.5 Levels mode

Ceiling + floor + side walls enclose the level. The character starts
attached to the first peg (which counts as lit). Win = reach the exit
(§3.14). Sources of levels: campaign (server-shipped), community
(server-published), yours (local). Playing marks local + server progress
(§8.2, §9.4).

---

## 6. Frontend application shell and UI

### 6.1 Views

One persistent top app bar over a swappable view area. Views: **home**,
**play**, **levels** (browser), **modes** (continuous selector), **watch**,
**settings**. The bar: Back arrow (hidden on home; from Play it returns to
the selector you launched from — level browser or continuous selector — or
back to the editor when playtesting), a centre label (level/mode name) plus
the live tally, play-only actions (wide view toggle, Auto, Restart), and an
always-present fullscreen toggle. The simulation pauses (world stays warm)
whenever neither Play nor Watch is visible. Escape backs out of overlay-ish
views; R restarts.

HUD tallies in the bar: levels — "Level i/n · 🍎 got/total" (a globe icon
for community levels, TEST while playtesting); endless — "🍎 n · Height h m
· Best b m".

### 6.2 Home

Brand block (axolotl mark, title, tag "Sling, climb, and don't let go."),
three big mode cards (Continuous / Levels / Watch replays), a footer row
(Make a level, Settings), best-climb stat, and a crawlable "fine print"
about section (what it is, how to play, modes) — the page's only real SEO
text. Full Open Graph / Twitter-card / JSON-LD VideoGame metadata.

### 6.3 Level browser

One shared browser component used by both the main menu and the editor's
"Load a level" importer. Four source tabs: **Campaign**, **Featured**,
**Community**, **Yours**; community/featured get sort chips: Recent, Most
played, Top rated, Most beaten, Hardest. Cards show title, creator, votes,
plays, win rate, failures; player-progress badges: ★ (all points) /
✓ (beaten) / "played" (tried); "Now" marks the loaded level; your levels
show Draft/Published. Community fetches are token-cancelled on tab switches;
while loading, the old cards dim rather than blink away (a "Loading…"
message only appears if genuinely slow, >350 ms). Empty/error states have
friendly copy. For admins, community cards grow a feature/unfeature ✦
toggle and a confirm-guarded moderation takedown (unpublish) button.

Picking a community card fetches the full level and plays it "in place"
(stats land on the server level id); the browsed list is snapshotted so the
win screen's "Next level" walks it, with both neighbours' full JSON
prefetched in the background.

### 6.4 Win/death overlay

A full-pane frosted card over the frozen scene (never revealed until the
~1 s outro beat has played; the sim also fully stops ~4 s after the end
screen settles, for battery/perf). Win: title ("Level N complete", "Perfect!"
prefix on a star, campaign-complete and beaten-all-yours variants),
subtitle (level name · by creator), stat tiles (points, shots, winds,
time), primary actions (Next level / Try again / Publish level), secondary
actions (Watch replay, Share video, Share level, Levels, Edit level), a
"video ready" row after an export, and an Upvote row (community levels
only, one vote per account, idempotent). Death: short message + Try again.
Buttons shown strictly per context (e.g. Publish only on beating your own
unpublished draft; Share level only for server-published levels — it copies/
shares a `?level=<id>` deep link).

**Next-level slide**: from the win screen the whole pane can be pulled away
shorts-style (wheel / vertical drag / arrow keys) to slide the queue's
neighbouring level in. The outgoing frame is frozen to a snapshot canvas;
the incoming level is staged *for real* on the live canvas behind an opaque
"peek" cover (level name), held frozen on its first frame until the slide
lands. Cancelled drags restage the won level and restore the win card with
its replay intact. Commit threshold: a flick (>48 px within 600 ms) or 25%
of the pane height.

### 6.5 Settings

Sound mute toggle, profile (see below), and — admin only — a Statistics
modal (§8.3 client side).

**Profile modal**: shows the current public name; "Roll" generates
candidate names client-side from the same curated word lists the server
validates against (Adjective+Noun+Number, e.g. SwiftAxolotl42); "Use this
name" saves (server enforces validity + uniqueness; "taken" is a friendly
retry). Below: your secret ID with Copy, and a paste-to-switch-account
field (rolls back safely if the server is unreachable).

### 6.6 Desktop wide view

A toggle (only on screens ≥700×500) makes the canvas fill the entire area
under the bar; the backing store is resized so world scale is unchanged —
you *see more*, nothing gets bigger. The camera anchors the horizontal
centre and bottom edge through the size change so toggling reveals the
world around the current framing. Frosted-glass blur on the end screen is
disabled in wide view (measured: 100–300 ms per repaint at fullscreen area).

### 6.7 Input summary

Pointer events unify mouse/touch/pen. Drag = aim; tap in flight = puff;
two-finger drag / right-drag = camera peek; R = restart; arrows/WASD =
keyboard puffs; Escape = back. Mode transitions (replay start/end, designer
open) clear all tracked touches so gestures never leak across modes. The
context menu is suppressed on the canvas.

### 6.8 Theming

All chrome derives from ~6 seed colours expanded into a full ramp via CSS
`color-mix` design tokens (backgrounds, surfaces, lines, accent green, info
blue, danger red, scrims), plus shape/elevation/button/container token
groups. Dark, slate-blue aesthetic. Focus-visible outlines for keyboard
users; `prefers-reduced-motion` respected on overlay animation; aria-labels
on icon buttons and cards.

---

## 7. Deterministic replay stack

### 7.1 Recording

In levels mode, every attempt records: a **snapshot** of the entire tuning
table (all §3.16 values incl. material overrides), an **event list**, and
the **end tick**. Events are the human inputs only — grab, aim-move,
cancel, release (each with world coordinates), puff (with direction point
and strength multiplier) — each stamped with the tick count at DOM-event
time. Win or death freezes the recording; a fresh attempt discards the
previous one (the end screen's replay is always the run just shown).

### 7.2 Playback

Playback restores the tuning snapshot (including per-material physics,
which must be re-baked into colliders before the world builds), resets the
level, and injects each event just before the tick that increments past its
stamp. Same build + same level ⇒ the physics re-simulates exactly. Input is
locked during playback; a REPLAY badge floats over the canvas and clicking
it (or R) bails out. If the sim sails >120 ticks past the recorded end
without finishing, it has diverged — bail to a friendly end screen.

### 7.3 Server replays

After every win **and death** in levels mode (not tests, not replays), the
client fire-and-forgets the recording to the server along with a **snapshot
of the level exactly as played** (levels get edited/deleted; a replay must
not care), title, points/total, time, star, won. The server may decline
(storage off / too big) — the client never surfaces this.

### 7.4 Watch feed

A shorts-style feed on the real engine (one canvas, one world — opening the
feed borrows the play canvas; closing restores the previous game state and
tuning exactly):

- **Vertical axis**: levels. The server's feed endpoint returns one card
  per level with ≥1 replay — featured levels first, then most recent replay
  activity — each carrying its **hero run** (best-run ordering: victories
  first, then starred, then fastest, newest tiebreak). Cards autoplay their
  hero; further pages append as the viewer nears the end of the loaded
  window (deduplicated; window wraps around).
- **Horizontal axis**: runs of the current level, best-first (fetched
  lazily on first sideways step; ← → keys, h/l, small arrows, or a
  horizontal drag ≥48 px).
- Gestures: wheel steps (one per flick, 450 ms debounce), vertical drag with
  live pane-follow, arrows on screen and keyboard (↑↓/j/k). The incoming
  replay is staged behind an opaque peek card that uncovers the moment it's
  loaded; the sim holds on its first frame until the slide lands. Cancelled
  drags restage the outgoing run (deterministic playback can't resume
  mid-run — it restarts).
- Overlay info: level title, "Play this level" button (drops the viewer
  into that level for real — campaign replays map to the shipped level so
  progress works; anything else plays the embedded snapshot), creator/run
  count byline, player name + run x/y, chips (points, ★, won/wiped out),
  and a progress hairline driven by sim ticks (not wall time).
- A finished run loops in place after a 1.6 s beat; end screens are fully
  suppressed while watching. Broken/unfetchable records are dropped and the
  feed rolls on. Empty feed / offline get friendly copy.

### 7.5 Video export ("Share video")

An **offline render**, not a screen capture, available only where
WebCodecs + OfflineAudioContext exist. The replay is stepped tick-by-tick
as fast as the machine allows; each tick renders one canvas frame,
composited into a 9:16 short-form frame (black title band with the game
title, game render below) and encoded at exactly tick/60 s — perfectly
smooth 60 fps regardless of machine performance. Audio: the sfx synth is
retargeted at an offline audio context whose clock reads the tick counter,
so every chime lands sample-accurately. Encode ladder: 3× render
(1440×2400 in 1440×2560) at ~22 Mbps H.264 high/main level 5.1 or VP9,
falling back to 2.25× (1080×1920) at ~16 Mbps level 4.2; sparse keyframes
(every 300 frames); mono AAC (fallback Opus) at 96 kbps; muxed to an
in-memory MP4. During the render the play canvas shows the run
fast-forwarding under a blinking RENDERING badge with % progress (badge
click cancels). Result: OS share sheet where files can be shared, else a
download ("axolotl-run.mp4"). Leaving the play view aborts an export.

### 7.6 Replay wall (stress test)

A separate page tiles 20 iframes of the app in `?wall=1` mode: chromeless,
input-disabled, each autoplaying random server replays forever (tiles
desynced at boot), with an aggregate FPS meter — a deliberate 20-worlds
load test.

---

## 8. Level editor ("Make a level")

A fullscreen desktop-style designer with its own canvas, right-hand menu,
and context menu. Opening always resumes the in-progress draft (in-memory,
mirrored to localStorage) — playing other levels never clobbers your work;
loading a different level is an explicit act via the importer.

### 8.1 Canvas and tools

- Pan (right-drag / WASD), zoom (scroll), grid snap (0.2 m, toggleable),
  box-select on empty drag, multi-select, drag-move, undo/redo (debounced
  history, 60 steps).
- Level properties: name, width/height (9.6–96 m), biome.
- Create: polygon, ball, apple, wood peg, wind apple, enemy ball, red coin,
  wind coin, portal pair, (admin only) text label.
- Material palette (the §4.2 table) applies to new and selected shapes.
- Selection properties by kind: body type (static/dynamic/kinematic);
  enemy kind (passive/ghost/rolly/jumper) + radius; ball radius; gate cost;
  spinner pin (draggable ⊙ axle, anywhere, even outside the shape), motor
  on/off + speed, attachment arm (draggable ◎ on the shape) + its motor;
  peg type + static/kinematic; coin type + static/kinematic; text body +
  size; patrol speed, loop toggle, draggable ◆ waypoint handles, add
  waypoint.
- Context menu (right-click): everything contextual — add/remove vertices,
  duplicate, delete, flip H/V (H/V keys), rotate 45° (R), body/type
  switches, patrol waypoints, remove pin/arm, "make this the start" for
  pegs, add-object-here entries on empty space.
- The first peg is the start; every level needs a start peg and an exit.

### 8.2 Test, save, publish

- **Test level** plays the current (unsaved) draft immediately; the win/
  death screen offers one-click "Edit level" back into the editor; the app
  bar's Back also returns to the editor.
- **Save** persists to the local list (keyed by name) *and* syncs to the
  server as a draft (creating it the first time and remembering the server
  id; offline saves retry on the next save). A fresh save marks the level
  un-beaten — it must be re-won before (re)publishing.
- **Publish** requires, in order: saved to the server, a valid word-bank
  name (§9.3 — the name-builder modal opens right there if needed), and
  **you have beaten this level** (client-enforced honesty gate). Publishing
  from the win screen (after beating your own draft) follows the same path.
  New drafts open pre-named with three random bank words.
- Editor importer: the shared level browser (Campaign / Community / Yours)
  loads any level into the canvas as a starting point.

### 8.3 Naming: the word-bank name builder

Level titles are **not free text**. A title is exactly three words from a
server-owned word bank (~140 words in five groups: Describing / Doing /
Creatures / Places / Things), any order, repeats allowed. The picker
renders whatever the server serves (cached in localStorage for flaky
connections; with no bank ever seen, naming — and thus publishing — is
unavailable). UI: three slots, click a slot to re-aim it, word chips by
category, search filter, 🎲 random, existing names come back pre-selected.
Admins are exempt: they may name levels freely (≤60 chars).

### 8.4 Tutorial text

Text labels inside levels are an **admin-only** feature end-to-end: the
editor shows the tool only to the admin; the server silently strips `texts`
from non-admin saves (the level itself is always accepted) and clamps admin
labels (≤24 labels, ≤300 chars each, size clamped 0.2–3 m).

---

## 9. Backend API

Python + SQLite (WAL mode, busy timeout, foreign keys on; synchronous
NORMAL). All endpoints JSON. CORS open (tighten to the game origin in
production). Interactive docs at `/docs` in dev. No sessions, no passwords:
**the `secret_id` a client sends in a body/path is the account** (get-or-
create on first touch).

### 9.1 Storage layers

1. **Game levels** — the shipped campaign: one JSON file per level on disk
   (`game_levels/<slug>.json`), read-only to the API (a separate offline
   tool writes them). Document shape: `{title, order, updated_at?,
   level_data}`; slug = filename. Served from an in-process cache keyed on
   a stat() snapshot of the directory so offline edits appear without
   restart. Slugs validated `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤64 chars
   (filesystem/traversal safety).
2. **User levels** — community submissions in SQLite.
3. **Interactions** — append-only telemetry of every load/death/reset/
   complete.
4. **Replays** — append-only finished-attempt recordings.

### 9.2 Data model (SQLite)

- `users(id, secret_id UNIQUE, public_name, created_at)`
- `levels(id, level_id UNIQUE, creator_id→users, title, level_data JSON,
  published 0/1 default 0, featured 0/1, votes counter, created_at,
  updated_at)` — `level_id` is an 8-char lowercase-alphanumeric public id,
  collision-checked. `votes` is a denormalised counter; `level_votes` is
  the source of truth (rebuilt at boot).
- `level_votes(user_id, level_id, created_at, PK(user_id, level_id))` —
  one thumbs-up per player per level by construction.
- `interactions(id, user_id, level_id, level_type, event, time_ms, star,
  stats JSON, created_at)` — level_type ∈ {game, user}; event ∈ {load,
  death, reset, complete}. `star` is denormalised at insert time: a
  complete whose stats carry `apples ≥ apples_total > 0`.
- `level_stats(level_id, level_type, deaths, resets, completes, stars,
  timed_completes, sum_time_ms, best_time_ms, PK(level_id, level_type))` —
  a read model bumped in the **same transaction** as each interaction
  insert, so browsing/sorting never aggregates the ever-growing history.
  One-time backfill from history when first created.
- `user_progress(user_id, level_id, level_type, plays, completes, stars,
  best_time_ms, last_played_at, PK all three)` — per-player read model,
  same-transaction upserts, one-time backfill.
- `replays(id, user_id, level_id, level_type, title, level_data JSON,
  replay JSON, points, points_total, time_ms, star, won, created_at)` —
  each row self-contained (embeds the level as played).
- Indexes on: votes by level; levels by creator/created/published;
  interactions by (level,type), event, created, user; replays by id desc
  and (level,type).
- Schema migrations: additive `ALTER TABLE ... ADD COLUMN` guards at boot
  so older databases upgrade in place.

### 9.3 Validation rules (server-owned)

- **Public names**: Adjective+Noun+Number(1–999), from two curated lists
  (~22 adjectives like Swift/Cosmic/Plucky, ~22 nouns like Axolotl/Newt/
  Wren). No free text, uniqueness enforced on rename. The client generates
  candidates from the same lists.
- **Level titles**: exactly 3 space-separated words from the word bank
  (served by `GET /word-bank` as `{categories, words:3}` — the picker and
  the validator share one list by construction), repeats allowed. Empty
  title = legal "unnamed draft". Admin titles are free text ≤60 chars.
  Publishing hard-requires a valid title.
- **Interactions**: unknown event/level_type/empty id → 400. Out-of-range
  telemetry (`time_ms` outside 0–24 h, stats blob >2000 bytes serialized)
  is **dropped, not 400d** — tracking is fire-and-forget; a bad field must
  never lose the event.
- **Replays**: must carry events (list), endTick (int), snapshot (dict);
  level_type valid; blobs ≤400 KB each (replay and level snapshot) else a
  soft `{stored:false}`; title trimmed to 80; times/points clamped. A
  `STORE_REPLAYS=0` env switch turns ingestion off softly (reads stay).

### 9.4 Endpoints

Users:
- `POST /users` {secret_id} → get-or-create; returns public_name,
  created_at, is_admin (display hint only — every privileged route
  re-checks server-side).
- `PUT /users/name` {secret_id, public_name} → validated, unique.
- `GET /users/{secret_id}/levels` → own submissions + per-level stats.
- `GET /users/{secret_id}/votes` → level_ids this account upvoted.
- `GET /users/{secret_id}/progress` → per-level plays/completes/stars/
  best_time (the browser's ✓/★ marks, synced cross-device).
- `GET /stats/{secret_id}` → paginated personal interaction history.

Game levels (read-only):
- `GET /game-levels` → `{levels:[{slug,title,order,updated_at}]}` ordered
  by order then slug; `?full=true` adds level_data (the client fetches full
  at boot).
- `GET /game-levels/{slug}` → the full document.

User levels:
- `POST /levels` {secret_id, title?, level_data} → creates a **draft**
  (published=0); title optional but validated if present; returns level_id.
- `PUT /levels/{level_id}` → creator-only re-save; an omitted title keeps
  the stored one (so data-only saves of legacy-named levels don't fail);
  leaves published untouched.
- `POST /levels/{level_id}/publish` {secret_id, title?} → creator-only;
  the hard title gate; may name-and-publish in one step. (The "must win
  first" rule is client-side.)
- `POST /levels/{level_id}/unpublish` — **admin-only** moderation takedown:
  back to draft *and* unfeatured; the creator keeps the draft.
- `POST /levels/{level_id}/feature` {featured} — admin-only curation for
  the Featured tab (featuring a draft just pre-stages it; only published
  levels show publicly).
- `POST /levels/{level_id}/vote` {vote} → published-only; idempotent both
  ways; counter moves only when a row actually appears/disappears, all in
  one transaction.
- `GET /levels?sort=new|played|completed|hardest|top&limit&offset&featured`
  → published levels + aggregates (deaths, resets, completes, stars,
  failures, plays, win_rate, votes, creator_name). "hardest" = lowest win
  rate among levels with ≥3 plays, unplayed sink; "top" = votes then plays.
  Sorting/pagination in SQL over the read model (a page costs O(page)).
- `GET /levels/{level_id}` → full level + stats. `DELETE` → creator only
  (also clears its votes).

Interactions:
- `POST /interactions` {secret_id, level_id, level_type, event, time_ms?,
  stats?} → appends + bumps both read models in one transaction ('load'
  logs but doesn't count as an outcome). Every attempt ends in exactly one
  outcome: death, reset, or complete; plays = their sum.
- `GET /levels/{level_id}/stats?level_type=` → the aggregate block.

Replays:
- `POST /replays` → §9.3.
- `GET /replays?won&level_id&level_type&sort=new|best&limit&offset` →
  metadata only (blobs excluded). "best" ordering: won desc, star desc,
  has-time first, fastest, newest.
- `GET /feed?limit&offset` → the Watch feed cards (§7.4): one card per
  level with replays — window functions pick each level's hero run and
  count — featured first (live-joined for user levels; deleted levels
  still appear via their snapshots, just without live title/creator), then
  by latest replay.
- `GET /replays/{id}` → the full record (level snapshot + replay blob).

Admin:
- `GET /admin/{secret_id}/stats` → dashboard: users total/new-7d/active-7d;
  levels total/published/featured/new-7d; interactions totals + by-event +
  7d; replay totals + storing flag; top 10 most-played levels; top 10 most
  active players. Everything reads counters/indexed columns only.

Misc: `GET /` health message; `GET /word-bank`.

### 9.5 Admin model

One privileged account: the one whose `secret_id` equals the `ADMIN_SECRET`
environment value (constant-time compare; unset ⇒ **no admin exists**,
nothing falls open). Admin powers: feature/unfeature, unpublish (takedown),
free-text level names, tutorial text, stats dashboard, and a configured
display name (`ADMIN_NAME`) on first account creation. Unauthorized access
gets the same generic 403 as anything else — no hint an admin exists. The
client only uses `is_admin` to decide which buttons to render.

### 9.6 Rate limiting

Every endpoint is unauthenticated, so the app carries its own in-process,
per-IP token bucket (no external deps): writes (POST/PUT/DELETE) 120/min,
reads 300/min per IP, env-tunable, 0 disables; over-limit → 429 (the
client's fire-and-forget calls swallow these). `TRUST_PROXY=1` makes the
client IP come from the first `X-Forwarded-For` hop — **required behind a
reverse proxy** (else all players share one bucket), forbidden when
directly exposed (the header is attacker-controlled). Bucket map is pruned
in bulk past 20 000 entries (address-rotating flood cap). Refill math runs
on the event loop with no awaits between read and write, so no lock.

### 9.7 API tests

A self-contained test script runs the full surface against a throwaway
temp DB + temp game-levels dir (no server needed — in-process test client):
user creation/rename validation, draft/publish/title gates, votes'
idempotency, interaction outcomes + read models, replay ingestion caps,
feed shape, admin auth (privileged routes 403 without the secret), rate
limiter behaviour.

---

## 10. Client↔server identity & progress details

- The secret id is created on first visit (UUID), stored in localStorage
  (private-mode failures tolerated).
- Local progress store (played/✓/★/best-time per level) is keyed
  `type:id` using the **same refs tracking logs under**: campaign levels
  by server slug; endless modes as `game`-type ids `endless-fling` /
  `endless-fly`; local customs as `custom-<slugified-name>` (`user` type);
  community plays by server level_id (`user` type). Server progress merges
  in at boot: counts by max, star/best-time keep the better — a second
  device never loses marks.
- Local custom-level records carry API bookkeeping alongside pure level
  data: server id, published flag, beaten flag. "Beaten" resets on every
  save. Cleaning for upload strips the bookkeeping. A tested draft is
  matched back to its saved record by a content signature that ignores the
  bookkeeping.
- Community deep links: `?level=<id>` in the URL plays that level directly
  (best-effort; dead links leave the visitor on Home). While a community
  level is loaded the address bar carries the link (replaceState — history
  unpolluted).

---

## 11. Audio

Synthesised at runtime; no audio assets. A lazily created AudioContext
(first gesture), a mute toggle, and a small named table of one-shots, all
built from oscillator sweeps and filtered noise:

- launch (triangle 220→540 Hz, 0.18 s) · attach (sine 500→330) · light-up
  (sine 660→990) · ground (240→170) · slip (triangle 430→180) · dud
  (square 140→80, quiet) · warp (300→900) · coin (triangle 880→1320) ·
  win jingle (C5-E5-G5-C6 sines, staggered 0.11 s) · puff (pink noise
  through a swept bandpass, 1.1 s swell) · gate shatter (two-note downward
  chime + a low-pass noise puff).

Every sound schedules against an abstract target {context, destination,
clock} so the video exporter can swap in an offline context with a
tick-based clock (§7.5). Mute silences live playback but never the export.

---

## 12. Deployment & operations

- **Single Docker image**: stage 1 builds the frontend (Node); stage 2 is
  Python + the API + the built static files + the campaign JSON.
  Env: DATABASE_NAME=/app/data/slang.db, PORT=5005 by default.
- **docker-compose**: host networking, restart unless-stopped,
  TRUST_PROXY=1, ADMIN_SECRET/ADMIN_NAME from an env file, and the SQLite
  file bind-mounted from `./data` on the host (survives rebuilds; easy to
  back up). A host reverse proxy (nginx) fronts the port and must pass
  `X-Forwarded-For`.
- Dev: `uvicorn`-style local API on :8000, frontend dev server proxying
  `/api`, API target overridable by env var.
- Scaling posture (documented, not built): single process + SQLite is the
  launch design; the read models (level_stats, user_progress, denormalised
  votes) exist specifically so the append-only tables can grow without
  slowing the hot paths; a feed read model is the named next step.

---

## 13. Non-functional requirements

- **Performance**: 60 fps on mid-range phones. Named techniques that are
  part of the spec: pre-rendered sprites for anything numerous (coins bake
  a 48-frame spin loop); one-time texture rasterisation + per-frame stamps
  for all fixed geometry; the end-screen sim freeze; no backdrop blur at
  fullscreen sizes; off-screen culling in Fly; DPR capped at 2.
- **Determinism**: §3.1's purity contract is load-bearing for replays,
  video export, and the wall. Any new mechanic must be a pure function of
  sim state + tick (or add replay events).
- **Resilience**: all game→server traffic best-effort; UI never blocks on
  the network; every fetch that can race a navigation is token-cancelled.
- **Safety/abuse**: no free text anywhere public (names and titles are
  word-bank constructed); level geometry is the one user-content risk and
  has the admin takedown lever; rate limiting per §9.6; secret ids never
  appear in public payloads.
- **Accessibility**: aria-labels on interactive cards/icon buttons,
  focus-visible rings, reduced-motion support, keyboard play (puffs,
  restart, feed navigation), semantic fallback text for no-JS crawlers.

---

## 14. Acceptance walkthrough (happy paths)

1. First visit → Home. Play **Fling**: drag anywhere, release, climb;
   after the first launch thorns rise; die → death card with height/best;
   Climb again.
2. **Levels → Campaign → level 1**: collect all apples, reach the door →
   "Perfect! Level 1 complete" with ★ stats; pull the card upward → the
   next level slides in already playing.
3. **Make a level**: draw a platform, add apples + exit, Test, win → Edit
   level → Save → beat it in Test → Publish → pick three words → it
   appears under Community for a second account, which plays it, sees the
   creator's name, beats it, and upvotes once.
4. **Watch replays**: the feed autoplays hero runs; wheel/drag moves
   between levels, sideways between runs; "Play this level" drops into it.
5. Win any level → **Watch replay** replays your exact run → **Share
   video** renders a 60 fps 9:16 MP4 with synced audio → share sheet.
6. Set `ADMIN_SECRET`, paste it as your ID in Settings → profile: a ✦ and
   takedown control appear on community cards; Statistics opens; text
   labels appear in the editor.
