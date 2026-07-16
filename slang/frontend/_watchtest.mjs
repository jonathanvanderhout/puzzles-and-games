// End-to-end test for the "Watch replays" feed against the vite dev server
// (needs the API proxied under /api — run with API_TARGET pointing uvicorn at
// a scratch DB). Wins a level live (auto-uploading its replay), seeds a second
// replay through the API, then drives the feed: open → playback → auto-advance
// → manual next → "Play this level" → back/exit restore.
import pw from '/home/jonathan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://localhost:5199';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
page.on('pageerror', e => fail('pageerror: ' + e.message));

const LEVEL = {
  name: 'WatchTest', w: 9.6, h: 16, biome: 'orchard', trunks: [4.8], custom: true,
  pegs: [{ x: 4.8, y: 8.5 }], exit: { x: 4.8, y: 6.0 },
  polys: [], circles: [], portals: [], coins: [],
};
await page.addInitScript((lvl) => {
  localStorage.setItem('slingCustomLevels', JSON.stringify([lvl]));
}, LEVEL);

await page.goto(BASE);
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return !!G.world;
});

// ---- 1. win the level live (this auto-uploads the recording) --------------
await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const { reset } = await import('/src/game/generate.js');
  G.gameMode = 'levels';
  G.communityLevel = null; G.testing = false;
  G.level = G.LEVELS.length;
  reset();
  document.body.dataset.view = 'play';
});
const toClient = async (wx, wy) => page.evaluate(async ([wx, wy]) => {
  const { G } = await import('/src/state.js');
  const r = document.getElementById('c').getBoundingClientRect();
  const k = 50 * (r.width / 480);
  return { x: r.left + (wx - G.camX) * k, y: r.top + (wy - G.camY) * k };
}, [wx, wy]);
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
await page.waitForTimeout(120);
await page.mouse.up();
await page.waitForFunction(() =>
  document.getElementById('msg').style.display === 'flex', null, { timeout: 8000 })
  .catch(() => fail('live run did not end'));

// the upload is fire-and-forget — wait until the API has it
await page.waitForFunction(async () =>
  (await (await fetch('/api/replays')).json()).total >= 1, null, { timeout: 5000 })
  .catch(() => fail('win did not upload a replay'));
const uploaded = await page.evaluate(async () => (await (await fetch('/api/replays')).json()));
const mine = uploaded.replays[0];
if (!(mine.won === true && mine.points === 1 && mine.points_total === 1 && mine.star === true
      && mine.title === 'WatchTest' && mine.level_type === 'user'))
  fail('uploaded replay metadata wrong: ' + JSON.stringify(mine));
console.log(`upload: replay #${mine.id} stored (${mine.points}/${mine.points_total}, ${mine.time_ms}ms, star)`);

// ---- 2. seed a second replay via the API (same blob, different player) ----
await page.evaluate(async (id) => {
  const full = await (await fetch('/api/replays/' + id)).json();
  await fetch('/api/replays', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secret_id: 'watchtest-other-player', level_id: full.level_id,
      level_type: full.level_type, title: 'Seeded Copy', level_data: full.level_data,
      replay: full.replay, points: 0, points_total: 1, time_ms: 999,
      star: false, won: false,
    }),
  });
}, mine.id);
// feed size (the scratch DB may hold rows from earlier runs — don't assume 2)
const N = Math.min(await page.evaluate(async () =>
  (await (await fetch('/api/replays')).json()).total), 50);

// ---- 3. open the feed from Home and check playback ------------------------
await page.click('#barBack');            // play → levels
await page.click('#barBack');            // levels → home
await page.waitForFunction(() => document.body.dataset.view === 'home');
await page.click('#watchCard');
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return document.body.dataset.view === 'watch' && G.watching && G.replaying;
}, null, { timeout: 8000 }).catch(() => fail('feed did not start playback'));

const opened = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return {
    docked: !!document.querySelector('#watchDock #canvasWrap'),
    title: document.querySelector('#watchInfo .wTitle')?.textContent,
    by: document.querySelector('#watchInfo .wBy')?.textContent,
    badgeHidden: getComputedStyle(document.getElementById('replayBadge')).display === 'none',
    ticks: G.ticks,
  };
});
if (!opened.docked) fail('canvas not docked into the watch view');
if (opened.title !== 'Seeded Copy') fail('newest-first: expected "Seeded Copy", got ' + opened.title);
if (!opened.by.includes(`1/${N}`)) fail('counter missing from caption: ' + opened.by);
if (!opened.badgeHidden) fail('REPLAY badge should be hidden while the feed plays');
console.log(`feed open: playing "${opened.title}" (${opened.by})`);

// ---- 4. auto-advance: replay ends → the next one starts on its own --------
await page.waitForFunction((N) =>
  (document.querySelector('#watchInfo .wBy')?.textContent || '').includes(`2/${N}`),
  N, { timeout: 20000 }).catch(() => fail('feed did not auto-advance'));
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return G.replaying;
});
const second = await page.evaluate(() => ({
  title: document.querySelector('#watchInfo .wTitle')?.textContent,
  msgShown: document.getElementById('msg').style.display === 'flex',
}));
if (second.title !== 'WatchTest') fail('auto-advance landed on ' + second.title);
if (second.msgShown) fail('win/death end screen leaked into the watch feed');
console.log('auto-advance: second replay playing, no end screen leaked');

// ---- 5. manual step back ---------------------------------------------------
await page.click('#watchPrev');
await page.waitForFunction((N) =>
  (document.querySelector('#watchInfo .wBy')?.textContent || '').includes(`1/${N}`),
  N, { timeout: 8000 }).catch(() => fail('manual prev did not step back to the first replay'));
console.log('manual prev: stepped back to 1/' + N);

// ---- 6. "Play this level" drops into real play ----------------------------
await page.waitForFunction(() => !document.getElementById('watchTry')?.disabled);
await page.click('#watchTry');
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return document.body.dataset.view === 'play' && !G.watching && !G.replaying
    && (G.state.mode === 'resting' || G.state.mode === 'aiming');
}, null, { timeout: 8000 }).catch(() => fail('Play this level did not enter live play'));
const tryState = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return {
    inPlayArea: !!document.querySelector('#playArea #canvasWrap'),
    community: G.communityLevel && G.communityLevel.title,
    label: document.getElementById('barLabel').textContent,
  };
});
if (!tryState.inPlayArea) fail('canvas not returned to the play view');
if (tryState.community !== 'Seeded Copy') fail('wrong level loaded: ' + tryState.community);
console.log(`try level: live play of "${tryState.community}" (bar: "${tryState.label}")`);

// ---- 7. reopen the feed, leave via Back — everything restored -------------
await page.click('#barBack');            // play (community) → levels
await page.click('#barBack');            // levels → home
await page.click('#watchCard');
await page.waitForFunction(async () => {
  const { G } = await import('/src/state.js');
  return G.watching && G.replaying;
}, null, { timeout: 8000 });
await page.click('#barBack');            // watch → home (close() runs)
const closed = await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  return {
    view: document.body.dataset.view,
    watching: G.watching, replaying: G.replaying,
    inPlayArea: !!document.querySelector('#playArea #canvasWrap'),
    bodyClass: document.body.classList.contains('watching'),
  };
});
if (closed.view !== 'home') fail('back did not land on home');
if (closed.watching || closed.replaying || closed.bodyClass) fail('watch state leaked: ' + JSON.stringify(closed));
if (!closed.inPlayArea) fail('canvas not returned to the play view on exit');
console.log('exit: canvas + state restored cleanly');

console.log('PASS: all watch-feed checks green');
await browser.close();
