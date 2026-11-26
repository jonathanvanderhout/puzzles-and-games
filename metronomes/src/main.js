// Entry: boot Rapier, own the run (sim + per-metronome weight heights + seed),
// drive the fixed-step loop, wire the panel. Same loop shape as slang's
// game/loop.js: real time accumulates and the sim steps at a fixed rate,
// here P.rate Hz (480 by default; the escapement kick happens at a precise
// angle crossing, so the step needs to be much finer than a 60 Hz frame).
import RAPIER from '@dimforge/rapier2d-compat';
import { P, PARAMS, DEFAULTS, HEIGHT_MIN } from './config/params.js';
import { createSim, orderParam, ticking, rng } from './sim/world.js';
import { draw, refreshTheme, setPresent, setPauseUI, setStrain, setSnapMessage, setHeld, setHint, setSelected } from './render/draw.js';
import { PRESETS } from './ui/presets.js';
import { DEG, STOP } from './sim/world.js';
import { heightAt, scale } from './sim/calibrate.js';
import { buildPanel } from './ui/panel.js';
import { unlockAudio, audioReady, syncClock, queueTick, pump, clearTicks, setVolume, playSnap, playCreak, playKnock, playCrash, playStopHits } from './audio/tick.js';

await RAPIER.init();

const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const stage = document.getElementById('stage');
let W = 0, H = 0;
function resize(){
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = stage.clientWidth; H = stage.clientHeight;
  cv.width = W*dpr; cv.height = H*dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(resize).observe(stage);
resize();

// ---- shareable links: settings that differ from the defaults live in the
// URL hash (#cols=12&rows=12&s=5), so a link opens the same setup
const PARAM_DEFS = Object.fromEntries(Object.values(PARAMS).flat().map(p => [p.k, p]));
const NOT_SHARED = new Set(['volume']);
let seedFromUrl = null;
(function readHash(){
  const q = new URLSearchParams(location.hash.slice(1));
  for(const [k, v] of q){
    if(k === 's'){ seedFromUrl = (parseInt(v) >>> 0) || 1; continue; }
    const p = PARAM_DEFS[k];
    if(!p || NOT_SHARED.has(k)) continue;
    if(p.type === 'select'){ if(p.options.some(o => o[0] === v)) P[k] = v; }
    else { const x = parseFloat(v); if(isFinite(x)) P[k] = Math.min(p.max, Math.max(p.min, x)); }
  }
})();
let hashT = 0;
function writeHash(){
  clearTimeout(hashT);
  hashT = setTimeout(() => {
    const q = new URLSearchParams();
    for(const k in PARAM_DEFS) if(!NOT_SHARED.has(k) && P[k] !== DEFAULTS[k]) q.set(k, P[k]);
    if(seed !== 1) q.set('s', seed);
    const h = q.toString();
    history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
  }, 250);
}

// ---- run state
let seed = seedFromUrl ?? 1;
const heights = [];
// Weights are set from the Tempo control: metronome i sits at the height that
// gives tempo × (1 + u_i × spread), where u_i ∈ [−1, 1] is its own fixed random
// offset. Moving Tempo or the spread slides every weight but keeps who is
// fast and who is slow.
const offsetOf = i => rng(seed*7919 + i*101)()*2 - 1;
// height that RUNS at tpm (calibrated scale, see sim/calibrate.js); off the
// scale → the nearest end of the weight's travel
function heightFor(tpm){
  let h = heightAt(P, tpm);
  if(h == null){ const T = scale(P); h = tpm > T[0].tpm ? HEIGHT_MIN : P.rodTop - 0.5; }
  return Math.min(Math.max(h, HEIGHT_MIN), P.rodTop - 0.5);
}
function spreadHeights(withSpread){
  for(let i=0;i<heights.length;i++)
    heights[i] = heightFor(P.tempo*(1 + (withSpread ? offsetOf(i)*P.tempoSpread/100 : 0)));
}
function fitHeightsToCount(){
  while(heights.length < P.rows*P.cols){
    const i = heights.length;
    heights.push(heightFor(P.tempo*(1 + offsetOf(i)*P.tempoSpread/100)));
  }
  heights.length = P.rows*P.cols;
}
fitHeightsToCount();

const pauseBtn = document.getElementById('pauseBtn');
let geo = null, hover = null, drag = null;      // drag-to-pose state (see below)
let brokeAny = false;                             // the easter egg went off this run
let refreshT = 0;
let sim, hist, acc, flashes, histNext = 0, paused = false;
function restart(){
  sim = createSim(P, heights, seed);
  if(brokeAny){ brokeAny = false; panel.buildWeights(); setSnapMessage(null); }   // glued back together
  if(pauseBtn) setPaused(false);     // restarting always runs (it used to stay frozen if paused)
  hist = []; acc = 0; flashes = []; histNext = 0;
  clearTicks();
}
restart();
setPaused(true);                                  // waits behind the start card

// ---- panel
const panel = buildPanel({
  heights,
  onChange(p){
    writeHash();
    if(p.k === 'cols' || p.k === 'rows'){ fitHeightsToCount(); panel.buildWeights(); }
    if(p.k === 'rodTop') { heights.forEach((s,i)=> heights[i] = Math.min(s, P.rodTop - 0.5)); panel.buildWeights(); }
    if(p.k === 'tempo' || p.k === 'tempoSpread'){
      spreadHeights(true); panel.syncWeights();
      heights.forEach((s, i) => sim.setHeight(i, s)); sim.steady();
      return;
    }
    if(p.rebuild) restart();
    else if(p.k === 'escOn' || p.k === 'pivotFricOn' || p.k === 'rollFricOn') {}
    else if(p.k === 'volume') setVolume(P.volume);
    else { sim.apply(p.k); sim.steady(); }
    // anything that changes how the pendulum runs moves the scale: refresh the
    // readouts (debounced: rebuilding the scale takes ~60 ms)
    clearTimeout(refreshT); refreshT = setTimeout(() => panel.refreshTempos(), 150);
  },
  onHeight(i){ sim.setHeight(i, heights[i]); sim.steady(); },
  onHeightsReset(withSpread){
    spreadHeights(withSpread);
    panel.buildWeights();
    heights.forEach((s, i) => sim.setHeight(i, s));
    sim.steady();
  },
});

document.getElementById('defBtn').onclick = () => {
  panel.resetToDefaults();
  fitHeightsToCount(); spreadHeights(true); panel.buildWeights();
  restart();
};
document.getElementById('copyBtn').onclick = () => {
  const out = {params: {}, heights: heights.map(h => +h.toFixed(3)), seed};
  for(const g of Object.values(PARAMS)) for(const p of g) out.params[p.k] = P[p.k];
  navigator.clipboard?.writeText(JSON.stringify(out, null, 2));
  const b = document.getElementById('copyBtn'), o = b.textContent;
  b.textContent = 'Copied'; setTimeout(() => b.textContent = o, 900);
};
function setPaused(v){ paused = v; if(v) clearTicks(); else { hover = null; cv.style.cursor = ''; }
  const mp = document.getElementById('mPlay'); if(mp) mp.textContent = v ? 'Play' : 'Pause'; pauseBtn.textContent = paused ? 'Play' : 'Pause'; pauseBtn.setAttribute('aria-pressed', paused); }

// drag-to-pose: while paused, grab a sliding weight and swing its pendulum
// to a new angle; on Play it's released from rest there. The hand changes
// the system's momentum, so the board is steadied as for any other edit.
const canvasPt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function hitAt(x, y){
  if(!geo) return null;
  let best = null, bd = Infinity;
  for(const h of geo.hits){
    const d = Math.hypot(x - h.x, y - h.y);
    if(d < h.r && d < bd){ best = h; bd = d; }
  }
  return best;
}
// ---- the easter egg. Past the stop (where a real pendulum would meet its
// case) the rod won't turn any further: keep pulling and it bends, creaks and
// warns you; pull far enough and it snaps at a random point between pivot and
// weight. You're left holding the top; let go and it drops into the physics.
const BREAK = 24*DEG;                           // how far past the end stop (STOP) the rod survives
const SNAP_LINES = [
  n => `Oops. Metronome ${n} has left the ensemble.`,
  () => 'That’s one way to change the tempo.',
  () => 'The warranty does not cover this.',
  n => `Metronome ${n} is now a percussion instrument.`,
  () => 'In fairness, it did say careful.',
  () => 'Some assembly required.',
];
let lastCreak = 0;
// the readouts on the canvas (% in step, the dial, the charts): click one
// for what it means. The texts are <template id="ex-…"> in index.html.
const infoAt = (x, y) => geo?.info?.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.key ?? null;
const explain = document.getElementById('explain'), explainBody = document.getElementById('explainBody');
function openExplain(key){
  explainBody.replaceChildren(document.getElementById('ex-' + key).content.cloneNode(true));
  explain.showModal(); explain.scrollTop = 0;
}
explain.addEventListener('click', e => {           // a tap outside the card closes it
  const r = explain.getBoundingClientRect();
  if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) explain.close();
});
// click a metronome or a can for a card of live facts; empty space closes it
let selected = null;
function select(sel){ selected = sel; setSelected(sel); }
function pickAt(x, y){
  if(!geo) return null;
  const ms = (geo.metBoxes || []).filter(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  if(ms.length){ ms.sort((a, b) => Math.abs(x - a.px) - Math.abs(x - b.px)); return {type:'met', i:ms[0].i}; }
  const c = (geo.canHits || []).find(c => Math.hypot(x - c.x, y - c.y) < c.r*1.2);
  return c ? {type:'can', j:c.j} : null;
}
cv.addEventListener('pointerdown', e => {
  const [x, y] = canvasPt(e);
  const h = paused ? hitAt(x, y) : null;
  if(!h){
    const k = infoAt(x, y);
    if(k) openExplain(k); else select(pickAt(x, y));
    return;
  }
  drag = {...h, trail:[], down:[x, y], moved:false}; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing';
});
cv.addEventListener('pointermove', e => {
  const [x, y] = canvasPt(e);
  if(!paused){ cv.style.cursor = infoAt(x, y) ? 'help' : pickAt(x, y) ? 'pointer' : ''; return; }
  if(drag && drag.piece){
    // holding the broken-off top: it follows your hand
    drag.piece.hold = {x, y};
    drag.trail.push({x, y, t:performance.now()}); if(drag.trail.length > 40) drag.trail.shift();
    return;
  }
  if(drag && !drag.moved && Math.hypot(x - drag.down[0], y - drag.down[1]) < 4) return;   // a click, so far
  if(drag){
    drag.moved = true;
    // angle of the rod pointing from the pivot at the pointer (0 = upright)
    const a = Math.atan2(-(x - drag.px), -(y - drag.py));
    const over = Math.abs(a) - STOP;
    if(over <= 0){ sim.setAngle(drag.i, a); setStrain(null); return; }
    sim.setAngle(drag.i, Math.sign(a)*STOP);
    const strain = Math.min(1, over/BREAK);
    setStrain({i:drag.i, v:strain, dir:Math.sign(a)});
    const now = performance.now();
    if(soundOn && now - lastCreak > 260 - 200*strain && Math.random() < 0.5 + strain/2){ playCreak(strain); lastCreak = now; }
    if(over >= BREAK) snap(Math.sign(a));
    return;
  }
  const h = hitAt(x, y);
  hover = h ? h.i : null;
  cv.style.cursor = h ? 'grab' : infoAt(x, y) ? 'help' : '';
});
function snap(dir){
  const m = sim.mets[drag.i];
  const at = m.s*(0.2 + 0.65*Math.random());               // somewhere between pivot and weight
  const desc = sim.breakAt(drag.i, at);
  if(!desc) return;
  desc.ang = dir*STOP;
  desc.hold = {x:drag.x, y:drag.y};
  drag.piece = desc;
  brokeAny = true;
  setStrain(null);
  if(soundOn) playSnap(sim.cols > 1 ? (m.c/(sim.cols-1))*1.4 - 0.7 : 0);
  const n = m.i + 1;
  setSnapMessage(SNAP_LINES[Math.floor(Math.random()*SNAP_LINES.length)](n), drag.piece);
  panel.markBroken(m.i);
}
const endDrag = () => {
  if(!drag) return;
  if(drag.piece){
    // let go: the piece becomes a real body where your hand was, moving as
    // your hand was moving, and the sim runs so you see it fall
    const pc = drag.piece, k = geo.k;
    const wx = (pc.hold.x - geo.ox)/k, wy = (geo.oy - pc.hold.y)/k;           // weight centre, cm
    const ux = -Math.sin(pc.ang), uy = Math.cos(pc.ang);                     // along the rod, upward
    // throw velocity from the last 80 ms of hand motion only (older samples
    // are the wind-up, often in the opposite direction)
    const tNow = performance.now(), recent = drag.trail.filter(q => tNow - q.t < 80);
    const tr = recent.length > 1 ? recent : drag.trail.slice(-2);
    const dt = tr.length > 1 ? (tr[tr.length-1].t - tr[0].t)/1000 : 0;
    let vx = 0, vy = 0;
    if(dt > 0.005){ vx = (tr[tr.length-1].x - tr[0].x)/dt/k; vy = -(tr[tr.length-1].y - tr[0].y)/dt/k; }
    // throw speed cap, cm/s: a good flick of a small piece
    const cap = 900, sp = Math.hypot(vx, vy); if(sp > cap){ vx *= cap/sp; vy *= cap/sp; }
    sim.releasePiece(pc, wx - ux*pc.wOff, wy - uy*pc.wOff, pc.ang, vx, vy);
    drag = null; setStrain(null);
    setPaused(false);
    cv.style.cursor = '';
    return;
  }
  if(!drag.moved) select({type:'met', i:drag.i});   // clicked its weight without dragging: show its card
  drag = null; setStrain(null); sim.steady(); cv.style.cursor = hover != null ? 'grab' : '';
};
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', endDrag);

// presentation mode: canvas only, full screen, title card per run (P / Esc)
let present = false, idleT = 0;
// Entering it restarts the run, and every run in it holds still under the
// title card, then one more second with the scene in view, before it starts.
const PRESENT_HOLD_MS = 3200 + 1200 + 1000;      // title, its fade, a beat
function setPresentMode(on){
  if(on && !startCard.hidden) begin();
  present = on;
  if(on) restart();
  document.body.classList.toggle('present', on);
  setPresent(on);
  if(sim) sim._title = null;                      // replay the title card
  if(on) document.documentElement.requestFullscreen?.().catch(() => {});
  else if(document.fullscreenElement) document.exitFullscreen?.();
}
document.getElementById('presentBtn').onclick = () => setPresentMode(true);
document.addEventListener('fullscreenchange', () => { if(!document.fullscreenElement && present) setPresentMode(false); });
addEventListener('pointermove', () => {
  document.body.classList.remove('idle'); clearTimeout(idleT);
  idleT = setTimeout(() => document.body.classList.add('idle'), 1500);
});

// light / dark, remembered (the page resolves it before first paint)
const themeBtn = document.getElementById('themeBtn');
const syncThemeBtn = () => themeBtn.textContent = document.documentElement.dataset.theme === 'light' ? 'Dark' : 'Light';
themeBtn.onclick = () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('metronomes:theme', t); } catch {}
  refreshTheme(); syncThemeBtn();
};
syncThemeBtn();
pauseBtn.onclick = () => setPaused(!paused);
document.getElementById('restartBtn').onclick = () => restart();
function newStart(){ seed = (seed*1103515245 + 12345) >>> 0 || 1; restart(); writeHash(); }
document.getElementById('newBtn').onclick = newStart;

