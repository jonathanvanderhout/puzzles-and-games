# Spinner

Hold **D** or **A** (on a phone: the right or left half of the screen) and
everything you control moves together: spinners turn, flippers swing, blocks
slide along their dotted routes, conveyors run. Get the ball into the blue
goal.

A new official level comes out every day. Only attempts count, never time.

```
npm install
python3 -m venv api/venv && api/venv/bin/pip install -r api/requirements.txt pytest httpx
npm run dev        # API (port 5181, api/dev.db) + Vite, with level-file editing
npm run check      # validate and solve every scheduled level
npm run test:api   # server tests
npm run build      # frontend into dist/
docker compose up -d --build   # production: one container on port 5007
```

## Scoring

- **An attempt** starts when the player taps, clicks, or presses Space, Enter,
  A or D on the ready screen. Losing the ball, restarting or leaving mid-run
  all end it as a failure. After a lost ball the level waits for the next
  tap, so the player is ready before it starts.
- **Days run on New York time** (Eastern, with daylight saving). Attempt
  counts start again at midnight there.
- **Stars** come from your best day on each official level: beaten on the
  1st attempt that day = ★★★, within 5 = ★★, otherwise ★. Improving a level
  later adds only the difference, so each level is worth at most 3 stars.
- **Hearts**: community levels earn no stars. A player who has beaten a
  community level can heart it, and its creator collects the hearts.
- **Players** are a random secret key stored in the browser, created by one
  request to the server. There are no accounts. The server logs every
  attempt, so You → history shows each one, with a replay of each attempt
  that has an input recording.
- **Challenge links**: every win gets a code. Share text looks like
  `Spinner #12 ★★☆ … <origin>/?c=<code>`, and opening the link plays that
  level with the sharer's result shown.
- **Marbles**: the first win of an official level on a day drops a marble.
  The server rolls a rarity (common 56%, uncommon 27%, rare 12%, epic 4.5%,
  legendary 0.5%; a first-try win shifts the odds to 30 / 34 / 22 / 11 / 3,
  `DROP_ODDS` in `api/main.py`) and a seed. `src/marbles.js` grows the design
  from those two, so the server stores no art. Rarity sets the pattern:
  common has one quiet pattern, legendary has marbled veins and its own
  palettes. Owners can recolour a marble's colours from fixed swatches, but
  the pattern stays. Your chosen marble rolls in play and editor tests, and
  shows on challenge replays (each winning attempt keeps the marble it was
  played with) and next to your name on community levels. Everyone starts
  with the conker.

## Making levels

Open **Make**. The editor always resumes your draft, and loading something
else (Open…, New, Edit) can be undone with Ctrl+Z.

- **Pieces** (the palette, keys 1–9):
  - controlled by A/D: spinner (bar, one arm, cross, triangle or cup), flipper,
    block, conveyor
  - fixed: ramp (normal, ice or rubber), spring, bumper
  - moved by the ball: seesaw, flap (one-way), pendulum
  - zones: wind, hazard (touching it loses the ball)
- **Speeds** are named steps (½×, 1×, 1½×, 2×), the same for every
  controlled piece. **The goal** can also move along a route.
- **Shape**: drag the handles. For a ramp, conveyor or spring, dragging one
  end leaves the other where it is. Spinners and seesaws stretch about their
  pivot. Blocks, wind and hazards have two corner handles, each resizing with
  the opposite corner held still. *Free corners* turns a block into any
  four-sided shape: each of its four corner handles then moves on its own
  (concave is fine; a drag that would make edges cross is ignored), and
  *Make rectangle* turns it back into the box that fits. For a route
  they are the gold waypoints, plus a diamond for where the piece
  starts. A flipper has a solid arm where it starts and a faint arm at its
  other stop; its swing can be anything from 15° to 350°. *Add bend* adds a
  waypoint, and *Loop* makes a route a circuit.
