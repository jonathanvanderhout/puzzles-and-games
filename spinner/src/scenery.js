// Scenery: every level is a small window onto the Niagara Escarpment in
// October, and the same landscape fills the board when you play it. The
// thumbnail and the play view draw the same scene, so "the one with the
// waterfall" is the one with the waterfall wherever you meet it.
//
// A scene is {preset, seed}. Levels may name both (level.scene); otherwise the
// seed comes from the level's name and the preset from the seed. Official
// levels name theirs in their files, so they never change by accident.
//
// Layers, far to near: sky (with low warm light from the upper left), clouds,
// birds, a distant ridge, water and the city, a mauve middle ridge, a hazy far
// forest, two rows of nearer crowns, limestone ledges with cedars and maybe a
// waterfall, and on the Bruce Trail a maple branch reaching in from a corner.
// The land sits in the bottom of the level; detail stays at the edges and the
// open sky stays behind the puzzle. Ledges and the branch only appear where
// no piece needs the space (render.js passes where the pieces are).
//
// Scenery randomness is its own seeded stream: it never touches physics. The
// expensive part (the land, thousands of crown shapes) is drawn once per
// scene, size and resolution into a cached canvas; sky and clouds are cheap
// and drawn live.
import { TAU, clamp } from './core.js';

export const SCENE_VERSION = 1; // bump if a change would alter existing scenes

const F = {
  gold: '#E9A52D', orange: '#E47A25', scarlet: '#C83B22', rust: '#A84925',
  crimson: '#8F3026', yellow: '#F1C354', green: '#69733A', ever: '#354C37',
};
// warm hues in order, so a stand's neighbours vary around its dominant colour
const WARM = ['yellow', 'gold', 'orange', 'rust', 'scarlet', 'crimson'];
const BASE_WEIGHTS = { gold: 20, orange: 20, scarlet: 15, rust: 15, crimson: 10, yellow: 8, green: 7, ever: 5 };
const LAND = {
  farRidge: '#9E96A3', middleRidge: '#88727A', distantForest: '#A87558', shadedForest: '#705044',
  deepShadow: '#59464B', woodland: '#291E1B', lake: '#6488AD',
};
const STONE = { highlight: '#E9D3AF', light: '#CEB89A', middle: '#AD957D', shadow: '#796352', crevice: '#493A33' };
const SKY = [['#89b5da', 0], ['#b3cee4', 0.4], ['#e2dbd4', 0.72], ['#f7d4ae', 1]];

// The places, around Hamilton, each with something its own: a ledge of
// limestone, falls in a gorge, a marsh, a deep wood, the lake and the city,
// a branch over the trail, a little town in the valley. Any of them can be
// seen at any time of day (TIMES).
export const PRESETS = [
  { key: 'dundas-peak', label: 'Dundas Peak', weights: { scarlet: 26, crimson: 16 }, cliffs: 1, birds: true, rolling: true },
  { key: 'falls', label: 'The Falls', weights: { gold: 26, yellow: 12, scarlet: 10 }, cliffs: 2, falls: true, shade: 0.12 },
  { key: 'cootes-paradise', label: 'Cootes Paradise', weights: { gold: 26, yellow: 14 }, water: 'marsh', reeds: true, birds: true },
  { key: 'kings-forest', label: "King's Forest", weights: { orange: 32, ever: 14, green: 10 }, dense: true },
  { key: 'lakeshore', label: 'Lakeshore', water: 'lake', skyline: true, cliffs: 1 },
  { key: 'bruce-trail', label: 'Bruce Trail', branch: true, cliffs: 1, weights: { scarlet: 22, orange: 22 } },
  { key: 'old-town', label: 'Old Town', town: true, birds: true, rolling: true },
];
// Times of day: the sky, how much warm light reaches the land, a wash over
// it, the clouds' colours, and whether windows are lit.
export const TIMES = [
  { key: 'morning', label: 'Morning', light: 0.45, tint: 'rgba(222,230,244,0.12)', cloud: '#ffffff', under: '#f3d9c4', underA: 0.5,
    sky: [['#9fc1df', 0], ['#c7dbea', 0.45], ['#e9e4df', 0.75], ['#f6e2c6', 1]] },
  { key: 'afternoon', label: 'Afternoon', light: 0.55, cloud: '#fff1e0', under: '#F7C49E', underA: 0.6, sky: SKY },
  { key: 'golden', label: 'Golden hour', light: 0.75, tint: 'rgba(245,165,70,0.10)', cloud: '#fff1e0', under: '#F7C49E', underA: 0.85, windows: 0.4,
    sky: [['#8fb0d2', 0], ['#cfcfc4', 0.42], ['#f0c99a', 0.76], ['#f4b56f', 1]] },
  { key: 'dusk', label: 'Dusk', light: 0.35, tint: 'rgba(100,60,110,0.10)', cloud: '#f6dccd', under: '#F7C49E', underA: 0.85, windows: 0.8,
    sky: [['#8a8db8', 0], ['#b9a3c2', 0.45], ['#e8b9b0', 0.76], ['#f6c49e', 1]] },
];
const BY = Object.fromEntries(PRESETS.map((p) => [p.key, p]));
const TIME_BY = Object.fromEntries(TIMES.map((t) => [t.key, t]));
// places that were merged or became times of day, for older levels
export const OLD_PLACES = {
  'spencer-gorge': { preset: 'falls' }, 'websters-falls': { preset: 'falls' }, 'mountain-brow': { preset: 'lakeshore' },
  'ancaster-valley': { preset: 'dundas-peak' }, 'golden-hour': { time: 'golden' }, 'october-dusk': { time: 'dusk' },
};

