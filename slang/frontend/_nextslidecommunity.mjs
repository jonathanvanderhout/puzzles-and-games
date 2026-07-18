// E2E for the next-level slide on the COMMUNITY queue (needs the API proxied
// under /api): publishes three levels, enters the middle one through the real
// level browser, wins it, and slides to the next — checking the neighbours'
// full json was prefetched into G.communityList so staging is synchronous.
import pw from '/home/jonathan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://localhost:5199';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };

// ---- seed: three published community levels (oldest → newest) --------------
const LVL = {
  name: 'x', w: 9.6, h: 16, biome: 'orchard', trunks: [4.8], custom: true,
  pegs: [{ x: 4.8, y: 8.5 }], exit: { x: 4.8, y: 6.0 },
  polys: [], circles: [], portals: [], coins: [],
};
const TITLES = ['Apple Vine Nest', 'Acorn Kite Rope', 'Coin Cog Beam'];
for (const title of TITLES){
  const r = await (await fetch(BASE + '/api/levels', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({secret_id: 'slidetest-creator', title, level_data: {...LVL, name: title}}),
  })).json();
  await fetch(BASE + `/api/levels/${r.level_id}/publish`, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({secret_id: 'slidetest-creator'}),
  });
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
page.on('pageerror', e => fail('pageerror: ' + e.message));

const state = () => page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const peek = document.getElementById('playPeek');
  return {
    view: document.body.dataset.view,
    title: G.communityLevel && G.communityLevel.title,
    idx: G.communityIdx,
    fulls: G.communityList.map(e => !!e.full),
    listTitles: G.communityList.map(e => e.title),
    msgShown: document.getElementById('msg').style.display === 'flex',
    winClass: document.getElementById('msg').classList.contains('win'),
    peekShown: peek.style.display === 'flex',
    peekLoaded: peek.classList.contains('loaded'),
    peekTitle: peek.querySelector('.peekTitle').textContent,
    nextShown: document.getElementById('nextBtn').style.display !== 'none',
    mode: G.state.mode,
    holdSim: G.holdSim,
    cards: document.querySelectorAll('#cmList .cmCard').length,
  };
});
async function pollFor(cond, msg, timeout = 8000){
  const t0 = Date.now();
  for(;;){
    const s = await state();
    if (cond(s)) return s;
    if (Date.now() - t0 > timeout) fail(msg + ' — last: ' + JSON.stringify(s));
    await page.waitForTimeout(90);
  }
}

await page.goto(BASE);
await pollFor(() => true, 'boot');

// ---- enter the middle level through the real browser (Community tab) -------
await page.click('#levelsCard');
await page.click('#cmTabs [data-src="community"]');
await pollFor(s => s.cards >= 3, 'community list did not load');
// newest-first: [Coin Cog Beam, Acorn Kite Rope, Apple Vine Nest] — take the middle
await page.evaluate(() => document.querySelectorAll('#cmList .cmCard')[1].click());
let s = await pollFor(s => s.view === 'play' && s.mode === 'resting',
  'did not enter the community level');
if (s.title !== 'Acorn Kite Rope') fail('wrong level entered: ' + s.title);
if (s.idx !== 1) fail('communityIdx wrong: ' + s.idx);
// both neighbours' json should land in state (the prefetch)
s = await pollFor(s => s.fulls[0] && s.fulls[2], 'neighbours not prefetched into state');
console.log('entered "Acorn Kite Rope"; neighbours prefetched: ' + JSON.stringify(s.fulls));

// ---- win it, then wheel to the next community level ------------------------
const toClient = async (wx, wy) => page.evaluate(async ([wx, wy]) => {
  const { G } = await import('/src/state.js');
  const c = document.getElementById('c');
  const r = c.getBoundingClientRect();
  const k = 50 * (r.width / c.width);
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
s = await pollFor(s => s.msgShown && s.winClass, 'run did not end in a win screen', 9000);
if (!s.nextShown) fail('Next level missing for a browsed community level');
console.log('won it; Next available');

const box = await page.locator('#msg').boundingBox();
await page.mouse.move(box.x + box.width/2, box.y + box.height*0.45);
await page.mouse.wheel(0, 240);
s = await pollFor(s => s.peekShown, 'wheel did not start the slide', 2000);
if (s.peekTitle !== 'Apple Vine Nest') fail('peek shows wrong neighbour: ' + s.peekTitle);
if (!s.peekLoaded) fail('community neighbour not staged synchronously (prefetch missed)');
s = await pollFor(s => !s.peekShown && s.idx === 2 && !s.holdSim && !s.msgShown,
  'slide did not land on the next community level', 4000);
if (s.title !== 'Apple Vine Nest') fail('landed on wrong level: ' + s.title);
if (!(s.mode === 'resting' || s.mode === 'aiming')) fail('next level not live: ' + s.mode);
console.log('slid to "Apple Vine Nest" (idx 2), staged from prefetched state');

console.log('PASS: community next-slide checks green');
await browser.close();
