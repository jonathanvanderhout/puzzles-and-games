// Helpers every piece kind shares: number cleaning for normalize(), geometry,
// flat drawing primitives and the standard editor handles.
import { BOARD, BAR_T, PX, SPEEDS, TAU, clamp, round1, wrapAngle, speedOf } from '../core.js';
export { round1 };

// ---------------------------------------------------------------------------
// normalize helpers

export const num = (v, d) => (Number.isFinite(+v) ? +v : d);
export const pt = (p, d = { x: 0, y: 0 }) => ({ x: round1(num(p?.x, d.x)), y: round1(num(p?.y, d.y)) });
export const ang = (a, d = 0) => Math.round(wrapAngle(num(a, d)) * 10000) / 10000;
export const len = (v, d, lo = 40, hi = 3000) => round1(clamp(num(v, d), lo, hi));
export const oneOf = (v, options, d) => (options.some((o) => (o.key ?? o) === v) ? v : d);
export const speedKey = (s) => oneOf(s, SPEEDS, 'normal');
export const frac = (v) => Math.round(clamp(num(v, 0), 0, 1) * 1000) / 1000;

// ---------------------------------------------------------------------------
// geometry

export function rotate(p, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}
export function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
// a centred bar's two ends
export function barEnds(b, angle = b.angle) {
  const c = (Math.cos(angle) * b.len) / 2, s = (Math.sin(angle) * b.len) / 2;
  return [{ x: b.x - c, y: b.y - s }, { x: b.x + c, y: b.y + s }];
}
// a bar pivoting at one end (flippers, flaps, pendulums): pivot and tip
export function armTip(o, angle = o.angle, l = o.len) {
  return { x: o.x + Math.cos(angle) * l, y: o.y + Math.sin(angle) * l };
}
// is p within `pad` of a rotated w×h rectangle centred at c?
export function inRect(p, c, w, h, angle, pad = 0) {
  const q = rotate({ x: p.x - c.x, y: p.y - c.y }, -angle);
  return Math.abs(q.x) < w / 2 + pad && Math.abs(q.y) < h / 2 + pad;
}
// distance from p to a rotated rectangle (0 inside)
export function rectDist(p, c, w, h, angle) {
  const q = rotate({ x: p.x - c.x, y: p.y - c.y }, -angle);
  const dx = Math.max(0, Math.abs(q.x) - w / 2), dy = Math.max(0, Math.abs(q.y) - h / 2);
  return Math.hypot(dx, dy);
}
export const offBoard = (p, pad = 0, size = BOARD) => p.x < -pad || p.y < -pad || p.x > size.w + pad || p.y > size.h + pad;

// ---------------------------------------------------------------------------
// routes: blocks and moving goals slide along a polyline of waypoints given
// relative to the piece's x, y. A looped route returns to its origin.

export function normRoute(o, raw, defaultPath) {
  let path = (raw.path ?? defaultPath ?? []).map((p) => pt(p)).slice(0, 8);
  o.path = path;
  o.start = frac(raw.start);
  o.loop = !!raw.loop;
  o.speed = speedKey(raw.speed);
  return o;
}
export function routePoints(o) {
  const pts = [{ x: o.x, y: o.y }, ...(o.path ?? []).map((p) => ({ x: o.x + p.x, y: o.y + p.y }))];
  if (o.loop && pts.length > 1) pts.push({ x: o.x, y: o.y });
  return pts;
}
export function routeLength(o) {
  const pts = routePoints(o);
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return L;
}
export function routeAt(o, d) {
  const pts = routePoints(o);
  const L = routeLength(o);
  if (!L) return { ...pts[0] };
  d = o.loop ? ((d % L) + L) % L : clamp(d, 0, L);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= seg || i === pts.length - 1) {
      const t = seg ? Math.min(1, d / seg) : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    d -= seg;
  }
  return { ...pts.at(-1) };
}
export function routeProject(o, p) {
  const pts = routePoints(o);
  let best = { d: 0, dist: Infinity }, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, seg = Math.sqrt(l2);
    const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
    const dist = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (dist < best.dist) best = { d: acc + t * seg, dist };
    acc += seg;
  }
  return best.d;
}
export const routeStart = (o) => routeAt(o, o.start * routeLength(o));
export const hasRoute = (o) => (o.path?.length ?? 0) > 0 && routeLength(o) > 0;

