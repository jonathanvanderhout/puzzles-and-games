# Metronome sync

Metronomes on a board that sits on two drink cans fall into step by
themselves. This simulates that live in the browser with real rigid-body
physics (Rapier 2D). Nothing connects the metronomes except the board's tiny
wiggle, and synchronization comes out of that.

## Run it

```bash
npm install
npm run dev       # http://localhost:5173 (also on your LAN, for phones)
```

## Build and deploy

```bash
npm run build     # → dist/
npm run preview   # serve dist/ locally to check the build
```

`dist/` is plain static files (`index.html`, one script, `preview.png`).
Asset paths are relative (`base: './'` in `vite.config.js`), so it works at
a site root or in any subfolder:

```bash
npm run build && rsync -a --delete dist/ vps:/srv/lab/metronomes/
```

Before a public deploy, set the full `og:url` and `og:image` addresses in
`index.html` (see the comment there), so shared links show the preview.

The preview image (`public/preview.png`, 1200×630, the "In sync" moment) is
generated. After art changes, with `npm run dev` running:

```bash
PORT=5173 node tools/preview.mjs        # or: … preview.mjs light
```

It also writes `test-output/preview.webp`, a copy sized for the kernveld.com
write-up.

## Tests

```bash
npm test          # everything
npm run test:sim  # physics checks in Node (~35 s, no browser)
npm run test:ui   # browser tests (~4 min)
```

The browser tests use Playwright with your installed Google Chrome
(`channel: 'chrome'`). The runner starts its own dev server. Screenshots
land in `test-output/` (gitignored).

To run one test against a dev server you already have running:

```bash
PORT=5173 node tests/inspect.mjs
```

## Layout

```
index.html           page, styles, dialogs, the explainer texts (<template id="ex-…">)
src/main.js          loop, input (drag, click to inspect), present mode, URL hash, phone bar
src/config/params.js every parameter: panel sliders (PARAMS) and fixed values (FIXED)
src/sim/world.js     the physics: board, cans, pendulums, escapement, end stops, measurements
src/sim/pendulum.js  pendulum parts and mass properties
src/sim/calibrate.js the tempo scale, calibrated by running the pendulum
src/render/draw.js   everything on the canvas: scene, story text, dial, charts, cards
src/render/props.js  cases, board, cans (drawn with a touch of depth)
src/audio/tick.js    tick sound, scheduled on the audio clock in sim time
src/ui/panel.js      the side panel
src/ui/presets.js    the experiments ("Try this")

tests/        pass/fail checks (npm test)
tools/        measurement, screenshot and audio scripts; run by hand
experiments/  one-off investigations; their findings are in the code comments
```

Each script's first line says what it does and how to run it.

## Sharing a setup

Any setting changed from its default is written to the URL hash
(`#cols=12&rows=12&gravity=1.62&s=5`, where `s` is the random start's seed),
so the address bar is always a link to the current setup.

## Keys

Space: pause · R: restart · N: new random start · M: sound · P: presentation
mode (full screen; restarts the run and holds still under a title card) ·
Esc: close a card, or leave presentation mode.
