// Page framing: the escarpment around the edges of the menu pages. A maple
// limb reaching in at the upper left, golden leaves, cedars and limestone at
// the right, low hills along the bottom, and now and then a leaf drifting
// down in a margin. All of it lives outside the content column, is hidden
// from assistive technology, and goes away where the margins are too narrow
// (style.css), during play and editing, and (the drifting leaves) when the
// device asks for reduced motion or the tab is hidden.
//
// The art is generated once from a fixed seed, as SVG, from the same maple
// leaf as the scenery (scenery.js MAPLE).
import { MAPLE } from './scenery.js';

const HALF_N = (MAPLE.length + 1) / 2; // the right half, tip included

const NS = 'http://www.w3.org/2000/svg';
const leafD = MAPLE.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 10).toFixed(2)} ${(y * 10).toFixed(2)}`).join('') + 'Z';
// the left half, for the light falling from the upper left
const halfD = 'M0 -10' + MAPLE.slice(HALF_N).reverse().map(([x, y]) => `L${(x * 10).toFixed(2)} ${(y * 10).toFixed(2)}`).join('') + 'L0 4.2Z';
export const MAPLE_PATH = leafD;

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
const leafSvg = (x, y, s, a, fill, lit = 0.28) =>
  `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(0)}) scale(${(s / 10).toFixed(3)})">` +
  `<path d="${leafD}" fill="${fill}"/><path d="${halfD}" fill="#ffe2b0" fill-opacity="${lit}"/>` +
  `<path d="M0 3 L0.4 9.5" stroke="${fill}" stroke-width="0.9"/></g>`;

const REDS = ['#B83220', '#C83B22', '#D94826', '#C65D24', '#A84925', '#8F3026'];
const GOLDS = ['#E9A52D', '#F1C354', '#E47A25', '#D9A23A', '#C9862A'];

// the maple limb, upper left: dark wood, scarlet and orange clusters with
// gaps between them, a few leaves lit gold, a few strays past the canopy
function branchArt() {
  const r = rng(7);
  let wood = '', leaves = '';
  const limb = (x0, y0, x1, y1, w, depth) => {
    const mx = (x0 + x1) / 2 + (r() - 0.5) * 30, my = (y0 + y1) / 2 + 16;
    wood += `<path d="M${x0} ${y0} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}" stroke="#35261F" stroke-width="${w.toFixed(1)}" stroke-linecap="round" fill="none"/>`;
    const tips = [[x1, y1]];
    if (depth > 0) for (let k = 0; k < 2 + (depth > 1 ? 1 : 0); k++) {
      const t = 0.3 + r() * 0.5, sx = x0 + (x1 - x0) * t, sy = y0 + (y1 - y0) * t;
      const a = Math.atan2(y1 - y0, x1 - x0) + (k % 2 ? 0.75 : -0.55) + (r() - 0.5) * 0.5, L = Math.hypot(x1 - x0, y1 - y0) * (0.3 + r() * 0.25);
      tips.push(...limb(sx, sy, sx + Math.cos(a) * L, sy + Math.sin(a) * L, w * 0.55, depth - 1));
    }
    return tips;
  };
  const tips = limb(-20, 30, 330, 210, 15, 2);
  tips.forEach(([tx, ty], i) => {
    if (i % 4 === 3) return; // an opening between clusters
    const n = 7 + Math.floor(r() * 7);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, d = 6 + r() * 34;
      const fill = r() < 0.12 ? GOLDS[Math.floor(r() * 2)] : REDS[Math.floor(r() * REDS.length)];
      leaves += leafSvg(tx + Math.cos(a) * d, ty + Math.sin(a) * d * 0.8, 15 + r() * 10, (a * 180) / Math.PI + 90 + (r() - 0.5) * 60, fill);
    }
  });
  for (let k = 0; k < 4; k++) leaves += leafSvg(60 + r() * 280, 250 + r() * 120, 12 + r() * 6, r() * 360, REDS[Math.floor(r() * 4)]);
  return `<svg viewBox="0 0 380 400" xmlns="${NS}">${wood}${leaves}</svg>`;
}