- **Flippers**: *Controls* is A / D (D swings it to its D stop, A swings it
  back, and it stays where you leave it) or Hold A / Hold D (it rests at its
  A stop, swings out while that key is held, and springs back 1.5× faster
  when it's let go). Drag the solid arm to where it rests and the faint arm
  round the way it should swing: the direction follows your drag (*Swings*
  shows it, and can flip it). A new flipper is a left-hand pinball flipper:
  resting down-right, swinging up.
- **Materials**: ramps, spinners, flippers, blocks, seesaws and flaps have a
  *Material*. Normal leaves the piece as it was. Ice has no grip, so the ball
  slides. Moss slows a ball rolling across it (it keeps 96.5% of its speed
  each tick it touches) and soaks up bounce. Rubber bounces; Springy keeps
  almost all its speed. Each shows as a mark along the piece: a blue streak,
  green tufts, a dark line, a zigzag. Defined once, in MATERIALS in
  `src/pieces/common.js`; moss's slowing is in `src/sim.js`.
- **Mirroring**: H mirrors the selection (a flipper also reverses its
  swing). Shift+H (*Mirrored copy*) adds a mirror image beside it, facing it.
- **Several pieces at once**: Shift+click adds or removes a piece, and
  Shift+drag on empty space draws a box around pieces (Ctrl+A takes
  everything). Drag any selected piece to move them all; Ctrl+D duplicates,
  H mirrors them as a group, Shift+H adds a mirrored copy, arrows nudge and
  Del deletes. A plain click on one of them selects just that one.
- **The view**: drag empty space to pan (or middle-drag, or Space+drag
  anywhere). Use the wheel, a pinch or +/- to zoom, and F (*Fit view*) to
  show the whole level.
- **Boundary**: the dashed outline is the level's edge. The ball is lost
  past the left, right or bottom; the top is open. Drag the white tabs to
  resize it (in steps of 50, or freely with Alt). Dragging the left or top
  edge grows the level on that side without moving its contents on screen.
  New levels start at 2000 × 1200; the limits are 400 × 300 to 6000 × 4000.
  In play, the camera shows about 900 × 460 at a time and follows the ball.
- **Colours say what a piece does**. The palette was measured from a photo
  of the Niagara Escarpment in October: maple red turns on A/D, leaf gold
  slides on A/D, plum bounces, conifer olive is pushed by the ball, deep
  crimson loses the ball, and the goal is Lake Ontario blue with an ivory
  edge. Pieces are lit from the upper left and have a thin ivory outline so
  they read against the foliage (no glows); see `COL` in
  `src/pieces/common.js`.
- **Camera zoom** (players): the button in the play bar, or Z, steps the
  camera between Close (the follow camera), Wide and Whole level (with a thin
  margin). It eases between steps and is remembered on the device. A step
  that would show nearly all of the level (needing at most a 20% zoom-out to
  fit) shows all of it instead, so the camera never slices a thin strip off
  a level; `zoomScale` in `src/render.js`. The "What players see first"
  outlines use the same rule.
- **Testing** looks like playing: the panel goes away and the board fills
  the screen under the bar, with the camera button. Esc or Edit returns.
- **Speeds**: everything driven by A/D has the same speed steps: Slow (½×),
  Normal, Fast (1½×), 2×, 3× and 4×. A level with anything faster than 2×
  gets extra physics steps per tick (`substepsFor` in `src/core.js`), so a
  4× spinner's tip still can't jump past the ball; levels with nothing faster
  than 2× play exactly as before.
- **What players see first**: under Level, pick Desktop, Small laptop, Phone
  or Phone sideways to outline what the play camera shows at the start on
  that screen (the same framing code play uses, centred on the ball). The
  note under it says whether the whole level fits, in which case the camera
  never moves, or the camera will follow the ball.
- **Scenery**: every level is a place along the escarpment at a time of
  day, drawn procedurally by `src/scenery.js`. The places are Dundas Peak
  (a limestone ledge), The Falls (a gorge with falls), Cootes Paradise
  (marsh), King's Forest (deep wood), Lakeshore (lake and city), Bruce Trail
  (a branch over the trail) and Old Town (an abstract little town). Any of
  them can be Morning, Afternoon, Golden hour or Dusk; at dusk the town's
  windows light up. The thumbnail and the play view draw the same scene.
  Pick the place and time under **Scenery** in the editor; **Shuffle** gives
  another view of the place (a new seed). It's saved as
  `"scene": {"preset", "seed", "time"}` (time left out for afternoon); a
  level without one gets a scene from its name, and older place names are
  mapped onto the current ones. Limestone ledges and the Bruce Trail branch
  only appear where no piece is in the way, so moving a piece near an edge
  can make them come or go. Scenery never affects physics, proofs or "beaten".
- **Snap** is on by default (10 px grid, 15° angles). The **Snap** row in the
  Level panel changes it: 15°, 5°, 1° or free angles, and a 10, 5 or 1 px grid;
  the choice is remembered on this device. Hold **Alt** for free
  placement.
- **What you see is what plays**: the editor draws with the game's
  renderer. A spinner shows its sweep, a block both ends of its travel, and
  a flipper its arc.
- **Test** (T) plays the level on the same page; Esc returns to editing. A win
  marks this version as beaten and keeps the winning run as its proof.
- **Checks** run live (errors, warnings, notes). Click one to select the piece.
- **Find a solution** runs the solver in the background, and *Watch it* plays
  the run it found. It also warns if the level wins with no input, or by just
  holding one key.

### Saving and sharing

- **Save** (Ctrl+S) keeps the level in this browser (You → your levels).
- **Publish to community** needs a name, no errors, and a win in a test.
  Publishing again updates the level.
- **Copy link** puts the whole level in the URL (`#play=…`).
- **Official levels (dev only)**: under `npm run dev`, *Add to the daily
  schedule* writes `levels/<slug>.json` and appends it to the schedule. When
  you edit an official level, Save overwrites its file. In Archive, upcoming
  levels get *Edit* and ↑/↓. Released levels can't be moved, because that
  would change past days. While playing, **E** opens the current official
  level in the editor. Hand edits to the files show up without a reload.
- **Official levels on the live site (admins)**: set `ADMIN_IDS` on the
  server to your player id (shown on your You page; each browser or device
  is its own player, so list every one you use, comma-separated) and restart
  it. Admins get the same tools there: *Add to the daily schedule*, Save on
  an official level, and in Archive the upcoming levels with Edit, ↑/↓,
  *Make today's* (it takes today's slot, and today's level moves to
  tomorrow) and *Unschedule* (the file stays). Only admins see upcoming
  levels, and their attempts on them aren't recorded.