// sim side of a route: advance a distance by one tick of input
export function routeStep(o, L, d, dir, rate) {
  d += dir * rate * speedOf(o.speed).mult;
  return o.loop ? ((d % L) + L) % L : clamp(d, 0, L);
}

// ---------------------------------------------------------------------------
// physics helpers (Rapier, metres)

export const m = (v) => v / PX;
export const barCollider = (R, l, t = BAR_T) => R.ColliderDesc.cuboid(m(l) / 2, m(t) / 2).setFriction(0.9);

// ---------------------------------------------------------------------------
// palette + flat drawing

// The palette, measured from a photo of the view from the Niagara Escarpment
// over the Hamilton valley to Lake Ontario in October. The sky runs from
// blue through lavender-grey to a peach horizon (lifted toward white here so
// the board stays calm); the pieces take the photo's own colours. Colour
// says what a piece does:
//   maple red     = you turn it          leaf gold       = you slide it
//   high-sky plum = it bounces           conifer olive   = the ball moves it
//   deep crimson  = it loses the ball    Lake Ontario    = the goal
// The ramps are bark, the ball a conker. Flat and matte: no glows.
//
// The board itself is a piece of the escarpment (scenery.js). Pieces sit on
// it lit from the upper left, like the land: a light top edge, a darker
// underside, and a thin ivory edge that keeps them clear of the brightest
// foliage. Pivots are brass.
export const COL = {
  void: '#e6d5bd', field: '#fff4d9', outline: '#fff4d9',
  dot: 'rgba(56,73,91,.10)', snapDot: 'rgba(56,73,91,.12)', edge: '#9c8064',
  goal: '#315f87', goalInner: '#80b7d6', goalHi: '#d5edf5', goalEdge: '#fff4d9',
  ramp: '#70452e', ice: '#dcecf4', rubber: '#a67f9a', spring: '#8d5a7c',
  spinner: '#cb3923', spinnerInk: '#8d291c', hub: '#eec067', pin: '#694022',
  block: '#e9a52d', blockLine: '#a8661a', blockInk: '#4f2e08', route: '#b0701c',
  belt: '#5a3f2e', passive: '#788044', passiveDark: '#4e5428', weight: '#788044',
  wind: '#6f8fbf', hazard: '#792b25', hazardDark: '#561a16', hazardGold: '#e9a52d',
  ball: '#4a2a18', ballHi: '#945c2b',
  sel: '#3a78c2', ink: '#35261f', warn: '#c07a12', error: '#a8261f',
  // maple, for the leaves that fly when the ball comes home
  leaves: ['#c83b22', '#e47a25', '#e9a52d', '#8f3026', '#d94826', '#f1c354'],
};

// a light and a dark tone of a piece colour, for the lit top and the underside
const toneCache = new Map();
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mixc = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
export function tones(c) {
  let t = toneCache.get(c);
  if (!t) toneCache.set(c, (t = { hi: mixc(c, '#ffe7b8', 0.4), lo: mixc(c, '#291e1b', 0.38) }));
  return t;
}
// a pivot: brass, dark-ringed, a glint toward the light
export function pivot(ctx, x, y, r, sel) {
  dot(ctx, x, y, r + 1.3, COL.pin);
  dot(ctx, x, y, r, sel ? COL.sel : COL.hub);
  if (!sel) {
    ctx.save();
    ctx.globalAlpha = 0.75;
    dot(ctx, x - r * 0.3, y - r * 0.32, r * 0.38, '#ffe6a8');
    ctx.restore();
  }
}

export function dot(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}
export function ring(ctx, x, y, r, u, color = COL.sel) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * u;
  ctx.stroke();
}

// A leaf: a pointed oval with a midrib and a short stem. Used for the falling
// leaves and the little flurry when the ball comes home.
export function leaf(ctx, x, y, size, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-size, 0);
  ctx.quadraticCurveTo(0, -size * 0.75, size, 0);
  ctx.quadraticCurveTo(0, size * 0.75, -size, 0);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.6, size * 0.12);
  ctx.beginPath();
  ctx.moveTo(-size * 1.35, 0);
  ctx.lineTo(-size * 0.9, 0);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(60,35,20,.28)';
  ctx.lineWidth = Math.max(0.5, size * 0.08);
  ctx.beginPath();
  ctx.moveTo(-size * 0.85, 0);
  ctx.lineTo(size * 0.8, 0);
  ctx.stroke();
  ctx.restore();
}