export function hashStr(s) {
  let h = 0x811c9dc5;
  for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export const presetFromSeed = (seed) => PRESETS[(Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0) % PRESETS.length].key;
export function sceneOf(lvl) {
  const seed = Number.isInteger(lvl?.scene?.seed) ? lvl.scene.seed >>> 0 : hashStr(lvl?.name || 'spinner');
  const preset = BY[lvl?.scene?.preset] ? lvl.scene.preset : presetFromSeed(seed);
  const time = TIME_BY[lvl?.scene?.time] ? lvl.scene.time : 'afternoon';
  return { seed, preset, time };
}
export const randomScene = () => ({ preset: PRESETS[Math.floor(Math.random() * PRESETS.length)].key, seed: Math.floor(Math.random() * 2 ** 31) });

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// colours
const rgbOf = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const hex2 = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
const mixMemo = new Map();
export function mix(a, b, t) {
  const k = a + b + t;
  let m = mixMemo.get(k);
  if (m === undefined) {
    const p = rgbOf(a), q = rgbOf(b);
    m = '#' + p.map((v, i) => hex2(v + (q[i] - v) * t)).join('');
    if (mixMemo.size > 4000) mixMemo.clear();
    mixMemo.set(k, m);
  }
  return m;
}

// The maple leaf, pointing up, about 2 units tall: shared with the page art.
const HALF = [[0, -1], [0.14, -0.66], [0.36, -0.78], [0.3, -0.42], [0.66, -0.56], [0.56, -0.3], [0.9, -0.26], [0.6, 0.02], [0.68, 0.2], [0.3, 0.16], [0.07, 0.42]];
export const MAPLE = [...HALF, ...HALF.slice(1).reverse().map(([x, y]) => [-x, y])];
export function mapleLeaf(g, x, y, size, angle, color, stem = true) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = color;
  g.beginPath();
  MAPLE.forEach(([px, py], i) => (i ? g.lineTo(px * size, py * size) : g.moveTo(px * size, py * size)));
  g.closePath();
  g.fill();
  if (stem) {
    g.strokeStyle = color;
    g.lineWidth = Math.max(0.6, size * 0.08);
    g.beginPath();
    g.moveTo(0, size * 0.3);
    g.lineTo(size * 0.04, size * 0.95);
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The plan: everything about a scene that doesn't depend on resolution.
// `clear` says where decoration may go: {left, right, branchL, branchR}.

const planCache = new Map();
export function planFor(lvl, size, clear) {
  const sc = sceneOf(lvl);
  const flags = ['left', 'right', 'branchL', 'branchR'].map((k) => (clear[k] ? 1 : 0)).join('');
  const key = `${SCENE_VERSION}|${sc.preset}|${sc.time}|${sc.seed}|${size.w}x${size.h}|${flags}`;
  let p = planCache.get(key);
  if (p) return p;
  const pre = BY[sc.preset];
  const r = rng(sc.seed);
  const H = clamp(size.h * (pre.land ?? 0.22), 90, 320);
  const yH = size.h - H;
  const time = TIME_BY[sc.time];
  p = { key, sc, pre, time, size, H, yH, seed: sc.seed, sky: time.sky };

  // ledges: which sides get limestone (only where the pieces leave room)
  const sides = [];
  if (pre.cliffs) {
    const order = r() < 0.5 ? ['left', 'right'] : ['right', 'left'];
    for (const s of order) if (clear[s] && sides.length < pre.cliffs) sides.push(s);
  }
  p.cliffs = sides;
  p.cliffW = clamp(size.w * 0.12, 80, 260);
  p.rise = H * (pre.cliffs === 2 ? 1.5 : 1.25);
  p.falls = pre.falls && sides.length ? sides[0] : null;
  p.branch = pre.branch ? (clear.branchL && r() < 0.7 ? 'left' : clear.branchR ? 'right' : clear.branchL ? 'left' : null) : null;

  // clouds: irregular and tapered, peach underneath. On a small board they keep
  // to the upper sky and away from the middle, so the puzzle has open sky.
  const small = size.h <= 760;
  const skyBottom = yH - H * 0.35;
  const n = small ? 2 + Math.floor(r() * 3) : clamp(Math.round((size.w * size.h) / 330000), 3, 16);
  p.clouds = [];
  for (let i = 0; i < n; i++) {
    const w = clamp(size.w * 0.17, 110, 340) * (0.6 + r() * 0.7);
    let x = r() * size.w;
    if (small) x = (r() < 0.5 ? 0.02 + r() * 0.3 : 0.68 + r() * 0.3) * size.w;
    const y = small ? 24 + r() * Math.max(10, skyBottom * 0.42) : 30 + r() * Math.max(10, skyBottom - 60);
    const parts = [];
    const k = 5 + Math.floor(r() * 4);
    for (let j = 0; j < k; j++) {
      const t = (j + 0.5) / k, bulge = Math.sin(Math.PI * t);
      parts.push([(t - 0.5) * w, -bulge * w * 0.05 + (r() - 0.5) * w * 0.03, w * (0.07 + bulge * 0.09) * (0.8 + r() * 0.4), w * (0.035 + bulge * 0.06)]);
    }
    p.clouds.push({ x, y, w, parts });
  }
  p.birds = [];
  if (pre.birds) {
    const nb = 2 + Math.floor(r() * 3), bx = (r() < 0.5 ? 0.12 : 0.6) * size.w + r() * size.w * 0.25, by = 40 + r() * Math.max(10, skyBottom * 0.3);
    for (let i = 0; i < nb; i++) p.birds.push({ x: bx + (r() - 0.3) * 90, y: by + (r() - 0.5) * 40, s: 4 + r() * 3 });
  }
  p.landSeed = Math.floor(r() * 2 ** 31);
  p.branchSeed = Math.floor(r() * 2 ** 31);
  if (planCache.size > 200) planCache.clear();
  planCache.set(key, p);
  return p;
}

// the part of the board the cached land covers (in design px)
export function landBox(p) {
  const top = p.yH - (p.cliffs.length ? p.rise + 0.12 * p.H : H_SKYLINE * p.H);
  return { x: 0, y: Math.max(0, top), w: p.size.w, h: p.size.h - Math.max(0, top) };
}
const H_SKYLINE = 0.3;

// ---------------------------------------------------------------------------
// Live layers: sky, sun, clouds, birds. Drawn in design px.

function birds(g, list) {
  {
    g.save();
    g.strokeStyle = 'rgba(70,52,58,0.55)';
    g.lineCap = 'round';
    for (const b of list) {
      g.lineWidth = Math.max(0.8, b.s * 0.22);
      g.beginPath();
      g.moveTo(b.x - b.s, b.y - b.s * 0.35);
      g.quadraticCurveTo(b.x - b.s * 0.4, b.y - b.s * 0.55, b.x, b.y);
      g.quadraticCurveTo(b.x + b.s * 0.4, b.y - b.s * 0.55, b.x + b.s, b.y - b.s * 0.35);
      g.stroke();
    }
    g.restore();
  }
}
function cloud(g, c, time) {
  const path = new Path2D();
  for (const [dx, dy, rx, ry] of c.parts) { path.moveTo(c.x + dx + rx, c.y + dy); path.ellipse(c.x + dx, c.y + dy, rx, ry, 0, 0, TAU); }
  g.save();
  g.globalAlpha = 0.82;
  g.fillStyle = time.cloud;
  g.fill(path);
  g.clip(path);
  g.globalAlpha = time.underA;
  g.fillStyle = time.under;
  g.beginPath();
  g.ellipse(c.x, c.y + c.w * 0.07, c.w * 0.55, c.w * 0.06, 0, 0, TAU);
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------------------
// The land, cached per plan and resolution (device px per design px).

// One LRU of cached canvases (land bands and skies), bounded in pixels.
const cache = new Map(); // key → {canvas, px}
let cachedPixels = 0;
const MAX_PIXELS = 40e6, MAX_SIDE = 4096;
const RES_STEPS = [0.2, 0.3, 0.45, 0.65, 0.9, 1.25, 1.75, 2.5, 3.2];
function cached(key, w, h, res, maxOne, paint) {
  while (res > 0.15 && (w * res > MAX_SIDE || h * res > MAX_SIDE || w * h * res * res > maxOne)) res *= 0.8;
  const k = `${key}|${res.toFixed(3)}`;
  let e = cache.get(k);
  if (e) { cache.delete(k); cache.set(k, e); return e; } // most recent last
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * res));
  c.height = Math.max(1, Math.ceil(h * res));
  paint(c.getContext('2d'), res);
  e = { canvas: c, px: c.width * c.height, res };
  cache.set(k, e);
  cachedPixels += e.px;
  for (const [kk, v] of cache) {
    if (cachedPixels <= MAX_PIXELS || v === e) break;
    cache.delete(kk);
    cachedPixels -= v.px;
  }
  return e;
}
// draw the part of a cached layer covering the board rect (x0..x1, y0..y1)
function blit(g, e, box, x0, y0, x1, y1) {
  const ax = Math.max(x0, box.x), ay = Math.max(y0, box.y), bx = Math.min(x1, box.x + box.w), by = Math.min(y1, box.y + box.h);
  if (bx <= ax || by <= ay) return;
  const k = e.res;
  g.drawImage(e.canvas, (ax - box.x) * k, (ay - box.y) * k, (bx - ax) * k, (by - ay) * k, ax, ay, bx - ax, by - ay);
}
const step = (scale) => RES_STEPS.find((s) => s >= scale * 0.92) ?? RES_STEPS[RES_STEPS.length - 1];

// The land: crowns, ridges, ledges. Cached at about the view's resolution.
export function drawLand(g, p, scale, x0 = 0, y0 = 0, x1 = p.size.w, y1 = p.size.h) {
  const box = landBox(p);
  const e = cached(`land|${p.key}`, box.w, box.h, step(scale), 10e6, (lg, res) => {
    lg.setTransform(res, 0, 0, res, -box.x * res, -box.y * res);
    lod = res >= 0.4 ? 1 : 0;
    paintLand(lg, p);
    lod = 1;
  });
  blit(g, e, box, x0, y0, x1, y1);
}
// The sky, live but cheap: the gradient and the sun are single fills over
// the visible part only, each cloud is a small cached sprite drawn at about
// its own size, and the birds are a few strokes. (Stretching one big cached
// sky over the screen was the slowest thing in a frame without a GPU.)
export function drawSkyFast(g, p, scale, x0 = 0, y0 = 0, x1 = p.size.w, y1 = p.size.h) {
  const { size } = p;
  const gr = g.createLinearGradient(0, 0, 0, size.h);
  for (const [c, t] of p.sky) gr.addColorStop(t, c);
  g.fillStyle = gr;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  // the sun's warmth only reaches so far, so it fills only that corner
  const R = Math.min(Math.max(size.w, size.h) * 0.7, 1400), sx = size.w * 0.05;
  if (x0 < sx + R && y0 < R) {
    const sun = g.createRadialGradient(sx, 0, 0, sx, 0, R);
    sun.addColorStop(0, `rgba(255,244,207,${(0.42 * p.time.light) / 0.55})`);
    sun.addColorStop(1, 'rgba(255,244,207,0)');
    g.fillStyle = sun;
    g.fillRect(x0, y0, Math.min(x1, sx + R) - x0, Math.min(y1, R) - y0);
  }
  const res = step(scale);
  p.clouds.forEach((c, i) => {
    const bx = c.x - c.w * 0.62, by = c.y - c.w * 0.16, bw = c.w * 1.24, bh = c.w * 0.32;
    if (bx > x1 || bx + bw < x0 || by > y1 || by + bh < y0) return;
    const e = cached(`cloud|${p.key}|${i}`, bw, bh, res, 2e6, (cg, k) => {
      cg.setTransform(k, 0, 0, k, -bx * k, -by * k);
      cloud(cg, c, p.time);
    });
    g.drawImage(e.canvas, bx, by, bw, bh);
  });
  if (p.birds.length) birds(g, p.birds);
}

function weightedPicker(r, weights) {
  const w = { ...BASE_WEIGHTS, ...weights };
  const keys = Object.keys(w), total = keys.reduce((s, k) => s + w[k], 0);
  return () => {
    let x = r() * total;
    for (const k of keys) if ((x -= w[k]) < 0) return k;
    return keys[0];
  };
}

// A crown: a few overlapping blobs, shaded to the lower right and lit from
// the upper left, so a row of them reads as trees and not as confetti. The
// shapes come from a small fixed library (unit size, reused by transform), and
// the light is the same shape shrunk toward the upper left (no clipping), so
// thousands of crowns stay cheap. `lod` drops the light at thumbnail sizes.
let SHAPES = null; // built on first use (this module also loads in node, without Path2D)
const makeShapes = () => {
  const r = rng(424242), out = [];
  for (let s = 0; s < 32; s++) {
    const path = new Path2D(), n = 3 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const bx = (r() - 0.5) * 0.55, by = (r() - 0.5) * 0.45 - (i === 0 ? 0.12 : 0);
      const rx = 0.26 + r() * 0.16, ry = 0.28 + r() * 0.18;
      path.moveTo(bx + rx, by);
      path.ellipse(bx, by, rx, ry, (r() - 0.5) * 0.6, 0, TAU);
    }
    out.push(path);
  }
  return out;
};
let lod = 1; // 0 = thumbnail: no light pass
function crown(g, x, y, w, h, col, depth, r, light) {
  SHAPES ??= makeShapes();
  const path = SHAPES[Math.floor(r() * SHAPES.length)];
  g.save();
  g.translate(x, y);
  g.scale(w, h);
  g.translate(0.07, 0.08);
  g.fillStyle = mix(col, LAND.woodland, depth > 0.5 ? 0.38 : 0.33);
  g.fill(path);
  g.translate(-0.07, -0.08);
  g.fillStyle = col;
  g.fill(path);
  if (light > 0 && lod) {
    g.globalAlpha = light;
    g.translate(-0.1, -0.13);
    g.scale(0.62, 0.6);
    g.fillStyle = mix(col, '#F5C755', 0.3);
    g.fill(path);
  }
  g.restore();
}