// the right edge: lighter, golden and ochre, a few dark cedar sprays, pale
// limestone ledges at the foot
function rightArt() {
  const r = rng(11);
  let out = '';
  // limestone at the bottom: layered beds, lit on top
  // the caprock juts furthest; softer beds below are cut back and ragged
  let y = 640;
  const beds = [[200, 46, '#CEB89A'], [150, 30, '#AD957D'], [170, 38, '#BBA488'], [215, 34, '#AD957D'], [290, 70, '#C2AC90']];
  for (const [w, h, fill] of beds) {
    const x = 300 - w;
    let d = `M310 ${y} L${x + 6} ${y}`;
    const n = 4;
    for (let k = 1; k <= n; k++) d += ` L${(x + (r() - 0.4) * 16).toFixed(1)} ${(y + (h * k) / n).toFixed(1)}`;
    d += ` L310 ${y + h}Z`;
    out += `<path d="${d}" fill="${fill}"/>`;
    out += `<path d="M${x + 6} ${y} L310 ${y} L310 ${y + h * 0.16} L${x + 4} ${y + h * 0.16}Z" fill="#E9D3AF"/>`;
    out += `<path d="M${x + 10} ${y + h * 0.6} L310 ${y + h * 0.6} L310 ${y + h} L${x + 6} ${y + h}Z" fill="#796352" fill-opacity=".22"/>`;
    for (let k = 0; k < 3; k++) { const cx = x + 20 + r() * (w - 30); out += `<rect x="${cx.toFixed(1)}" y="${(y + h * 0.25).toFixed(1)}" width="1.6" height="${(h * (0.35 + r() * 0.4)).toFixed(1)}" fill="#493A33" fill-opacity=".7"/>`; }
    out += `<rect x="${x}" y="${y + h - 2}" width="${w + 10}" height="2.2" fill="#493A33"/>`;
    y += h;
  }
  // cedars growing from the ledges
  const cedar = (x, yb, h) => {
    let p = '';
    for (let k = 0; k < 4; k++) {
      const yy = yb - k * h * 0.24, wb = h * (0.36 - k * 0.07);
      p += `M${x - wb} ${yy} L${x + (r() - 0.5) * 4} ${yy - h * 0.38} L${x + wb} ${yy}Z`;
    }
    return `<path d="${p}" fill="${r() < 0.5 ? '#2f4330' : '#354C37'}"/>`;
  };
  out += cedar(205, 640, 70) + cedar(150, 674, 52) + cedar(250, 700, 44);
  // golden leaves, sparser than the left
  const clusters = [[230, 300], [180, 420], [260, 520], [120, 560]];
  for (const [cx, cy] of clusters) {
    const n = 5 + Math.floor(r() * 5);
    for (let k = 0; k < n; k++) out += leafSvg(cx + (r() - 0.5) * 70, cy + (r() - 0.5) * 50, 12 + r() * 9, r() * 360, GOLDS[Math.floor(r() * GOLDS.length)], 0.22);
  }
  out = `<path d="M300 260 Q240 330 200 430 Q170 500 120 560" stroke="#4a3528" stroke-width="5" fill="none" stroke-linecap="round"/>` + out;
  return `<svg viewBox="0 0 300 900" preserveAspectRatio="xMaxYMax meet" xmlns="${NS}">${out}</svg>`;
}

// low rolling forest along the bottom, faded so it never competes
function hillsArt() {
  const r = rng(5);
  const ridge = (base, amp, step, fill) => {
    let d = `M0 160 L0 ${base}`;
    for (let x = 0; x <= 1600 + step; x += step * (0.6 + r() * 0.8)) d += ` Q${(x - step / 2).toFixed(0)} ${(base - amp * r()).toFixed(0)} ${x.toFixed(0)} ${(base - amp * 0.5 * r()).toFixed(0)}`;
    return `<path d="${d} L1600 160Z" fill="${fill}"/>`;
  };
  let crowns = '';
  const cols = ['#C9A58A', '#B98C78', '#AFA27E', '#C7B08C', '#A99098', '#B7967E'];
  let stand = cols[0];
  for (let x = -10; x < 1620; x += 9 + r() * 8) {
    if (r() < 0.12) stand = cols[Math.floor(r() * cols.length)];
    crowns += `<ellipse cx="${x.toFixed(0)}" cy="${(118 + r() * 14).toFixed(0)}" rx="${(8 + r() * 7).toFixed(1)}" ry="${(7 + r() * 6).toFixed(1)}" fill="${stand}"/>`;
  }
  return `<svg viewBox="0 0 1600 160" preserveAspectRatio="none" xmlns="${NS}">` +
    ridge(80, 30, 120, '#C9BEC6') + ridge(104, 24, 90, '#BBA9AE') + crowns + `<rect y="128" width="1600" height="40" fill="#B49A8E"/></svg>`;
}