### Files

```
levels/schedule.json   {"start": "YYYY-MM-DD", "levels": [slug, ...]}: level n comes out on start + n-1 days
levels/<slug>.json     one level, one line per piece (clean diffs)
levels/proofs/<slug>.json  a winning run (written when you save a beaten level to the schedule)
levels/drafts/         levels kept out of the schedule (too fiddly as they stand)
```

The slug keys players' progress. You can rename the level inside its file,
but renaming the file orphans stars already earned on it.

On the live server the official levels are files under the data volume
(`./data/levels`, next to `spinner.db`). The image's `levels/` only seeds
that folder on the very first start, so rebuilding never overwrites what you
published from the site. That also means the repo's `levels/` and the live
set drift apart once you publish live: copy `./data/levels` back from the
server when you want them in git (and back it up with the db).
The backlog runs as far ahead as the schedule does: look at the last date
`npm run check` prints.

Coordinates are design pixels, and angles are in radians, clockwise. A
level's `size` is its boundary; a level without one is 900 × 460. Each piece kind lists its own fields in `src/pieces/<kind>.js`
(`norm`). `npm run check` fails if a scheduled level is missing, has an error,
wins without input, or can't be solved. A level with a proof that still
wins counts as solved without running the solver, which matters for long
levels: the solver gives up after 25 s of play. It prints each level's date and
solver effort, which is a rough guide to difficulty.

## Code

| file | |
| --- | --- |
| `src/core.js` | board, units, feel constants, speed steps |
| `src/pieces/*.js` | one module per piece kind: normalize, physics, draw, editor handles and props, checks (interface documented in `pieces/index.js`) |
| `src/level.js` | the level format: normalize, migration, checks, share links, file formatting |
| `src/sim.js` | deterministic Rapier sim: `step(dir)` per 60 Hz tick, in `SUBSTEPS` (core.js, 2) physics steps with kinematic pieces moved smoothly between them, so fast spinner tips do not tunnel. Changing it changes every level: re-run `npm run check` and refresh proofs |
| `src/solver.js` | beam-search solver over held inputs (also run in `solver.worker.js`) |
| `src/render.js` | the one renderer, the camera, editor overlays |
| `src/scenery.js` | the procedural escarpment behind each level: presets, cached land, live sky |
| `src/decor.js` | the page's edge art (branch, cedars, hills) and the occasional drifting margin leaf |
| `src/marbles.js` | marble designs from {rarity, seed, colors}, the matte marble drawer, swatches |
| `src/game.js` | play: attempt lifecycle, input, camera follow and peek, replays |
| `src/editor.js` | the editor, including in-place testing |
| `src/net.js` | player key, API calls, attempt logging |
| `src/store.js` | your levels (local), dev level-file writes |
| `src/main.js` | app shell and routing: Today, Archive, Community, You, Play |
| `api/main.py` | FastAPI + SQLite: players, schedule, attempts, stars, history, community, hearts, challenges, marbles |
| `api/serve.py` | production entry: `/api` plus the built frontend |
| `tools/levels-plugin.js` | dev-server endpoints that write `levels/` |
| `tools/check-levels.mjs` | `npm run check` |

The sim is a pure function of the level and one input per tick (-1, 0, 1).
That's why a replay is just a list of inputs, and why a run the solver finds
plays back exactly. Keep it that way: no clocks or randomness inside `step`.

The camera follows Slang's: on a small screen the board is shown at a fixed
zoom and the view follows the ball. Before an attempt starts, you can drag
to look around.