// an irregular contour across the board: y(x) around `base`, amplitude `amp`
function contour(r, w, base, amp, step) {
  const pts = [];
  for (let x = -step; x <= w + step * 2; x += step * (0.6 + r() * 0.8)) pts.push([x, base + (r() - 0.5) * 2 * amp]);
  return pts;
}
function fillContour(g, pts, bottom, color) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(pts[0][0], bottom);
  g.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    g.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  g.lineTo(pts[pts.length - 1][0], bottom);
  g.closePath();
  g.fill();
}

function paintLand(g, p) {
  const { size, H, yH, pre } = p;
  const r = rng(p.landSeed);
  const W = size.w, B = size.h;
  const horizon = p.sky[p.sky.length - 1][0];
  const haze = mix(horizon, LAND.farRidge, 0.35);
  const pick = weightedPicker(r, pre.weights);
  const light = p.time.light;
  const shade = pre.shade ?? 0;
  const atDepth = (c, d) => mix(mix(c, haze, (1 - d) * 0.8), LAND.woodland, shade * d);

  // far ridge (the far shore when there's water)
  const amp = pre.rolling ? H * 0.12 : H * 0.07;
  fillContour(g, contour(r, W, yH - H * 0.04, amp, H * 0.5), B, mix(LAND.farRidge, haze, 0.35));

  // water: Lake Ontario from the brow, the marsh at Cootes Paradise
  if (pre.water) {
    const wy = yH + H * (pre.water === 'lake' ? 0.04 : 0.1), wh = H * (pre.water === 'lake' ? 0.16 : 0.14);
    g.fillStyle = mix(LAND.lake, haze, 0.3);
    g.fillRect(0, wy, W, wh);
    g.fillStyle = mix('#ffffff', LAND.lake, 0.35);
    for (let i = 0; i < W / 60; i++) g.fillRect(r() * W, wy + r() * wh * 0.8, 8 + r() * 30, Math.max(0.8, H * 0.006));
    if (pre.skyline) {
      // the city along the lakeshore: quiet blocks, a few towers
      const x0 = W * (0.45 + r() * 0.15), x1 = Math.min(W, x0 + W * 0.35);
      g.fillStyle = mix('#6d6f86', haze, 0.4);
      for (let x = x0; x < x1;) {
        const bw = H * (0.02 + r() * 0.035), bh = H * (0.03 + (r() < 0.2 ? 0.12 : 0.05) * r());
        g.fillRect(x, wy + wh - bh, bw, bh);
        x += bw + H * 0.006;
      }
    }
  }
  // middle ridge, its long valley shadow, and the hazy far forest
  const mid = contour(r, W, yH + H * (pre.water ? 0.24 : 0.16), amp * 0.9, H * 0.6);
  fillContour(g, mid, B, mix(LAND.middleRidge, haze, 0.2));
  forestRow(g, r, p, pick, { base: yH + H * (pre.water ? 0.34 : 0.3), size: [0.08, 0.13], depth: 0.3, light: light * 0.5, atDepth });
  if (pre.reeds) reeds(g, r, W, yH + H * 0.24, H);
  g.globalAlpha = 0.35;
  fillContour(g, contour(r, W, yH + H * 0.42, H * 0.04, H * 0.8), B, LAND.deepShadow);
  g.globalAlpha = 1;
  fillContour(g, contour(r, W, yH + H * 0.48, H * 0.05, H * 0.6), B, atDepth(LAND.distantForest, 0.55));

  // the nearer forest, then limestone (so the front row stands before it)
  forestRow(g, r, p, pick, { base: yH + H * 0.55, size: [0.13, 0.22], depth: 0.65, light, atDepth, dense: pre.dense });
  fillContour(g, contour(r, W, yH + H * 0.72, H * 0.04, H * 0.5), B, atDepth(LAND.shadedForest, 0.85));
  const built = pre.town ? town(g, r, p) : { spans: [] };
  for (const side of p.cliffs) ledges(g, r, p, side, pick, atDepth);
  g.fillStyle = LAND.deepShadow;
  g.fillRect(0, B - H * 0.12, W, H * 0.12);
  forestRow(g, r, p, pick, { base: yH + H * 0.84, size: [0.18, 0.32], depth: 1, light, atDepth, dense: pre.dense, gaps: built.spans });
  const tint = p.time.tint;
  if (tint) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = tint; g.fillRect(0, yH - p.rise - H, W, H * 2 + p.rise); g.globalCompositeOperation = 'source-over'; }

}