// sound: browsers only allow audio after a gesture, so the context is made on
// the first click/key; the button reflects whether sound is actually playing
let soundOn = true;
const soundBtn = document.getElementById('soundBtn');
function syncSoundBtn(){
  const live = soundOn && audioReady();
  soundBtn.textContent = live ? 'Sound on' : soundOn ? 'Click for sound' : 'Sound off';
  soundBtn.setAttribute('aria-pressed', live);
}
soundBtn.onclick = () => { unlockAudio(); soundOn = !(soundOn && audioReady()); setTimeout(syncSoundBtn, 50); };
addEventListener('pointerdown', () => { unlockAudio(); setVolume(P.volume); setTimeout(syncSoundBtn, 50); }, true);

addEventListener('keydown', e => {
  if(e.target.closest?.('input,select,dialog')) return;
  if(!startCard.hidden && (e.key === ' ' || e.key === 'Enter')){ e.preventDefault(); begin(); return; }
  unlockAudio(); setVolume(P.volume);
  // keys act on the sim even when a button has focus (otherwise Space would
  // both "click" the focused button and run its own toggle: a double toggle)
  if(e.key === ' ' || e.key === 'Enter') e.preventDefault();
  if(e.key === ' ') setPaused(!paused);
  else if(e.key === 'r' || e.key === 'R') restart();
  else if(e.key === 'n' || e.key === 'N') newStart();
  else if(e.key === 'm' || e.key === 'M') soundOn = !soundOn;
  else if(e.key === 'p' || e.key === 'P') setPresentMode(!present);
  else if(e.key === 'Escape' && selected) select(null);
  else if(e.key === 'Escape' && present) setPresentMode(false);
  setTimeout(syncSoundBtn, 50);
});
// ---- the start card: the sim waits, paused, behind it; Start also switches
// the sound on (browsers only allow audio after a click)
const startCard = document.getElementById('start');
function begin(){
  if(startCard.hidden) return;
  startCard.hidden = true;
  unlockAudio(); setVolume(P.volume); soundOn = true;
  setPaused(false);
  setTimeout(syncSoundBtn, 50); syncPhoneBar();
}
document.getElementById('startBtn').onclick = begin;

