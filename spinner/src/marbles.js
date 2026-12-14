// Marbles: what you roll with. A marble is {rarity, seed, colors?}: the server
// rolls the rarity and seed when a win drops one, and this file grows the same
// design from them on every client, so a marble is never stored as pixels.
// `colors` is the owner's recolour: it swaps colours, never the pattern, so a
// rare pattern stays rare.
//
// The patterns come from marble-run's drawCustomMarble (core, rings, radials,
// bands, dots), drawn matte here to match the board: flat fills, no gradients,
// no gloss. Rarity decides how much pattern a marble gets:
//   common     base, rim and one quiet pattern (a few dots or a ring)
//   uncommon   two patterns, or a pattern and a core
//   rare       radials or bands, with a core
//   epic       two bold patterns and a second accent colour
//   legendary  marbled veins over a pattern, from the rarest palettes
// null (no marble chosen) is the conker everyone starts with.
import { TAU } from './core.js';

export const RARITIES = [
  { key: 'common', label: 'Common' },
  { key: 'uncommon', label: 'Uncommon' },
  { key: 'rare', label: 'Rare' },
  { key: 'epic', label: 'Epic' },
  { key: 'legendary', label: 'Legendary' },
];
export const rarityOf = (key) => RARITIES.find((r) => r.key === key) ?? RARITIES[0];
export const rarityRank = (key) => Math.max(0, RARITIES.findIndex((r) => r.key === key));

// Palettes: [name, base, edge, accent, accent2, core]. Matte, autumn-leaning,
// each one a place or a thing. The last few only appear on legendaries.
const PALETTES = [
  ['Maple', '#c8322a', '#7a1a14', '#f2c9a0', '#e47b17', '#fbe3c4'],
  ['Tamarack', '#de9a2a', '#8f5a12', '#fff1d0', '#c8322a', '#5a3a1a'],
  ['Lakeshore', '#5d7fa8', '#2f4a6b', '#e6eef5', '#9fb6cf', '#f4e6d4'],
  ['Hemlock', '#556b3a', '#2f3d1f', '#d9d2a0', '#8a9a5b', '#efe6c8'],
  ['Limestone', '#d8c6ad', '#9a8166', '#6e5646', '#b8a088', '#f5ede0'],
  ['Plum', '#7d4a6e', '#4a2540', '#e8c8dc', '#c08aa8', '#f5e1ec'],
  ['Birch', '#efe8dc', '#b9ab98', '#3a2e28', '#8a7a68', '#d9cbb6'],
  ['Ember', '#a83a1e', '#5a1c0e', '#ffb35c', '#ffd89a', '#3a1a10'],
  ['Slate', '#5f6670', '#33383f', '#c9ced4', '#9aa2ab', '#e8eaec'],
  ['Cranberry', '#8f1e2c', '#4e0f18', '#f2b8c0', '#d9606f', '#fbe4e7'],
  ['Meadow', '#9aab5a', '#5c6a2c', '#fff6c8', '#d8a23f', '#f7f0d0'],
  ['Dusk', '#b98aa8', '#6f4a64', '#f6dccb', '#8a9cc8', '#fdf0e6'],
  ['Walnut', '#6a4630', '#3a2418', '#d9a877', '#a8724a', '#f0d9bc'],
  ['Sumac', '#b5332e', '#5e1513', '#f3d27a', '#7a2a1c', '#fff2cc'],
  // legendary only
  ['Harvest Moon', '#f0b04a', '#a8601a', '#fff4dc', '#c8322a', '#fff9ec'],
  ['Escarpment', '#cdb79a', '#6e5646', '#4a3a30', '#c8322a', '#f4ead8'],
  ['First Frost', '#dfe9ef', '#8fa8b8', '#5d7fa8', '#ffffff', '#f6fbff'],
  ['Aurora', '#3e6b6a', '#1e3a3a', '#9fe0c8', '#d8b4f0', '#e8fff6'],
];
const COMMON_PALETTES = PALETTES.length - 4;

const NOUNS = {
  dots: ['Speckle', 'Freckle', 'Seed'],
  rings: ['Ring', 'Ripple', 'Halo'],
  radials: ['Star', 'Spoke', 'Burst'],
  bands: ['Stripe', 'Band', 'Ribbon'],
  core: ['Heart', 'Eye', 'Pip'],
  veins: ['Marble', 'Agate', 'Swirl'],
};

// mulberry32: a tiny seeded generator, the same on every client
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

