// E2E for the win-screen next-level slide (ui/nextSlide.js).
// Seeds two custom levels, wins the first live, then drives the shorts-style
// gestures: wheel → next level (staged for real behind the peek), drag-up past
// no-next rubber-bands, a cancelled drag restages the won level (win screen,
// replay and parked frame restored), drag-down → previous level, the Next
// button rides the slide, and the desktop wide view still works.
// NOTE: waitForFunction mishandles async predicates in this playwright build
// (the pending Promise is truthy), so all waiting goes through pollFor().
import pw from '/home/jonathan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://localhost:5173';
const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('/api/')) console.log('[console.error]', m.text()); });
page.on('pageerror', e => fail('pageerror: ' + e.message));

const mk = (name) => ({
  name, w: 9.6, h: 16, biome: 'orchard', trunks: [4.8], custom: true,
  pegs: [{ x: 4.8, y: 8.5 }], exit: { x: 4.8, y: 6.0 },
  polys: [], circles: [], portals: [], coins: [],
});
await page.addInitScript((lvls) => {
  localStorage.setItem('slingCustomLevels', JSON.stringify(lvls));
}, [mk('SlideOne'), mk('SlideTwo')]);

const state = () => page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const { hasReplay } = await import('/src/game/replay.js');
  const peek = document.getElementById('playPeek');
  return {
    level: G.level - G.LEVELS.length,
    msgShown: document.getElementById('msg').style.display === 'flex',
    winClass: document.getElementById('msg').classList.contains('win'),
    peekShown: peek.style.display === 'flex',
    peekLoaded: peek.classList.contains('loaded'),
    peekBy: peek.querySelector('.peekBy').textContent,
    peekTitle: peek.querySelector('.peekTitle').textContent,
    snapShown: document.getElementById('playSnap').style.display === 'block',
    sliding: document.getElementById('canvasWrap').classList.contains('pnSliding'),
    cvTransform: document.getElementById('c').style.transform,
    msgTransform: document.getElementById('msg').style.transform,
    label: document.getElementById('barLabel').textContent,
    nextShown: document.getElementById('nextBtn').style.display !== 'none',
    mode: G.state.mode,
    holdSim: G.holdSim,
    hasReplay: hasReplay(),
  };
});
// poll a condition over state() until true or timeout
async function pollFor(cond, msg, timeout = 6000){
  const t0 = Date.now();
  for(;;){
    const s = await state();
    if (cond(s)) return s;
    if (Date.now() - t0 > timeout) fail(msg + ' — last: ' + JSON.stringify(s));
    await page.waitForTimeout(80);
  }
}

await page.goto(BASE);
await pollFor(() => true, 'boot');   // state() itself needs the modules up
await page.evaluate(async () => {
  const { G } = await import('/src/state.js');
  const { reset } = await import('/src/game/generate.js');
  G.gameMode = 'levels'; G.communityLevel = null; G.testing = false;
  G.level = G.LEVELS.length;
  reset();
  document.body.dataset.view = 'play';
});