// ---- experiments: one-click setups with a "what to watch for" caption
// a plain visit opens on the first experiment's setup; a share link may not
let presetIdx = location.hash.length > 1 ? -1 : 0;
function applyPreset(i){
  const pr = PRESETS[i];
  presetIdx = i;
  const keep = {volume: P.volume};
  Object.assign(P, DEFAULTS, pr.set, keep);
  fitHeightsToCount(); spreadHeights(true);         // weights placed for these settings…
  Object.assign(P, pr.after || {});                  // …then e.g. the Moon's gravity
  panel.syncFromP(); panel.buildWeights();
  restart();
  setHint(pr.watch);
  writeHash();
}
const presetHost = document.getElementById('presetHost');
PRESETS.forEach((pr, i) => {
  const b = document.createElement('button');
  b.className = 'option'; b.type = 'button'; b.textContent = pr.name; b.title = pr.watch;
  b.onclick = () => { begin(); applyPreset(i); };
  presetHost.appendChild(b);
});

// ---- phones: four buttons (play/pause, sound, next experiment, how it works)
const mPlay = document.getElementById('mPlay'), mSound = document.getElementById('mSound');
function syncPhoneBar(){
  mPlay.textContent = paused ? 'Play' : 'Pause';
  mSound.setAttribute('aria-pressed', soundOn && audioReady());
  mSound.textContent = soundOn ? 'Sound' : 'Muted';
}
mPlay.onclick = () => { if(!startCard.hidden) return begin(); setPaused(!paused); syncPhoneBar(); };
mSound.onclick = () => { unlockAudio(); soundOn = !soundOn; setTimeout(() => { syncSoundBtn(); syncPhoneBar(); }, 50); };
// Through every experiment? Once per visit, the next tap says there's more on a
// computer (the panel with every setting isn't on phones) instead of wrapping round.
const seen = new Set(), more = document.getElementById('more');
let moreShown = false;
document.getElementById('mNext').onclick = () => {
  begin();
  seen.add(presetIdx < 0 ? 0 : presetIdx);          // the opening setup is the first experiment
  if(!moreShown && seen.size >= PRESETS.length){ moreShown = true; more.showModal(); return; }
  applyPreset((presetIdx + 1) % PRESETS.length); syncPhoneBar();
};
document.getElementById('moreAgain').onclick = () => { more.close(); applyPreset(0); syncPhoneBar(); };
document.getElementById('moreSend').onclick = async () => {
  const url = location.origin + location.pathname, b = document.getElementById('moreSend');
  try {
    if(navigator.share){ await navigator.share({title: document.title, text: 'Try this on a computer', url}); more.close(); return; }
    await navigator.clipboard.writeText(url);
    b.textContent = 'Link copied';
  } catch(e){ if(e?.name !== 'AbortError') b.textContent = url; }   // last resort: show it
};

