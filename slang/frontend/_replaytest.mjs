// End-to-end replay verification against the vite dev server.
// Drives a real levels-mode run (drag + release → win), clicks "Watch replay",
// and compares per-tick head positions between the live run and the replay.
import pw from '/home/jonathan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://localhost:5173';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('/api/')) console.log('[console.error]', m.text()); });
page.on('pageerror', e => fail('pageerror: ' + e.message));

// a tiny custom level: start peg mid-screen, exit vortex straight above it
const LEVEL = {
  name: 'ReplayTest', w: 9.6, h: 16, biome: 'orchard', trunks: [4.8], custom: true,
  pegs: [{ x: 4.8, y: 8.5 }], exit: { x: 4.8, y: 6.0 },
  polys: [], circles: [], portals: [], coins: [],
};
await page.addInitScript((lvl) => {
  localStorage.setItem('slingCustomLevels', JSON.stringify([lvl]));
}, LEVEL);

await page.goto(BASE);
await page.waitForFunction(() => document.getElementById('c') && window.performance.now() > 0);
// wait for boot (module ready = G.world exists)
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return !!G.world;
});

// switch into our custom level directly through the modules (avoids API state)
await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const { reset } = await import('/src/game/generate.js');
  G.gameMode = 'levels';
  G.communityLevel = null; G.testing = false;
  G.level = G.LEVELS.length;          // first custom level
  reset();
  document.body.dataset.view = 'play';   // app shell: the loop pauses off the Play view
});

// instrument: capture head position after every physics step, keyed by tick
const patchTrace = () => page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  window.__trace = [];
  const orig = G.world.step.bind(G.world);
  G.world.step = () => {
    orig();
    const t = G.head.translation();
    window.__trace.push([G.ticks, t.x, t.y]);
  };
});
await patchTrace();

// world → client coords for pointer events
const toClient = async (wx, wy) => page.evaluate(async ([wx, wy]) => {
  const { G } = await import('/src/state.js');
  const r = document.getElementById('c').getBoundingClientRect();
  const W = 480, S = 50;
  const k = S * (r.width / W);
  return { x: r.left + (wx - G.camX) * k, y: r.top + (wy - G.camY) * k };
}, [wx, wy]);

// drag the axolotl from its hang point straight down past the peg → sling up
const head = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const t = G.head.translation();
  return { x: t.x, y: t.y };
});
const from = await toClient(head.x, head.y);
const to = await toClient(4.8, 11.5);
await page.mouse.move(from.x, from.y);
await page.mouse.down();
for (let i = 1; i <= 8; i++)
  await page.mouse.move(from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8);
await page.waitForTimeout(120);   // hold the draw across a few ticks
await page.mouse.up();

// wait for the win overlay
await page.waitForFunction(() =>
  document.getElementById('msg').style.display === 'flex', null, { timeout: 8000 })
  .catch(async () => {
    const dbg = await page.evaluate(async () => {
      const { G } = await import('/src/state.js');
      const t = G.head.translation();
      return { mode: G.state.mode, shots: G.shots, ticks: G.ticks, x: t.x, y: t.y };
    });
    fail('run did not end (no overlay) — debug: ' + JSON.stringify(dbg));
  });

const live = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return {
    result: G.state.result, shots: G.shots,
    trace: window.__trace,
    replayBtnShown: document.getElementById('replayBtn').style.display !== 'none',
    msgTitle: document.getElementById('msgtext').textContent,
  };
});
if (live.result !== 'win') fail('expected a win, got ' + live.result);
if (!live.replayBtnShown) fail('Watch replay button not shown on the win screen');
console.log(`live run: "${live.msgTitle}", shots=${live.shots}, trace ${live.trace.length} ticks`);

// --- watch the replay ---
await page.click('#replayBtn');
await patchTrace();               // new world → re-patch (may miss the first ticks)
const replayVisible = await page.evaluate(() =>
  document.getElementById('replayBadge').style.display !== 'none');
if (!replayVisible) fail('replay badge not visible during playback');

await page.waitForFunction(() =>
  document.getElementById('msg').style.display === 'flex', null, { timeout: 15000 })
  .catch(() => fail('replay did not reach an end screen'));

const rep = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return {
    result: G.state.result, shots: G.shots, replaying: G.replaying,
    trace: window.__trace,
    badgeHidden: document.getElementById('replayBadge').style.display === 'none',
    replayBtnShown: document.getElementById('replayBtn').style.display !== 'none',
  };
});
if (rep.result !== 'win') fail('replay ended in ' + rep.result + ', original was a win');
if (rep.shots !== live.shots) fail(`shots differ: live ${live.shots} vs replay ${rep.shots}`);
if (rep.replaying) fail('G.replaying still true after the replay ended');
if (!rep.badgeHidden) fail('replay badge still visible after the replay ended');
if (!rep.replayBtnShown) fail('cannot rewatch: replay button gone after playback');

// --- determinism: compare head positions on every tick both traces cover ---
const byTick = new Map(live.trace.map(([t, x, y]) => [t, [x, y]]));
let compared = 0, firstDiv = null;
for (const [t, x, y] of rep.trace) {
  const a = byTick.get(t);
  if (!a) continue;
  compared++;
  if (a[0] !== x || a[1] !== y) { firstDiv = { t, live: a, replay: [x, y] }; break; }
}
if (firstDiv) fail(`diverged at tick ${firstDiv.t}: live ${firstDiv.live} vs replay ${firstDiv.replay}`);
if (compared < 30) fail(`only ${compared} overlapping ticks compared — instrumentation raced?`);
console.log(`replay: win reproduced, ${compared} ticks compared — bit-identical head positions`);

// --- rewatch + bail out mid-replay via Reset ---
await page.click('#replayBtn');
await page.waitForTimeout(300);
await page.click('#reset');
const after = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return { replaying: G.replaying, mode: G.state.mode, ticks: G.ticks,
           badgeHidden: document.getElementById('replayBadge').style.display === 'none' };
});
if (after.replaying || !after.badgeHidden) fail('Reset did not exit the replay cleanly');
if (after.mode !== 'resting' && after.mode !== 'aiming') fail('after reset, unexpected state ' + after.mode);
console.log('reset-during-replay exits cleanly back to live play');

console.log('PASS: all replay checks green');
await browser.close();