function forestRow(g, r, p, pick, o) {
  const { size, H } = p;
  let stand = null, left = 0;
  for (let x = -H * 0.2; x < size.w + H * 0.2;) {
    if (left <= 0) {
      // a stand: one dominant colour, its neighbours varying around it
      stand = pick();
      left = 5 + Math.floor(r() * 9);
    }
    left--;
    const w = H * (o.size[0] + r() * (o.size[1] - o.size[0])), h = w * (0.85 + r() * 0.4);
    let k = stand;
    const roll = r();
    if (WARM.includes(stand) && roll < 0.22) {
      const i = WARM.indexOf(stand) + (r() < 0.5 ? -1 : 1);
      k = WARM[clamp(i, 0, WARM.length - 1)];
    } else if (roll > 0.95) k = r() < 0.5 ? 'green' : 'ever';
    const y = o.base + Math.sin(x / (H * 1.7) + p.seed) * H * 0.04 + (r() - 0.5) * H * 0.06;
    // the front row thins out in front of the town, so the houses show
    // in front of the town the front row is low shrubs, so the houses show
    const low = o.gaps?.some(([a, b]) => x > a && x < b) && r() < 0.85;
    const sw = low ? w * 0.5 : w, sh = low ? h * 0.42 : h, sy = low ? y + H * 0.1 : y;
    if (r() > 0.08) crown(g, x, sy, sw, sh, o.atDepth(F[k], o.depth), o.depth, r, o.light);
    x += w * (o.dense ? 0.42 : 0.5 + r() * 0.25);
  }
}