// a centred bar at angle, flat; sel outlines it
export function drawBar(ctx, x, y, l, angle, color, sel, u, t = BAR_T) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const rr = Math.min(3, t / 2), e = 1.2;
  ctx.fillStyle = COL.outline;
  ctx.beginPath();
  ctx.roundRect(-l / 2 - e, -t / 2 - e, l + 2 * e, t + 2 * e, rr + e);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-l / 2, -t / 2, l, t, rr);
  ctx.fill();
  // lit from above: whichever long edge faces up is light, the other dark
  const { hi, lo } = tones(color), s = Math.max(1, t * 0.26), upNeg = Math.cos(angle) >= 0;
  ctx.save();
  ctx.clip();
  ctx.fillStyle = hi;
  ctx.fillRect(-l / 2, upNeg ? -t / 2 : t / 2 - s, l, s);
  ctx.fillStyle = lo;
  ctx.fillRect(-l / 2, upNeg ? t / 2 - s : -t / 2, l, s);
  ctx.restore();
  if (sel) selRect(ctx, -l / 2, -t / 2, l, t, u);
  ctx.restore();
}
export function selRect(ctx, x, y, w, h, u) {
  ctx.strokeStyle = COL.sel;
  ctx.lineWidth = 2 * u;
  ctx.strokeRect(x - 3 * u, y - 3 * u, w + 6 * u, h + 6 * u);
}
export function rectAt(ctx, p, w, h, angle, fill, stroke, lw, dash) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);
  if (dash) ctx.setLineDash(dash);
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(-w / 2, -h / 2, w, h); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(-w / 2, -h / 2, w, h); }
  ctx.restore();
}
export function label(ctx, text, x, y, color, bg = COL.field) {
  if (!text) return;
  ctx.save();
  ctx.font = '600 12px system-ui';
  ctx.textAlign = 'center';
  ctx.lineWidth = 4;
  ctx.strokeStyle = bg;
  ctx.fillStyle = color;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
  ctx.restore();
}
export function endTag(ctx, p, letter, color = COL.route) {
  dot(ctx, p.x, p.y, 8, COL.field);
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = 'bold 10px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, p.x, p.y + 0.5);
  ctx.restore();
}
export function chevron(ctx, x, y, dir, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(dir);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.6, -size);
  ctx.lineTo(-size * 0.6, size);
  ctx.fill();
  ctx.restore();
}

// A route drawn the same way for every piece that travels: dashed line,
// chevrons pointing the way D pushes, and A/D tags at the ends.
export function drawRoute(ctx, o, sel, color = COL.route) {
  const pts = routePoints(o), L = routeLength(o);
  if (!L) return;
  ctx.save();
  ctx.strokeStyle = sel ? COL.sel : color;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.8;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  pts.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.stroke();
  ctx.restore();
  const n = Math.max(1, Math.floor(L / 90));
  for (let k = 0; k < n; k++) {
    const d = ((k + 0.5) / n) * L;
    const a = routeAt(o, d), c = routeAt(o, d + 1);
    chevron(ctx, a.x, a.y, Math.atan2(c.y - a.y, c.x - a.x), 5, color);
  }
  if (!o.loop) {
    endTag(ctx, pts[0], 'A', color);
    endTag(ctx, pts.at(-1), 'D', color);
  }
}

// ---------------------------------------------------------------------------
// standard editor handles + drags. A handle is {type, x, y, ...}; the editor
// hit-tests exactly these, so what you can grab is what is drawn.