// ---- how it works
const about = document.getElementById('about');
document.getElementById('aboutBtn').onclick = () => about.showModal();
document.getElementById('mAbout').onclick = () => about.showModal();

// ---- copy a link to this setup
document.getElementById('linkBtn').onclick = () => {
  clearTimeout(hashT);
  const q = new URLSearchParams();
  for(const k in PARAM_DEFS) if(!NOT_SHARED.has(k) && P[k] !== DEFAULTS[k]) q.set(k, P[k]);
  if(seed !== 1) q.set('s', seed);
  const url = location.origin + location.pathname + (q.toString() ? '#' + q : '');
  history.replaceState(null, '', url);
  navigator.clipboard?.writeText(url);
  const b = document.getElementById('linkBtn'), o = b.textContent;
  b.textContent = 'Link copied'; setTimeout(() => b.textContent = o, 1100);
};

// buttons shouldn't keep keyboard focus after a click
document.querySelectorAll('#bar button').forEach(b => b.addEventListener('click', () => b.blur()));

// ---- loop
const sTime = document.getElementById('sTime'), sR = document.getElementById('sR'), sTick = document.getElementById('sTick');
let last = performance.now();
// Stepping gets at most this much wall time per frame. A big rack (12×12 is
// 144 jointed bodies) can cost more than real time on a slow machine; then the
// sim just runs slower than requested, and the bar says so, instead of the
// page locking up trying to catch up.
const FRAME_BUDGET_MS = 12;
const perf = window.__perf = {step:0, draw:0, spikes:[]};   // ms per frame (smoothed); spikes = frames whose work > 20 ms
window.__infoSpots = () => geo?.info ?? null;                 // for tests/explain.mjs
window.__pick = () => ({geo: geo && {metBoxes: geo.metBoxes, canHits: geo.canHits}, selected, t: sim.t, syncAt: sim._sync?.at ?? null});   // for tests/inspect.mjs
const sSpeed = document.getElementById('sSpeed');
let effSpeed = 1;
let stepMs = 0;
function frame(now){
  stepMs = 0;
  const dtReal = Math.min(now - last, 100)/1000; last = now;
  const holding = present && (sim._title == null || now - sim._title < PRESENT_HOLD_MS);
  if(!paused && !holding){
    acc += dtReal*P.speed;
    const stepDt = 1/P.rate;
    const t0 = sim.t;
    let steps = 0;
    const tStart = performance.now();
    let behind = false;
    while(acc >= stepDt){
      if((steps & 15) === 0 && performance.now() - tStart > FRAME_BUDGET_MS){ behind = true; break; }
      sim.step(); acc -= stepDt; steps++;
      if(sim.t >= histNext){
        // board wiggle about its slow average (the same zero the magnifier uses)
        // q = the share not ticking (the brown line on the chart)
        hist.push({t:sim.t, r:orderParam(sim.mets).r, x:sim.recoil()*10,
                   q:sim.mets.filter(m => !m.counted).length/sim.n});
        histNext = sim.t + 0.1;
        if(hist.length > 3000) hist.splice(0, hist.length - 3000);
      }
    }
    stepMs = performance.now() - tStart;
    perf.step += (stepMs - perf.step)*0.05;
    if(behind) acc = 0;                       // drop the backlog: run slower, don't spiral
    if(dtReal > 0) effSpeed += ((sim.t - t0)/dtReal - effSpeed)*0.05;
    const slow = effSpeed < P.speed*0.9;
    sSpeed.parentElement.style.display = slow ? '' : 'none';
    sSpeed.textContent = `${effSpeed.toFixed(2)}×`;
    // sound + pin flash: play each tick spread over the coming frame at its
    // true offset (sim time → real time at the speed actually achieved)
    const realPerSim = sim.t > t0 ? dtReal/(sim.t - t0) : 0;
    // ticks go to the audio queue, which merges near-simultaneous ones
    // into a single tick (see audio/tick.js)
    const audible = soundOn && effSpeed <= P.maxSoundSpeed;
    if(audible) syncClock(sim.t + acc, slow ? effSpeed : P.speed);   // sim.t + acc = the sim time that is "now"
    for(const ev of sim.events){
      const delay = (ev.t - t0)*realPerSim;
      flashes[ev.i] = now + delay*1000;
      if(audible){
        const c = sim.mets[ev.i].c;
        queueTick(ev.t, sim.cols > 1 ? (c/(sim.cols-1))*1.4 - 0.7 : 0);
      }
    }
    pump(sim.n, sim.t);
    sim.events.length = 0;
  }
  const tDraw = performance.now();
  const carded = !document.getElementById('start').hidden;   // the start card is up
  setPauseUI(paused && !carded, paused && !carded ? hover : null);
  // held by its weight, the broken-off piece swings down to hang from your hand
  if(drag && drag.piece) drag.piece.ang *= Math.pow(0.9, Math.min(4, dtReal*60));
  setHeld(drag && drag.piece ? drag.piece : null);
  // the broken piece landing: knocks, timed to the sim
  // a pendulum hitting its end stop: a small wooden clack
  if(sim.stopHits.length){
    if(soundOn) playStopHits(sim.stopHits, sim.n);
    sim.stopHits.length = 0;
  }
  if(sim.knocks.length){
    for(const kn of sim.knocks) if(soundOn) (kn.big ? playCrash(kn.t, kn.strength) : playKnock(kn.t, 0, kn.strength));
    sim.knocks.length = 0;
  }
  geo = draw(ctx, W, H, sim, P, hist, flashes, now);
  // smoothed per-frame costs, for checking performance from the console
  const drawMs = performance.now() - tDraw;
  perf.draw += (drawMs - perf.draw)*0.05;
  if(drawMs + stepMs > 20){ perf.spikes.push({t:sim.t, step:+stepMs.toFixed(1), draw:+drawMs.toFixed(1)}); if(perf.spikes.length > 50) perf.spikes.shift(); }
  sTime.textContent = `${sim.t.toFixed(0)} s`;
  const o = orderParam(sim.mets, P);
  sR.textContent = o.r.toFixed(2);
  sTick.textContent = `${sim.mets.filter(m => ticking(m, P)).length}/${sim.n}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