// the colour that becomes warm window gold once `tint` (rgba) is laid over it
function litColor(tint) {
  const target = rgbOf('#f5c755');
  const m = tint && tint.match(/rgba\((\d+),(\d+),(\d+),([\d.]+)\)/);
  if (!m) return '#f5c755';
  const a = +m[4], t = [+m[1], +m[2], +m[3]];
  return '#' + target.map((v, i) => hex2((v - t[i] * a) / (1 - a))).join('');
}

// Old Town: an abstract little town on the valley floor, not a map of any
// real one. Houses with pitched roofs, a few flat-roofed blocks, a spire,
// in brick, limestone and slate, with rows of small windows. Returns where
// it stands, so the front row of trees can thin out there.
function town(g, r, p) {
  const { size, H, yH } = p, W = size.w;
  const WALLS = ['#b7745c', '#a8644e', '#d8c6ad', '#c9b293', '#9e8a7a', '#c08a6a'];
  const ROOFS = ['#5f6670', '#6b4a3c', '#4f5560', '#7a4a3a'];
  const base = yH + H * 0.76;
  const spans = [];
  // one or two clusters, denser in the middle of each
  const clusters = 1 + (W > 1400 ? 1 : 0) + (r() < 0.4 ? 1 : 0);
  for (let c = 0; c < clusters; c++) {
    const cx = W * (0.12 + r() * 0.76), spread = Math.min(W * 0.2, H * 2.2);
    spans.push([cx - spread * 1.1, cx + spread * 1.1]);
    const n = 8 + Math.floor(r() * 7);
    const list = [];
    for (let i = 0; i < n; i++) {
      const t = (r() + r()) / 2 - 0.5; // bunched toward the centre
      const x = cx + t * spread * 2, k = 1 - Math.abs(t);
      const kind = r() < 0.65 ? 'house' : 'block';
      const w = H * (0.1 + r() * 0.1) * (kind === 'block' ? 1.2 : 1), h = H * (0.1 + r() * 0.12) * (0.7 + k * 0.5) * (kind === 'block' ? 1.4 : 1);
      list.push({ x, w, h, y: base + (r() - 0.5) * H * 0.1, kind });
    }
    if (r() < 0.8) list.push({ x: cx + (r() - 0.5) * spread * 0.4, w: H * 0.07, h: H * 0.36, y: base - H * 0.03, kind: 'spire' });
    list.sort((a, b) => a.y - b.y); // back rows first
    for (const b of list) {
      const x0 = b.x - b.w / 2, top = b.y - b.h;
      const wall = WALLS[Math.floor(r() * WALLS.length)], roof = ROOFS[Math.floor(r() * ROOFS.length)];
      g.fillStyle = wall;
      g.fillRect(x0, top, b.w, b.h);
      // the sunny side: light from the upper left
      g.fillStyle = mix(wall, '#291E1B', 0.22);
      g.fillRect(x0 + b.w * 0.62, top, b.w * 0.38, b.h);
      // a door at the foot of the houses
      if (b.kind === 'house') { g.fillStyle = mix(wall, '#35261F', 0.55); g.fillRect(x0 + b.w * 0.18, b.y - b.h * 0.3, b.w * 0.16, b.h * 0.3); }
      g.fillStyle = roof;
      if (b.kind === 'house') {
        g.beginPath(); g.moveTo(x0 - b.w * 0.08, top); g.lineTo(b.x, top - b.w * 0.45); g.lineTo(x0 + b.w * 1.08, top); g.fill();
        if (r() < 0.5) g.fillRect(x0 + b.w * 0.7, top - b.w * 0.42, b.w * 0.1, b.w * 0.25); // a chimney
      } else if (b.kind === 'block') {
        g.fillRect(x0 - b.w * 0.04, top - H * 0.008, b.w * 1.08, H * 0.012);
      } else {
        g.beginPath(); g.moveTo(x0, top); g.lineTo(b.x, top - b.h * 0.55); g.lineTo(x0 + b.w, top); g.fill();
      }
      // windows: a small grid, some lit at dusk
      const ww = Math.max(0.8, b.w * 0.12), wh = Math.max(0.8, b.h * (b.kind === 'spire' ? 0.08 : 0.14));
      const cols = b.kind === 'spire' ? 1 : Math.max(1, Math.floor(b.w / (ww * 2.6))), rows = Math.max(1, Math.floor(b.h / (wh * 2.4)));
      for (let ci = 0; ci < cols; ci++)
        for (let ri = 0; ri < rows; ri++) {
          const wx = x0 + (b.w * (ci + 0.5)) / cols - ww / 2, wy = top + (b.h * (ri + 0.35)) / rows;
          // some are lit in the evening. They're drawn here, in their place
          // behind the front trees, in a colour that comes out warm gold
          // after the time of day's wash goes over everything
          g.fillStyle = r() < (p.time.windows ?? 0) ? litColor(p.time.tint) : mix(wall, '#35261F', 0.45);
          g.fillRect(wx, wy, ww, wh);
        }
    }
  }
  return { spans };
}