export const barHandles = (o) => {
  const [a, b] = barEnds(o);
  return [{ type: 'end', sign: -1, ...a }, { type: 'end', sign: 1, ...b }];
};
// drag an end of a centred bar: sets length + angle, keeps the centre
export function dragBarEnd(o, h, p, S) {
  const dx = (p.x - o.x) * h.sign, dy = (p.y - o.y) * h.sign;
  o.len = S.len(2 * Math.hypot(dx, dy));
  o.angle = wrapAngle(S.angle(Math.atan2(dy, dx)));
}
// drag an end of a fixed bar (ramps, conveyors, springs): the other end stays
// put and the middle follows. h.fixed holds the still end for the whole drag,
// so snapping can't make it creep.
export function dragBarEndFree(o, h, p, S) {
  if (!h.fixed) { const [a, b] = barEnds(o); h.fixed = h.sign < 0 ? b : a; }
  const f = h.fixed;
  const a = S.angle(Math.atan2(p.y - f.y, p.x - f.x)), l = S.len(Math.hypot(p.x - f.x, p.y - f.y));
  o.len = l;
  // barEnds runs from the -1 end to the +1 end along o.angle
  o.angle = wrapAngle(h.sign > 0 ? a : a + Math.PI);
  o.x = round1(f.x + (Math.cos(a) * l) / 2);
  o.y = round1(f.y + (Math.sin(a) * l) / 2);
}
// drag the tip of an arm: sets length + angle about the pivot
export function dragArmTip(o, p, S, lo = 30, hi = 400) {
  const dx = p.x - o.x, dy = p.y - o.y;
  o.len = clamp(S.v(Math.hypot(dx, dy)), lo, hi);
  o.angle = wrapAngle(S.angle(Math.atan2(dy, dx)));
}
export function routeHandles(o) {
  const out = (o.path ?? []).map((p, k) => ({ type: 'way', k, x: o.x + p.x, y: o.y + p.y }));
  if (hasRoute(o)) out.push({ type: 'start', ...routeStart(o) });
  return out;
}
export function dragRoute(o, h, p, S) {
  if (h.type === 'way') {
    const q = S.inBoard({ x: S.v(p.x), y: S.v(p.y) });
    o.path[h.k] = { x: round1(q.x - o.x), y: round1(q.y - o.y) };
    return true;
  }
  if (h.type === 'start') {
    const Lr = routeLength(o);
    const f = Lr ? routeProject(o, p) / Lr : 0;
    o.start = S.alt ? Math.round(f * 1000) / 1000 : Math.round(f * 20) / 20;
    return true;
  }
  return false;
}
// size handle at a rect's corner (rect centred at c)
export function sizeHandle(o, c = o) {
  const q = rotate({ x: o.w / 2, y: o.h / 2 }, o.angle);
  return { type: 'size', x: c.x + q.x, y: c.y + q.y };
}
// two opposite corners of a box (c = its centre), each resizing it with the
// other corner held still
export function sizeHandles(o, c = o) {
  return [1, -1].map((s) => {
    const q = rotate({ x: (s * o.w) / 2, y: (s * o.h) / 2 }, o.angle);
    return { type: 'size', sign: s, x: c.x + q.x, y: c.y + q.y };
  });
}
// drag a corner from sizeHandles: the opposite corner stays put, so the box
// grows toward the pointer. Moves o.x/o.y with the centre (c is where the
// centre is now; for a block that's the start of its route).
export function dragSize(o, p, S, c = o, lo = 12, hi = 3000, h = null) {
  if (!h) {
    // no handle: resize about the centre
    const q = rotate({ x: p.x - c.x, y: p.y - c.y }, -o.angle);
    o.w = clamp(S.v(2 * Math.abs(q.x)), lo, hi);
    o.h = clamp(S.v(2 * Math.abs(q.y)), lo, hi);
    return;
  }
  if (!h.fixed) { const q = rotate({ x: (-h.sign * o.w) / 2, y: (-h.sign * o.h) / 2 }, o.angle); h.fixed = { x: c.x + q.x, y: c.y + q.y }; }
  const f = h.fixed, q = rotate({ x: p.x - f.x, y: p.y - f.y }, -o.angle);
  o.w = clamp(S.v(Math.abs(q.x)), lo, hi);
  o.h = clamp(S.v(Math.abs(q.y)), lo, hi);
  const mid = rotate({ x: (Math.sign(q.x || h.sign) * o.w) / 2, y: (Math.sign(q.y || h.sign) * o.h) / 2 }, o.angle);
  o.x = round1(o.x + f.x + mid.x - c.x);
  o.y = round1(o.y + f.y + mid.y - c.y);
}

// shared route editing actions (blocks, moving goals)
export const routeActions = [
  {
    label: 'Add bend',
    enabled: (o) => o.path.length > 0 && o.path.length < 8,
    run: (o) => {
      const end = o.path.at(-1), prev = o.path.at(-2) ?? { x: 0, y: 0 };
      o.path.splice(-1, 0, { x: round1((prev.x + end.x) / 2), y: round1((prev.y + end.y) / 2 - 40) });
    },
  },
  { label: 'Straighten', enabled: (o) => o.path.length > 1, run: (o) => { o.path = [o.path.at(-1)]; } },
];
export const loopProp = {
  key: 'loop', label: 'Route',
  options: [{ key: false, label: 'There and back' }, { key: true, label: 'Loop' }],
};
export const speedProp = { key: 'speed', label: 'Speed', options: SPEEDS.map((s) => ({ key: s.key, label: s.label })) };
export const speedTag = (o) => speedOf(o.speed).tag;

