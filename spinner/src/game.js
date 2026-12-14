// Play: owns the live sim, input, the fixed-step loop, the camera and the
// life of an attempt. It knows nothing about menus or scoring: whoever loads
// a level passes callbacks and decides what an attempt is worth.
//
// An attempt's life:
//   ready   → the board is reset and waiting. Nothing moves until the player
//             taps / clicks (or presses Space, Enter, A or D). While ready, a
//             drag looks around the board instead.
//   running → the sim steps; every tick's input is recorded.
//   lost    → a short freeze where it happened, then back to ready (a new
//             attempt: every attempt counts, but you start it when you're set).
//   won     → the win lands, then onWin.
// Restarting mid-run or leaving the level ends the attempt as a failure.
import { HZ } from './core.js';
import { createSim } from './sim.js';
import { drawWorld, camView, zoomScale, ZOOMS, CAM, toDesign } from './render.js';
import { sfx, unlockAudio } from './sfx.js';
import { BOARD, BALL_R } from './core.js';
import { COL } from './pieces/common.js';
import { marbleDesign } from './marbles.js';

const STEP_MS = 1000 / HZ;
const OUTRO_MS = 650; // let the win land before the card covers it
const LOST_MS = 700; // freeze on the spot where the ball was lost
const DRAG_PX = 8; // a press that moves further than this is a look-around, not a start

// The camera's zoom step (render.js ZOOMS), shared by play and editor tests
// and remembered on this device.
const ZOOM_KEY = 'spinner.zoom';
let zoom = (() => { try { const z = localStorage.getItem(ZOOM_KEY); return ZOOMS.some((s) => s.key === z) ? z : 'close'; } catch { return 'close'; } })();
const zoomListeners = new Set();
export const zoomStep = () => ZOOMS.find((s) => s.key === zoom);
export function setZoom(key) {
  zoom = key;
  try { localStorage.setItem(ZOOM_KEY, key); } catch {}
  for (const f of zoomListeners) f(zoomStep());
}
export function cycleZoom() { setZoom(ZOOMS[(ZOOMS.findIndex((s) => s.key === zoom) + 1) % ZOOMS.length].key); }
export const onZoom = (f) => (zoomListeners.add(f), () => zoomListeners.delete(f));