function reeds(g, r, W, y, H) {
  g.save();
  g.strokeStyle = '#a88a52';
  g.lineWidth = Math.max(0.7, H * 0.008);
  g.globalAlpha = 0.8;
  for (let i = 0; i < W / 9; i++) {
    const x = r() * W, h = H * (0.03 + r() * 0.06);
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + h * 0.15, y - h * 0.5, x + h * (r() - 0.3) * 0.5, y - h);
    g.stroke();
  }
  g.restore();
}

// Limestone ledges: horizontal strata, lit from the upper left (a cliff on
// the right faces the light, one on the left is in its own shade), cracks,
// cedars clinging to the ledges, a little hanging colour, maybe falls.
function ledges(g, r, p, side, pick, atDepth) {
  const { size, H, yH, cliffW, rise, pre } = p;
  const top = yH - rise * 0.9, bottom = size.h - H * 0.2;
  const dir = side === 'left' ? 1 : -1, x0 = side === 'left' ? -12 : size.w + 12;
  const S = pre.paleStone ? { ...STONE, light: '#DCC8A8', middle: '#C1AA8E' } : STONE;
  // a few thick strata: the caprock on top reaches furthest (the escarpment's
  // overhang), the softer beds under it are cut back, the face is ragged
  const n = 4 + Math.floor(r() * 3);
  const ws = Array.from({ length: n }, (_, i) => (i === 0 ? 1.3 : 0.7 + r() * 0.8));
  const tot = ws.reduce((a, b) => a + b, 0);
  let y = top;
  const lips = [];
  for (let i = 0; i < n; i++) {
    const hh = ((bottom - top) * ws[i]) / tot;
    const reach = cliffW * (i === 0 ? 1 : 0.72 + r() * 0.16 - (i === 1 ? 0.06 : 0));
    const face = [];
    const steps = 3 + Math.floor(r() * 3);
    for (let k = 0; k <= steps; k++) face.push([x0 + dir * (reach + (r() - 0.5) * cliffW * 0.12), y + (hh * k) / steps]);
    const poly = new Path2D();
    poly.moveTo(x0, y);
    for (const [fx, fy] of face) poly.lineTo(fx, fy);
    poly.lineTo(x0, y + hh);
    poly.closePath();
    g.fillStyle = i === 0 ? S.light : i % 2 ? S.middle : mix(S.light, S.middle, 0.5);
    g.fill(poly);
    g.save();
    g.clip(poly);
    // light from the upper left: the top of each bed catches it, a right-hand
    // cliff's face is lit, a left-hand one is in its own shade
    g.fillStyle = S.highlight;
    g.fillRect(Math.min(x0, x0 + dir * reach * 1.2), y, reach * 1.2, Math.max(1.2, hh * 0.16));
    g.globalAlpha = 0.55;
    g.fillStyle = side === 'left' ? S.shadow : S.highlight;
    for (const [fx, fy] of face) g.fillRect(fx - (side === 'left' ? cliffW * 0.16 : 0), fy - hh / steps, cliffW * 0.16, hh / steps + 1);
    g.globalAlpha = 1;
    // bedding lines and a few vertical joints
    g.fillStyle = mix(S.middle, S.shadow, 0.5);
    for (let k = 1; k < 3; k++) if (r() < 0.7) g.fillRect(Math.min(x0, x0 + dir * reach), y + hh * (k / 3 + (r() - 0.5) * 0.1), reach * 1.2, Math.max(0.7, H * 0.005));
    g.fillStyle = S.crevice;
    for (let k = 0; k < 3; k++) if (r() < 0.6) g.fillRect(x0 + dir * reach * (0.25 + r() * 0.65), y + hh * 0.1, Math.max(0.8, H * 0.009), hh * (0.5 + r() * 0.4));
    g.restore();
    // the dark seam under each bed
    g.fillStyle = S.crevice;
    g.fillRect(Math.min(x0, x0 + dir * reach), y + hh - Math.max(1, hh * 0.05), reach + cliffW * 0.06, Math.max(1, hh * 0.05));
    lips.push({ x: x0 + dir * reach, y, reach });
    y += hh;
  }
  // falls first, then cedars and hanging colour on top
  if (p.falls === side) {
    const fx = x0 + dir * cliffW * (0.5 + r() * 0.15), fw = H * 0.12, y0 = top + H * 0.02;
    g.fillStyle = '#eef6f8';
    g.beginPath();
    g.moveTo(fx - fw * 0.4, y0);
    g.lineTo(fx + fw * 0.4, y0);
    g.lineTo(fx + fw * 0.6, bottom);
    g.lineTo(fx - fw * 0.6, bottom);
    g.fill();
    g.fillStyle = '#a9c3d6';
    for (let k = 0; k < 7; k++) g.fillRect(fx - fw * 0.45 + fw * 0.9 * r(), y0 + r() * (bottom - y0) * 0.5, Math.max(0.8, fw * 0.07), (bottom - y0) * (0.2 + r() * 0.35));
    g.fillStyle = '#ffffff';
    for (let k = 0; k < 8; k++) { g.beginPath(); g.ellipse(fx + (r() - 0.5) * fw * 2.6, bottom - H * 0.01 + (r() - 0.5) * H * 0.03, fw * (0.35 + r() * 0.4), fw * 0.3, 0, 0, TAU); g.fill(); }
  }
  for (const l of lips) {
    const nc = 1 + Math.floor(r() * 2);
    for (let k = 0; k < nc; k++) if (r() < 0.75) cedar(g, l.x - dir * l.reach * (0.1 + r() * 0.5), l.y + 1, H * (0.08 + r() * 0.08), r);
    if (r() < 0.5) crown(g, l.x - dir * H * 0.01, l.y + H * 0.035, H * 0.09, H * 0.07, atDepth(F[pick()], 0.95), 0.9, r, 0.45);
  }
}
function cedar(g, x, y, h, r) {
  g.fillStyle = r() < 0.5 ? '#2f4330' : '#354C37';
  g.beginPath();
  for (let k = 0; k < 3; k++) {
    const ty = y - h * (0.35 + k * 0.3), wb = h * (0.34 - k * 0.08);
    g.moveTo(x - wb, y - h * k * 0.3);
    g.lineTo(x + (r() - 0.5) * h * 0.1, ty - h * 0.2);
    g.lineTo(x + wb, y - h * k * 0.3);
  }
  g.fill();
}