// ---------------------------------------------------------------------------
// materials: what a solid piece is made of, which sets how the ball grips and
// bounces off it. Named steps, never sliders. 'normal' changes nothing, so each
// piece keeps its own grip; the rest override it. Stored as o.surface (ramps
// always store it; other pieces only when it isn't normal).
export const MATERIALS = [
  { key: 'normal', label: 'Normal', blurb: 'the piece as it is' },
  { key: 'ice', label: 'Ice', friction: 0, frictionRule: 'Min', blurb: 'no grip: the ball slides' },
  // moss's friction is its marker: sim.js slows a ball touching a collider with exactly MOSS_GRIP
  { key: 'moss', label: 'Moss', friction: 2, frictionRule: 'Max', bounce: 0, bounceRule: 'Min', blurb: 'slows the ball and soaks up bounce' },
  { key: 'rubber', label: 'Rubber', friction: 1.2, bounce: 0.75, bounceRule: 'Max', blurb: 'bouncy' },
  { key: 'springy', label: 'Springy', friction: 0.6, bounce: 0.95, bounceRule: 'Max', blurb: 'very bouncy: keeps almost all its speed' },
];
export const MOSS_GRIP = 2;
export const MOSS_DRAG = 0.965; // the ball keeps this much of its speed each tick it touches moss
export const matOf = (o) => MATERIALS.find((s) => s.key === o.surface) ?? MATERIALS[0];
// for norm(): only non-normal materials are stored on pieces other than ramps
export const matKey = (r) => (oneOf(r.surface, MATERIALS, 'normal') === 'normal' ? {} : { surface: r.surface });
export const matProp = { key: 'surface', label: 'Material', value: (o) => o.surface ?? 'normal', options: MATERIALS.map((s) => ({ key: s.key, label: s.label, clear: s.key === 'normal' })) };
// apply a material to a Rapier collider description
export function applyMat(R, desc, o) {
  const s = matOf(o);
  if (s.key === 'normal') return desc;
  const rule = (k) => R.CoefficientCombineRule[k];
  desc.setFriction(s.friction);
  if (s.frictionRule) desc.setFrictionCombineRule(rule(s.frictionRule));
  if (s.bounce != null) desc.setRestitution(s.bounce);
  if (s.bounceRule) desc.setRestitutionCombineRule(rule(s.bounceRule));
  return desc;
}
// the mark a material leaves along a bar from a to b (world coords), w = bar thickness
export function matMark(ctx, a, b, o, w) {
  const s = matOf(o);
  if (s.key === 'normal') return;
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  if (l < 12) return;
  ctx.save();
  ctx.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
  ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
  const x0 = -l / 2 + Math.min(6, w / 2 + 2), x1 = l / 2 - Math.min(6, w / 2 + 2);
  if (s.key === 'ice') {
    // a cold blue streak with glints along it
    ctx.fillStyle = '#6f97b8';
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x0, -0.75, x1 - x0, 1.5);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    for (let x = x0 + 10; x < x1 - 4; x += 38) ctx.fillRect(x, -w / 2 + 1, 6, 1.4);
  } else if (s.key === 'rubber') {
    // a dark centre line reads as "soft"
    ctx.fillStyle = '#6a5488';
    ctx.fillRect(x0, -1, x1 - x0, 2);
  } else if (s.key === 'moss') {
    // tufts of green along the top
    ctx.fillStyle = '#7d9a3c';
    for (let x = x0 + 2; x < x1; x += 6) { ctx.beginPath(); ctx.arc(x, -w / 2 + 1.2, 2.3, 0, TAU); ctx.fill(); }
  } else if (s.key === 'springy') {
    // a coiled zigzag
    ctx.strokeStyle = '#6a5488';
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const z = Math.max(1, w / 2 - 2.5);
    for (let x = x0, k = 0; x <= x1; x += 5, k++) ctx[k ? 'lineTo' : 'moveTo'](x, k % 2 ? z : -z);
    ctx.stroke();
  }
  ctx.restore();
}