export function createGame(R, canvas, area, { badge, touchHint = true } = {}) {
  const ctx = canvas.getContext('2d');
  const held = new Set(); // 'a' | 'd' from keys
  const touches = new Map(); // pointerId → 'a' | 'd' | 'ignore'

  let level = null, sim = null, opts = {};
  let phase = 'idle'; // idle | ready | running | lost | won
  let replay = null; // {inputs, label} while watching a run
  let inputs = [];
  let attempt = 1;
  let phaseAt = 0, debt = 0, endSent = false;
  let lastVel = null;
  let ownMarble = null, marble = null; // the player's marble spec; marble = what this run draws
  // s: the scale on screen now, easing toward the zoom step's; from: the
  // last settled scale (so mid-zoom can borrow that step's tiles)
  const cam = { x: 450, y: 230, parked: false, s: 0, from: 0 };
  let peek = null; // {id, sx, sy, cx, cy, moved}
  let view = null;
  // effects: in-world only (leaves, specks, ripples). Pure decoration: nothing
  // here feeds back into the sim.
  const fx = { parts: [], rings: [], win: 0 };
  function sparks(x, y, n, color, speed = 160, r = 2.2) {
    for (let k = 0; k < n && fx.parts.length < 220; k++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.8);
      const max = 0.35 + Math.random() * 0.45;
      fx.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.25, life: max, max, color, r: r * (0.6 + Math.random() * 0.8) });
    }
  }
  // a little flurry of leaves: they float up, then flutter down slowly
  function leaves(x, y, n) {
    for (let k = 0; k < n && fx.parts.length < 220; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, v = 60 + Math.random() * 110;
      const max = 1.6 + Math.random() * 1.2;
      fx.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: max, max, leaf: true,
        color: COL.leaves[k % COL.leaves.length], r: 4 + Math.random() * 3, a: Math.random() * 6, spin: (Math.random() - 0.5) * 4 });
    }
  }
  // stars and a few more leaves when a result is starred: fullest for ★★★
  function celebrate(n) {
    if (!n || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const g = sim?.poses().goal ?? level.goal;
    leaves(g.x, g.y, 4 * n);
    for (let k = 0; k < 3 + n * 4 && fx.parts.length < 240; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 90 + Math.random() * 120 * (0.6 + n * 0.2);
      const max = 1.3 + Math.random() * 0.9;
      fx.parts.push({ x: g.x, y: g.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: max, max, star: true,
        r: 4 + Math.random() * 2.5, a: Math.random() * 6, spin: (Math.random() - 0.5) * 5 });
    }
  }
  const burst = (x, y, r0, r1, color, max = 0.5) => fx.rings.push({ x, y, r0, r1, life: max, max, color });
  function stepFx(dt) {
    const s = dt / 1000;
    for (const p of fx.parts) {
      if (p.leaf || p.star) {
        // leaves: air drag, a gentle fall speed, a sideways sway
        p.vy += 160 * s; p.vy *= 1 - 2.2 * s; p.vx *= 1 - 1.8 * s;
        p.x += (p.vx + Math.sin(p.life * 3 + p.a) * 22) * s; p.y += p.vy * s; p.a += p.spin * s;
      } else { p.x += p.vx * s; p.y += p.vy * s; p.vy += 420 * s; p.vx *= 1 - 1.5 * s; }
      p.life -= s;
    }
    fx.parts = fx.parts.filter((p) => p.life > 0);
    for (const r of fx.rings) r.life -= s;
    fx.rings = fx.rings.filter((r) => r.life > 0);
    fx.win = phase === 'won' ? Math.min(1, fx.win + s * 2.5) : Math.max(0, fx.win - s * 4);
  }

  const setBadge = (text) => {
    if (!badge) return;
    badge.hidden = !text;
    badge.textContent = text || '';
  };
  const coarse = matchMedia('(pointer: coarse)').matches;
  const readyText = () => (replay ? replay.label : `Attempt ${attempt} · ${coarse ? 'tap' : 'click or press space'} to start`);

  function reset() {
    sim?.free();
    sim = createSim(R, level);
    inputs = [];
    debt = 0;
    endSent = false;
    lastVel = null;
    held.clear();
    for (const k of touches.keys()) touches.set(k, 'ignore'); // fingers still down don't steer the new attempt
  }
  function toReady() {
    reset();
    phase = 'ready';
    cam.parked = false;
    setBadge(readyText());
    opts.onPhase?.('ready');
  }
  function begin() {
    if (phase !== 'ready') return;
    unlockAudio();
    phase = 'running';
    phaseAt = performance.now();
    setBadge(replay ? replay.label : '');
    if (!replay) opts.onStart?.(attempt);
    sfx.start();
    opts.onPhase?.('running');
  }
  function fail(outcome) {
    if (phase !== 'running' || replay) return;
    opts.onFail?.({ attempt, outcome, ticks: sim.tick, inputs: inputs.slice() });
    attempt++;
  }

  const game = {
    get level() { return level; },
    get ticks() { return sim?.tick ?? 0; },
    get phase() { return phase; },
    get attempt() { return attempt; },
    get replaying() { return !!replay; },
    celebrate,

    // the player's own marble (a spec from marbles.js, or null for the conker)
    setMarble(spec) {
      ownMarble = spec ?? null;
      if (!replay) marble = ownMarble;
    },

    // o: {attempt, onStart(n), onFail({attempt, outcome, ticks, inputs}),
    //     onWin({attempt, ticks, inputs}), onReplayEnd(won), onPhase(phase),
    //     replay: {inputs, label, marble}, autostart}
    // A replay draws the marble it was played with (replay.marble).
    load(lvl, o = {}) {
      level = lvl;
      opts = o;
      marble = o.replay ? o.replay.marble ?? null : ownMarble;
      replay = o.replay ?? null;
      attempt = o.attempt ?? 1;
      touches.clear();
      toReady();
      cam.x = level.ball.x; cam.y = level.ball.y;
      cam.s = 0; // start at the zoom step, without easing in
      if (replay || o.autostart) begin();
    },
    // R / the restart button: a running attempt counts as a failure
    restart() {
      if (!level) return;
      if (phase === 'running') fail('restart');
      if (replay) { replay = null; opts.onReplayEnd?.(false); }
      toReady();
    },
    // leaving the level mid-run also counts
    leave() {
      if (phase === 'running') fail('quit');
      phase = 'idle';
      setBadge('');
      sim?.free();
      sim = null;
    },
    setAttempt(n) { attempt = n; if (phase === 'ready') setBadge(readyText()); },

    frame(dt) {
      if (!sim) return;
      debt = Math.min(debt + dt, 250);
      while (debt >= STEP_MS) { tick(); debt -= STEP_MS; }
      const now = performance.now();
      if (phase === 'lost' && now - phaseAt > LOST_MS) toReady();
      if (phase === 'won' && !endSent && now - phaseAt > OUTRO_MS) {
        endSent = true;
        if (replay) opts.onReplayEnd?.(true);
        else opts.onWin?.({ attempt, ticks: sim.tick, inputs: inputs.slice() });
      }
      draw(dt);
    },

    key(e, down) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.ctrlKey && !e.metaKey) { if (down && !e.repeat) cycleZoom(); return true; }
      const dir = k === 'a' || k === 'arrowleft' ? 'a' : k === 'd' || k === 'arrowright' ? 'd' : null;
      if (down && !e.repeat && phase === 'ready' && (dir || k === ' ' || k === 'enter')) {
        begin();
        if (dir) held.add(dir);
        return true;
      }
      if (!dir) return false;
      down ? held.add(dir) : held.delete(dir);
      return true;
    },
    clearInput() { held.clear(); touches.clear(); peek = null; },
  };

  const nearest = (list, p) => list?.reduce((best, o) => (!best || Math.hypot(o.x - p.x, o.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? o : best), null);
  const clampIn = (x, lvl) => Math.max(0, Math.min((lvl.size ?? BOARD).w, x));

  function dirNow() {
    let a = held.has('a'), d = held.has('d');
    for (const v of touches.values()) { if (v === 'a') a = true; if (v === 'd') d = true; }
    return (d ? 1 : 0) - (a ? 1 : 0);
  }

  function tick() {
    if (phase !== 'running') return;
    let dir;
    if (replay) dir = replay.inputs[sim.tick] ?? 0;
    else { dir = dirNow(); inputs.push(dir); }
    sim.step(dir);
    const b = sim.ball();
    for (const e of sim.events) {
      sfx[e]?.();
      if (e === 'spring') burst(b.x, b.y, BALL_R, 34, COL.spring, 0.5);
      if (e === 'bump') {
        const bu = nearest(level.bumpers, b);
        if (bu) burst(bu.x, bu.y, bu.r, bu.r + 18, COL.spring, 0.5);
      }
    }
    // contact sound: a sudden change in the ball's velocity (beyond gravity)
    const v = sim.ballVel();
    if (lastVel) {
      const dv = Math.hypot(v.x - lastVel.x, v.y - lastVel.y - 12 * 50 / 60);
      if (dv > 40 && !sim.events.length) {
        const k = Math.min(1, (dv - 40) / 400);
        sfx.hit(k);
      }
    }
    lastVel = v;
    if (sim.status === 'won') {
      phase = 'won'; phaseAt = performance.now(); sfx.win(); setBadge(''); opts.onPhase?.('won');
      const g = sim.poses().goal ?? level.goal;
      leaves(g.x, g.y, 14);
      burst(g.x, g.y, 20, 70, COL.goal, 1.2);
    }
    if (sim.status === 'lost') {
      if (replay) { phase = 'lost'; phaseAt = performance.now(); setBadge('Replay ended'); opts.onReplayEnd?.(false); replay = null; return; }
      sfx.lost();
      { const b = sim.ball(); sparks(clampIn(b.x, level), Math.min(b.y, (level.size ?? BOARD).h), 8, COL.ball, 110, 1.8); }
      fail('lost');
      phase = 'lost';
      phaseAt = performance.now();
      setBadge('Ball lost');
      opts.onPhase?.('lost');
    }
  }

  function draw(dt) {
    const r = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * r), h = Math.round(canvas.clientHeight * r);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const poses = sim.poses();
    // the camera follows the ball, unless the player has panned it while ready
    if (!peek && !cam.parked) {
      const k = 1 - Math.pow(1 - CAM.lerp, dt / STEP_MS);
      cam.x += (poses.ball.x - cam.x) * k;
      cam.y += (poses.ball.y - cam.y) * k;
    }
    // zoom: ease toward the step's scale (in log space, so in and out feel alike)
    const size = level.size ?? BOARD, target = zoomScale(zoom, w, h, r, size);
    if (!cam.s) cam.s = cam.from = target;
    if (Math.abs(Math.log(cam.s / target)) < 0.003) { cam.s = cam.from = target; }
    else {
      const k = 1 - Math.pow(1 - 0.14, dt / STEP_MS);
      cam.s = Math.exp(Math.log(cam.s) + (Math.log(target) - Math.log(cam.s)) * k);
    }
    view = camView(w, h, cam, r, size, cam.s);
    // mid-zoom, the coarser of the two steps' tiles stand in (few to copy)
    view.tileScale = cam.s === target ? 0 : Math.min(cam.from, target);
    stepFx(dt);
    // keep the camera's own target inside what it can show, so panning past
    // an edge doesn't leave slack that has to be "undone" before it moves
    cam.x = view.left + view.spanX / 2;
    cam.y = view.top + view.spanY / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawWorld(ctx, level, poses, view, { unit: r / view.scale, t: performance.now() / 1000, fx, marble: marbleDesign(marble) });
  }

  // ------------------------------------------------------------------------
  // pointer: while ready, a tap starts and a drag looks around; while
  // running, holding the left or right half steers (A / D).
  const side = (e) => {
    const rc = area.getBoundingClientRect();
    return e.clientX < rc.left + rc.width / 2 ? 'a' : 'd';
  };
  area.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, .msgCard') || !sim) return;
    unlockAudio();
    try { area.setPointerCapture(e.pointerId); } catch {}
    if (phase === 'ready') {
      peek = { id: e.pointerId, sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false };
      touches.set(e.pointerId, 'ignore');
      return;
    }
    if (e.button > 0) return;
    touches.set(e.pointerId, phase === 'running' ? side(e) : 'ignore');
  });
  area.addEventListener('pointermove', (e) => {
    if (peek && peek.id === e.pointerId && view) {
      const dx = e.clientX - peek.sx, dy = e.clientY - peek.sy;
      if (!peek.moved && Math.hypot(dx, dy) > DRAG_PX) peek.moved = true;
      if (peek.moved) {
        const r = canvas.width / canvas.getBoundingClientRect().width;
        cam.x = peek.cx - (dx * r) / view.scale;
        cam.y = peek.cy - (dy * r) / view.scale;
        cam.parked = true;
      }
      return;
    }
    const t = touches.get(e.pointerId);
    if (t && t !== 'ignore') touches.set(e.pointerId, side(e));
  });
  const up = (e) => {
    if (peek && peek.id === e.pointerId) {
      const tap = !peek.moved && e.type === 'pointerup';
      peek = null;
      touches.delete(e.pointerId);
      if (tap && phase === 'ready') begin();
      return;
    }
    touches.delete(e.pointerId);
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) area.addEventListener(ev, up);
  area.addEventListener('contextmenu', (e) => e.preventDefault());

  return game;
}

export { BOARD, toDesign };