// The design a marble spec draws as. Memoized: specs are tiny, designs are reused every frame.
const cache = new Map();
export function marbleDesign(spec) {
  if (!spec) return null;
  const key = `${spec.rarity}:${spec.seed}:${spec.colors ? JSON.stringify(spec.colors) : ''}`;
  let d = cache.get(key);
  if (!d) {
    d = grow(spec);
    if (cache.size > 300) cache.clear();
    cache.set(key, d);
  }
  return d;
}

function grow({ rarity, seed, colors }) {
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const between = (a, b) => Math.round(a + r() * (b - a));
  const rank = rarityRank(rarity);
  const pal = rank === 4 && r() < 0.75 ? PALETTES[COMMON_PALETTES + Math.floor(r() * 4)] : PALETTES[Math.floor(r() * COMMON_PALETTES)];
  const [palName, base, edge, accent, accent2, core] = pal;
  const c = { base, edge, accent, accent2, core, ...(colors ?? {}) };
  const d = { rarity, base: c.base, edge: c.edge, colors: c, palette: palName };

  // which patterns, by rarity
  const quiet = ['dots', 'rings'], bold = ['radials', 'bands'];
  let pats = [];
  if (rank === 0) pats = [pick(quiet)];
  else if (rank === 1) pats = r() < 0.5 ? [pick(quiet), 'core'] : ['dots', 'rings'];
  else if (rank === 2) pats = [pick(bold), 'core'];
  else if (rank === 3) pats = r() < 0.5 ? ['radials', 'bands', 'core'] : [pick(bold), 'rings', 'core'];
  else pats = ['veins', pick([...bold, 'rings']), 'core'];

  const second = rank >= 3; // epic and up use the second accent for one pattern
  for (const p of pats) {
    const col = second && p !== pats[0] && p !== 'core' ? c.accent2 : c.accent;
    if (p === 'dots') d.dots = { col, n: between(rank ? 10 : 5, rank ? 22 : 9), op: 0.9, seed: between(1, 9999) };
    if (p === 'rings') d.rings = { col, n: between(1, rank >= 1 ? 3 : 2), op: 0.85 };
    if (p === 'radials') d.radials = { col, n: between(4, 9), op: 0.9, crv: (r() - 0.5) * 1.4 };
    if (p === 'bands') d.bands = { col, n: between(2, 5), op: 0.85, crv: (r() - 0.5) * 1.2 };
    if (p === 'core') d.core = { col: c.core, size: 0.22 + r() * 0.16 };
    if (p === 'veins') d.veins = { col: c.accent2, n: between(3, 5), seed: between(1, 9999) };
  }
  const head = pats.find((p) => p !== 'core') ?? 'core';
  d.name = `${palName} ${pick(NOUNS[head])}`;
  return d;
}