// two or three leaves at rest, beside a heading
export function restingLeaves() {
  const s = document.createElement('span');
  s.className = 'resting';
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 40 24" xmlns="${NS}">${leafSvg(12, 14, 9, -30, '#C83B22')}${leafSvg(26, 15, 8, 40, '#E9A52D')}${leafSvg(19, 9, 6, 10, '#C65D24')}</svg>`;
  return s;
}
// the wordmark's leaf, spinning away past the final r
export function brandLeaf() {
  const s = document.createElement('span');
  s.className = 'brandLeaf';
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="-11 -11 22 22" xmlns="${NS}">${leafSvg(0, 0, 9, 28, '#B83220', 0.25)}</svg>`;
  return s;
}

export function initDecor(app) {
  const make = (cls, html) => {
    const d = document.createElement('div');
    d.className = 'decor ' + cls;
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = html;
    app.prepend(d);
    return d;
  };
  make('decorHills', hillsArt());
  make('decorRight', rightArt());
  const left = make('decorLeft', branchArt());
  startDrift(left);
}

// One to four leaves at a time, with quiet spells between, each starting near
// the branch or the right edge and falling through the margin.
function startDrift(left) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const COLORS = ['#C83B22', '#D94826', '#E47A25', '#E9A52D', '#F1C354', '#B83220'];
  const live = new Set();
  let timer = 0;
  const canDrift = () => !reduce.matches && !document.hidden && getComputedStyle(left).display !== 'none' && left.getBoundingClientRect().width > 60;
  function spawn() {
    if (!canDrift() || live.size >= 4) return;
    const fromLeft = Math.random() < 0.7;
    const margin = Math.max(0, (innerWidth - 1100) / 2 - 30);
    if (margin < 50) return;
    const x = fromLeft ? 20 + Math.random() * (margin - 40) : innerWidth - margin + Math.random() * (margin - 40);
    const size = 12 + Math.random() * 16, dur = 12000 + Math.random() * 12000;
    const el = document.createElement('div');
    el.className = 'driftLeaf';
    el.setAttribute('aria-hidden', 'true');
    el.style.left = `${x}px`;
    el.style.width = el.style.height = `${size}px`;
    el.innerHTML = `<svg viewBox="-11 -11 22 22" xmlns="${NS}">${leafSvg(0, 0, 9, 0, COLORS[Math.floor(Math.random() * COLORS.length)], 0.25)}</svg>`;
    document.body.append(el);
    live.add(el);
    const sway = 20 + Math.random() * 40, turn = (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 400);
    const startY = fromLeft ? 80 + Math.random() * 160 : 120 + Math.random() * 200;
    const frames = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const dx = Math.sin(t * Math.PI * (2 + Math.random())) * sway * (Math.random() < 0.15 ? -1 : 1);
      frames.push({ transform: `translate(${dx.toFixed(1)}px, ${(startY + t * (innerHeight - startY + 40)).toFixed(0)}px) rotate(${(turn * t).toFixed(0)}deg) rotateX(${(t * 540).toFixed(0)}deg)`, opacity: k === 0 ? 0 : k === 8 ? 0 : 0.9 });
    }
    const anim = el.animate(frames, { duration: dur, easing: 'linear' });
    anim.onfinish = anim.oncancel = () => { el.remove(); live.delete(el); };
  }
  function tick() {
    // groups of one to three, then a quiet pause
    if (canDrift()) {
      const n = 1 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) setTimeout(spawn, k * (1500 + Math.random() * 2500));
    }
    timer = setTimeout(tick, 9000 + Math.random() * 12000);
  }
  const stopAll = () => { for (const el of live) el.getAnimations().forEach((a) => a.cancel()); };
  reduce.addEventListener?.('change', () => reduce.matches && stopAll());
  document.addEventListener('visibilitychange', () => document.hidden && stopAll());
  timer = setTimeout(tick, 2500);
  return () => { clearTimeout(timer); stopAll(); };
}
