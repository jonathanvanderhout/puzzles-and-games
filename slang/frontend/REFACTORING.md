# Frontend refactoring recommendations

_A review of the `slang` frontend focused on making the code more self-contained
so day-to-day iteration is simpler and lower-risk. Written 2026-07-05._

## TL;DR

- **Yes, the main file is too large.** `index.html` embeds a single **~2,386-line
  ES module** (lines 214–2600) that bundles ~14 unrelated concerns — physics,
  rendering, input, audio, networking, three separate pieces of UI, level data,
  and an auto-play AI — all sharing ~40 module-level mutable variables.
- The satellite files (`api.js`, `art.js`, `tree.js`, `designer.js`) are already
  reasonably self-contained. The main problem is (a) that inline monolith and
  (b) that every file talks to every other file through **bare browser globals**
  instead of explicit imports.
- The single highest-leverage change is **move the inline module into real
  `.js` modules and wire dependencies with `import`/`export`.** Everything else
  becomes easy once boundaries are explicit.
- `designer.js` already demonstrates the target pattern: one exported object,
  callbacks for talking back to the host. Copy that shape everywhere.

---

## Current shape

| File | Lines | Role | Self-contained? |
|------|-------|------|-----------------|
| `index.html` (inline module) | ~2,386 | The entire game | ❌ god-module |
| `public/designer.js` | 1,502 | Level editor | ✅ `window.Designer` + callbacks |
| `public/tree.js` | 663 | Tree/biome drawing | ⚠️ pure, but leaks globals |
| `public/art.js` | 567 | Sprite drawing | ⚠️ pure, but leaks bare globals |
| `public/api.js` | 294 | API client (`SlangAPI`) | ✅ single global object |

### How they currently connect

The four `public/*.js` files are loaded as **classic scripts** and communicate
through the global object:

- `art.js` leaks bare function declarations (`drawAxolotl`, `drawCoin`,
  `drawWindApple`, `drawPortalRing`, …) into global scope.
- `tree.js` assigns `window.Tree` and `window.BIOMES`.
- `api.js` assigns `window.SlangAPI`.
- `designer.js` assigns `window.Designer`.

The inline module then reads those globals implicitly. This works, but it means:

- **Dependencies are invisible.** Nothing states that rendering needs `art.js`;
  you find out at runtime when `drawCoin is not defined`.
- **No tooling leverage.** No tree-shaking, no per-module HMR, no import-graph
  navigation, weak editor "go to definition" across files.
- **Load-order fragility.** The scripts must appear in the right order in the
  HTML, enforced only by convention.
- **`art.js`/`tree.js` sit in `public/`,** so Vite copies them verbatim and
  never processes them — they don't benefit from the build at all.

---

## The core problem: the inline monolith

Everything below lives in one `<script type="module">`. Approximate spans:

| Concern | Lines (approx) | Size | Key symbols |
|---------|---------------:|------|-------------|
| Tunable params table | 227–271 | 45 | `PARAMS` |
| Built-in level data | 273–388 | 116 | `LEVELS` |
| Fly-mode tuning + world state + generation | 390–668 | 278 | `FLY`, `genPegsUpTo`, `genFlyUpTo`, ~40 `let`s |
| Interaction tracking / API glue | 669–781 | 112 | `trackEvent`, `apiPublishRecord`, `coreSig`, `cleanLevel` |
| Audio | 782–950 | 168 | `tone`, `playPuff`, `sfx`, `PUFF_PARAMS` |
| Input (pointer/pan/keyboard) | 951–1206 | 255 | `down`, `move`, `up`, `startPeek`, keyboard flying |
| Auto-climb AI | 1207–1272 | 65 | `autoThink` |
| Geometry + misc helpers | 1273–1527 | 254 | `pointInPoly`, `triangulate`, `distToSeg`, … |
| Main loop / physics step | 1528–1840 | 312 | `tick`, `collectCoins`, `frame`, `gameOver` |
| Rendering | 1841–2159 | 318 | `draw`, `drawFlySpike`, `drawBlock`, `drawVortex` |
| Tuning panel UI | 2160–2274 | 114 | `buildSliders`, `applyLive` |
| Level-browser modal UI | 2275–2474 | 199 | `cm*` functions |
| Designer wiring | 2475–2599 | 124 | `finalizeLevel`, `syncLevelToApi` |

Two things make this hard to iterate on:

1. **Blast radius.** Any change — retuning a slider, tweaking the coin art hook,
   adjusting the modal — means editing the same 2,400-line file, and a stray
   syntax error takes down the whole game.
2. **Shared mutable state.** The block around lines 390–530 declares ~40 free
   `let`s (`coins`, `spikes`, `pegs`, `camY`, `state`, `apples`, `puffs`,
   `world`, `trail`, `winds`, …) that nearly every section reads and writes.
   There's no boundary saying who owns what, so you can't move one concern out
   without untangling its state.

---

## Recommended target structure

Move the inline code into `frontend/src/` and let Vite bundle it. A pragmatic
layout that follows the existing seams:

```
frontend/
  index.html            # markup + a single <script type="module" src="/src/main.js">
  src/
    main.js             # bootstrap: build world, wire UI, start loop
    state.js            # the shared game state, in ONE place (see below)
    config/
      params.js         # PARAMS tuning table
    data/
      levels.js         # built-in LEVELS
    game/
      generate.js       # genPegsUpTo, genFlyUpTo, FLY tuning
      geometry.js       # pointInPoly, triangulate, distToSeg, polyCentroid … (pure)
      loop.js           # tick, collectCoins, frame, gameOver
      autoclimb.js      # autoThink
    render/
      draw.js           # draw, drawFlySpike, drawBlock, drawPolyBody, drawVortex
      art.js            # (moved from public/) sprite drawing — now exports functions
      tree.js           # (moved from public/) tree/biome drawing — now exports
    input/
      pointer.js        # down/move/up, peek/pan, keyboard flying
    audio/
      sfx.js            # tone, playPuff, PUFF_PARAMS, sfx, mute
    net/
      api.js            # (moved from public/) the SlangAPI client — now exports
      tracking.js       # trackEvent, coreSig, cleanLevel, syncLevelToApi
    ui/
      hud.js            # updateHud, refreshNameBtn, mode toggle
      levelBrowser.js   # the cm* modal
      tuningPanel.js    # buildSliders, applyLive
      designerBridge.js # finalizeLevel + Designer.open wiring
  # designer.js can move to src/ too, but it already stands alone — low priority
```

### On shared state

The 40 free `let`s are the crux. Don't try to eliminate them all at once.
Recommended approach: collect them into **one exported `state` object** (or a
small number of grouped objects — `world`, `camera`, `run`) that other modules
import and mutate. This is a mechanical change (`coins` → `state.coins`) that
makes ownership explicit without forcing an event-bus or full rewrite. Once
state is importable, every other module can be pulled out independently.

---

## Suggested order (low-risk first, each step shippable)

**Phase 0 — switch to ES modules (enabling step).**
Convert the four `public/*.js` files to named `export`s and import them from a
new `src/main.js`; keep the code otherwise byte-for-byte. Replace the four
`<script src>` tags and the inline module with one
`<script type="module" src="/src/main.js">`. `art.js`/`tree.js` move out of
`public/` (they now get bundled). Nothing else changes yet. This is mostly
find-and-replace and unlocks everything below.

**Phase 1 — pluck the leaf modules (no shared-state coupling).**
Extract the pieces that are already nearly pure, in this order:
1. `game/geometry.js` — the geometry helpers are pure functions; easiest win and
   the only part worth unit-testing.
2. `config/params.js` and `data/levels.js` — plain data.
3. `audio/sfx.js` — self-contained apart from the `muted` flag.
4. `net/tracking.js` — sits on top of `SlangAPI`, minimal game-state reach.

**Phase 2 — centralize state.**
Introduce `src/state.js` and migrate the free `let`s into it. Do this before
moving the stateful concerns so they have something to import.

**Phase 3 — move the stateful concerns.**
`render/draw.js`, `input/pointer.js`, `game/loop.js`, `game/generate.js`,
`game/autoclimb.js`. Each now imports `state` and its collaborators explicitly.

**Phase 4 — split the UI.**
`ui/hud.js`, `ui/tuningPanel.js`, `ui/levelBrowser.js`, `ui/designerBridge.js`.
The level browser (`cm*`, ~200 lines) is the biggest single UI unit and a clean
extraction — it already namespaces its functions with a `cm` prefix.

---

## Quick wins (do these regardless)

- **Adopt the `designer.js` contract everywhere.** It exposes one object and
  takes callbacks — no reaching into game internals. Make `levelBrowser` and
  `tuningPanel` follow the same shape (`open(opts)` + callbacks).
- **The `cm`/`sfx`/`FLY` prefixes are already de-facto namespaces.** They map
  almost 1:1 onto modules — the seams are pre-drawn; you're mostly relocating.
- **Extract `geometry.js` first** even if you do nothing else — pure functions,
  no state, immediately testable, and it thins the "helpers" grab-bag.

---

## Explicitly _not_ worth doing right now

- **No framework.** The UI is imperative DOM wiring; introducing React/Vue would
  be a much larger rewrite than the problem warrants.
- **Don't refactor `designer.js` internally.** At 1,500 lines it's large, but it
  already stands alone behind a clean interface — leave it until the main game
  is modularized.
- **Don't chase a state-management library.** A plain exported `state` object is
  enough; an event bus or store would add ceremony without payoff at this size.

---

## Risks & how to keep it safe

- **The globals are load-order-sensitive.** During Phase 0, verify each moved
  file still initializes before its first use (imports enforce this, but
  side-effecting top-level code can surprise you).
- **`state.js` is the one genuinely invasive change.** Do it as its own commit,
  mechanically (`foo` → `state.foo`), and lean on the fact that the game is
  easy to smoke-test: launch, fling, fly, open the editor, open the browser.
- **Keep each phase a separate commit.** Every phase above leaves the game fully
  working, so you can stop at any point and still have shipped an improvement.