// Draw a marble of radius R at (x, y), turned by `a` (the ball's rotation),
// so everything but the rim rolls with it. d = marbleDesign(spec); null draws the conker.
export function drawMarble(ctx, x, y, R, d, a = 0) {
  if (!d) return drawConker(ctx, x, y, R, a);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = d.base;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TAU);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.rotate(a);
  const lw = Math.max(1, R * 0.09);

  if (d.bands) {
    ctx.globalAlpha = d.bands.op;
    ctx.fillStyle = d.bands.col;
    const sp = (R * 2) / d.bands.n, bh = Math.max(1.2, sp * 0.32), cv = d.bands.crv * R;
    for (let i = 0; i < d.bands.n; i++) {
      const by = -R + sp * (i + 0.5);
      ctx.beginPath();
      ctx.moveTo(-R, by - bh / 2);
      ctx.quadraticCurveTo(0, by - bh / 2 + cv, R, by - bh / 2);
      ctx.lineTo(R, by + bh / 2);
      ctx.quadraticCurveTo(0, by + bh / 2 + cv, -R, by + bh / 2);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (d.veins) {
    // marbling: a few soft wandering lines across the stone
    const r = rng(d.veins.seed);
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = d.veins.col;
    ctx.lineCap = 'round';
    for (let i = 0; i < d.veins.n; i++) {
      ctx.lineWidth = lw * (0.6 + r() * 1.1);
      const y0 = (r() * 2 - 1) * R, y1 = (r() * 2 - 1) * R;
      ctx.beginPath();
      ctx.moveTo(-R, y0);
      ctx.bezierCurveTo(-R * 0.3, y0 + (r() - 0.5) * R * 1.6, R * 0.3, y1 + (r() - 0.5) * R * 1.6, R, y1);
      ctx.stroke();
    }
  }
  if (d.radials) {
    ctx.globalAlpha = d.radials.op;
    ctx.strokeStyle = d.radials.col;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    const cv = d.radials.crv * R * 0.6;
    for (let i = 0; i < d.radials.n; i++) {
      const an = (i / d.radials.n) * TAU, pp = an + Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(Math.cos(an) * R * 0.5 + Math.cos(pp) * cv, Math.sin(an) * R * 0.5 + Math.sin(pp) * cv, Math.cos(an) * R, Math.sin(an) * R);
      ctx.stroke();
    }
  }
  if (d.rings) {
    ctx.globalAlpha = d.rings.op;
    ctx.strokeStyle = d.rings.col;
    ctx.lineWidth = lw;
    // rings sit off-centre a little, so they visibly turn as the marble rolls
    for (let i = 1; i <= d.rings.n; i++) {
      ctx.beginPath();
      ctx.arc(R * 0.12, 0, (i / (d.rings.n + 1)) * R * 0.95, 0, TAU);
      ctx.stroke();
    }
  }
  if (d.dots) {
    const r = rng(d.dots.seed);
    ctx.globalAlpha = d.dots.op;
    ctx.fillStyle = d.dots.col;
    const ds = Math.max(0.9, R * 0.075);
    for (let i = 0; i < d.dots.n; i++) {
      const an = r() * TAU, dist = Math.sqrt(r()) * R * 0.85;
      ctx.beginPath();
      ctx.arc(Math.cos(an) * dist, Math.sin(an) * dist, ds, 0, TAU);
      ctx.fill();
    }
  }
  if (d.core) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = d.core.col;
    ctx.beginPath();
    ctx.arc(R * 0.1, 0, R * d.core.size, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  // the rim: a flat ring in the edge colour (round, so it needn't turn)
  ctx.strokeStyle = d.edge;
  ctx.lineWidth = Math.max(1, R * 0.16);
  ctx.beginPath();
  ctx.arc(0, 0, R - ctx.lineWidth / 2, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

// The starter: a conker, glossy brown with its pale patch.
const CONKER = { ball: '#4a2a18', hi: '#945c2b' };
export function drawConker(ctx, x, y, R, a = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = CONKER.ball;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TAU);
  ctx.fill();
  ctx.clip();
  ctx.rotate(a);
  ctx.fillStyle = CONKER.hi;
  ctx.beginPath();
  ctx.arc(R * 0.95, 0, R * 0.62, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-R * 0.42, -R * 0.3, Math.max(1, R * 0.13), 0, TAU);
  ctx.fill();
  // the light stays put while it rolls: a darker underside, a small golden
  // glint to the upper left, and a thin pale edge against dark foliage
  ctx.rotate(-a);
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#21110a';
  ctx.beginPath();
  ctx.arc(R * 0.35, R * 0.4, R * 0.95, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = '#f0c27a';
  ctx.beginPath();
  ctx.ellipse(-R * 0.4, -R * 0.42, R * 0.2, R * 0.13, -0.6, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = '#fff4d9';
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = Math.max(0.6, R * 0.09);
  ctx.beginPath();
  ctx.arc(x, y, R + ctx.lineWidth / 2, 0, TAU);
  ctx.stroke();
  ctx.restore();
}
export const CONKER_NAME = 'Conker';

// A marble alone on a small canvas (collection, win card, community cards).
export function marbleThumb(canvas, spec, cssSize = canvas.clientWidth || 48) {
  const r = Math.min(devicePixelRatio || 1, 2);
  canvas.width = canvas.height = Math.round(cssSize * r);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawMarble(ctx, canvas.width / 2, canvas.height / 2, canvas.width * 0.44, marbleDesign(spec), -0.5);
}

// Colours an owner can pick when recolouring: named steps, not a free picker.
export const SWATCHES = [
  '#c8322a', '#e47b17', '#de9a2a', '#f0d27a', '#9aab5a', '#556b3a', '#3e6b6a', '#5d7fa8',
  '#2f4a6b', '#7d4a6e', '#b98aa8', '#8f1e2c', '#6a4630', '#3a2418', '#5f6670', '#d8c6ad',
  '#efe8dc', '#fbf3ee', '#ffffff', '#1e1a18',
];
export const SLOTS = [
  { key: 'base', label: 'Body' },
  { key: 'edge', label: 'Rim' },
  { key: 'accent', label: 'Pattern' },
  { key: 'accent2', label: 'Second pattern' },
  { key: 'core', label: 'Core' },
];
// the slots a design actually uses (so the recolour panel only shows those)
export function slotsUsed(d) {
  if (!d) return [];
  const used = new Set(['base', 'edge']);
  for (const p of ['dots', 'rings', 'radials', 'bands', 'veins'])
    if (d[p]) used.add(d[p].col === d.colors.accent2 && d.colors.accent2 !== d.colors.accent ? 'accent2' : 'accent');
  if (d.core) used.add('core');
  return SLOTS.filter((s) => used.has(s.key));
}