// win the loaded level by dragging the launch (works for both seeded levels)
async function winLevel(){
  await pollFor(s => s.mode === 'resting' && !s.holdSim, 'level not ready to play');
  const toClient = async (wx, wy) => page.evaluate(async ([wx, wy]) => {
    const { G } = await import('/src/state.js');
    const c = document.getElementById('c');
    const r = c.getBoundingClientRect();
    const k = 50 * (r.width / c.width);   // wide view resizes the backing store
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
  await pollFor(s => s.msgShown && s.winClass, 'run did not end in a win screen', 9000);
}

// ---- 1. win level one; the win screen offers Next --------------------------
await winLevel();
let s = await state();
if (s.level !== 0) fail('expected to be on custom level 0');
if (!s.nextShown) fail('Next level button missing on the win screen');
if (!s.hasReplay) fail('won run has no replay behind the button');
console.log('win 1: end screen up with Next available');

// ---- 2. wheel: the next level is staged for real and slides in -------------
const box = await page.locator('#msg').boundingBox();
await page.mouse.move(box.x + box.width/2, box.y + box.height*0.45);
await page.mouse.wheel(0, 240);
s = await pollFor(s => s.peekShown, 'wheel did not start the slide (no peek)', 2000);
if (s.peekBy !== 'Up next' || s.peekTitle !== 'SlideTwo')
  fail('peek card wrong: ' + JSON.stringify(s));
// local levels stage synchronously: the peek must already be transparent over
// the real staged level, the frozen frame up, the sim held
if (!s.peekLoaded) fail('peek not uncovered though staging is synchronous');
if (!s.snapShown) fail('outgoing frame not frozen onto the snap');
if (s.level !== 1) fail('next level not actually staged during the slide');
if (!s.holdSim) fail('staged level not held on its first frame');
s = await pollFor(s => !s.peekShown && !s.sliding, 'wheel slide did not land', 4000);
if (s.msgShown) fail('win screen still up after advancing');
if (s.snapShown) fail('snap still up after landing');
if (s.holdSim) fail('sim still held after landing');
if (s.cvTransform || s.msgTransform) fail('slide transforms leaked: ' + JSON.stringify(s));
if (s.label !== 'SlideTwo') fail('bar label not updated: ' + s.label);
if (!(s.mode === 'resting' || s.mode === 'aiming')) fail('level two not live: ' + s.mode);
console.log('wheel: staged SlideTwo slid in live, state clean');

// ---- 3. win level two; drag up rubber-bands (no next) ----------------------
await winLevel();
s = await state();
if (s.nextShown) fail('Next button should be hidden on the last level');
await page.mouse.move(box.x + box.width/2, box.y + box.height*0.6);
await page.mouse.down();
for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + box.width/2, box.y + box.height*0.6 - i*40);
s = await state();
if (s.peekShown) fail('peek shown despite no next level');
if (s.level !== 1) fail('rubber-band must not stage anything');
if (!s.msgTransform) fail('rubber-band drag did not move the pane');
await page.mouse.up();
await pollFor(s => !s.cvTransform && !s.sliding && s.level === 1 && s.msgShown,
  'no-next drag did not settle back', 3000);
console.log('drag up (no next): rubber-banded, win screen intact');

// ---- 4. a cancelled drag restages the won level and restores everything ----
await page.mouse.move(box.x + box.width/2, box.y + box.height*0.2);
await page.mouse.down();
for (let i = 1; i <= 4; i++){
  await page.mouse.move(box.x + box.width/2, box.y + box.height*0.2 + i*20);
  await page.waitForTimeout(40);
}
s = await state();   // mid-drag: previous level staged behind the frozen frame
if (!s.peekShown || s.peekBy !== 'Previous level' || s.peekTitle !== 'SlideOne')
  fail('prev peek wrong: ' + JSON.stringify(s));
if (!s.peekLoaded) fail('prev level not staged (peek still covering)');
if (s.level !== 0) fail('prev level not actually staged');
await page.waitForTimeout(700);          // kill the flick, stay under the far threshold
await page.mouse.up();                   // → cancel
s = await pollFor(s => !s.sliding && s.msgShown && s.level === 1,
  'cancelled drag did not restore the win screen', 3000);
if (!s.snapShown) fail('cancelled drag should park the frozen won frame');
if (!s.holdSim) fail('restaged world behind the parked frame should stay held');
if (!s.hasReplay) fail('won run replay lost across the cancelled gesture');
if (s.label !== 'SlideTwo') fail('bar label not restored: ' + s.label);
console.log('cancel: win screen + replay restored over the parked frame');

// Try again must unpark and play the restaged level normally
await page.click('#again');
s = await pollFor(s => !s.msgShown && !s.snapShown && !s.holdSim && s.mode === 'resting',
  'Try again did not unpark into live play', 3000);
if (s.level !== 1) fail('Try again changed the level: ' + s.level);
console.log('try again: unparked into a live SlideTwo');

// ---- 5. drag down commits: previous level slides in ------------------------
await winLevel();
await page.mouse.move(box.x + box.width/2, box.y + box.height*0.25);
await page.mouse.down();
for (let i = 1; i <= 6; i++){
  await page.mouse.move(box.x + box.width/2, box.y + box.height*0.25 + i*40);
  await page.waitForTimeout(30);
}
await page.mouse.up();
await pollFor(s => s.level === 0 && !s.peekShown && !s.msgShown && !s.sliding && !s.holdSim,
  'drag down did not land on level one', 4000);
console.log('drag down: slid back to SlideOne');

// ---- 6. the Next button rides the same slide -------------------------------
await winLevel();
await page.click('#nextBtn');
s = await pollFor(s => s.peekShown, 'Next button did not start the slide', 2000);
if (s.peekTitle !== 'SlideTwo') fail('Next button peek wrong: ' + s.peekTitle);
await pollFor(s => s.level === 1 && !s.peekShown && !s.sliding,
  'Next button slide did not land', 4000);
console.log('next button: rode the slide to SlideTwo');

// ---- 7. wide view: gesture still works with the full-size canvas -----------
await page.setViewportSize({ width: 1280, height: 800 });
await page.click('#wideBtn');
await page.waitForFunction(() => document.body.classList.contains('wide'));
await winLevel();
const wbox = await page.locator('#msg').boundingBox();
if (wbox.width < 900) fail('wide view not filling: ' + wbox.width);
await page.mouse.move(wbox.x + wbox.width/2, wbox.y + wbox.height*0.25);
await page.mouse.down();
for (let i = 1; i <= 8; i++){
  await page.mouse.move(wbox.x + wbox.width/2, wbox.y + wbox.height*0.25 + i*45);
  await page.waitForTimeout(20);
}
s = await state();
if (!s.peekShown || s.peekTitle !== 'SlideOne') fail('wide-view peek wrong: ' + JSON.stringify(s));
if (s.level !== 0 || !s.peekLoaded) fail('wide-view prev not staged: ' + JSON.stringify(s));
await page.mouse.up();
await pollFor(s => s.level === 0 && !s.peekShown && !s.sliding && !s.cvTransform && !s.holdSim,
  'wide-view drag did not slide to previous level', 4000);
const wide = await page.evaluate(() => document.getElementById('c').getBoundingClientRect().width);
if (wide < 900) fail('canvas shrank after wide-view slide: ' + wide);
console.log('wide view: drag slide works at full size, no leaks');

console.log('PASS: all next-slide checks green');
await browser.close();