// The branch (Bruce Trail): a dark maple limb reaching in from a top corner,
// scarlet and orange leaves, a few lit gold. Cached like the land.
const branchCache = new Map();
export function drawBranch(g, p, scale) {
  if (!p.branch) return;
  const bw = clamp(p.size.w * 0.22, 150, 360), bh = bw * 0.6;
  const res = Math.min(3, Math.max(0.3, Math.ceil(scale * 4) / 4));
  const key = `${p.key}|${res}`;
  let c = branchCache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = Math.ceil(bw * res); c.height = Math.ceil(bh * res);
    const bg = c.getContext('2d');
    bg.setTransform(res, 0, 0, res, 0, 0);
    paintBranch(bg, bw, bh, rng(p.branchSeed));
    if (branchCache.size > 40) branchCache.clear();
    branchCache.set(key, c);
  }
  g.save();
  if (p.branch === 'right') { g.translate(p.size.w, 0); g.scale(-1, 1); }
  g.drawImage(c, 0, 0, bw, bh);
  g.restore();
}
function paintBranch(g, w, h, r) {
  g.strokeStyle = '#35261F';
  g.lineCap = 'round';
  const limb = (x0, y0, x1, y1, t, depth) => {
    g.lineWidth = t;
    const mx = (x0 + x1) / 2 + (r() - 0.5) * w * 0.08, my = (y0 + y1) / 2 + h * 0.06;
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x1, y1); g.stroke();
    const tips = [[x1, y1]];
    if (depth > 0) {
      for (let k = 0; k < 2; k++) {
        const t2 = 0.35 + r() * 0.4, sx = x0 + (x1 - x0) * t2, sy = y0 + (y1 - y0) * t2;
        const a = Math.atan2(y1 - y0, x1 - x0) + (k ? 0.7 : -0.5) + (r() - 0.5) * 0.4, L = Math.hypot(x1 - x0, y1 - y0) * (0.35 + r() * 0.2);
        tips.push(...limb(sx, sy, sx + Math.cos(a) * L, sy + Math.sin(a) * L, t * 0.55, depth - 1));
      }
    }
    return tips;
  };
  const tips = limb(-5, h * 0.04, w * 0.88, h * 0.4, Math.max(3, h * 0.085), 2);
  const COLS = ['#C83B22', '#B83220', '#D94826', '#C65D24', '#A84925', '#E9A52D'];
  for (const [tx, ty] of tips) {
    const n = 7 + Math.floor(r() * 5);
    for (let k = 0; k < n; k++) {
      const a = r() * TAU, d = h * 0.03 + r() * h * 0.15;
      const c = r() < 0.12 ? '#F1C354' : COLS[Math.floor(r() * COLS.length)];
      mapleLeaf(g, tx + Math.cos(a) * d, ty + Math.sin(a) * d * 0.7, h * (0.07 + r() * 0.045), a + Math.PI / 2 + (r() - 0.5), c);
    }
  }
}
export function branchBox(size) {
  const bw = clamp(size.w * 0.22, 150, 360);
  return { w: bw, h: bw * 0.6 };
}
export function cliffBox(size) {
  const H = clamp(size.h * 0.22, 90, 320);
  return { w: clamp(size.w * 0.12, 80, 260) * 1.1 + 20, top: size.h - H - H * 1.5 - 20 };
}
