// Spinner: turns about its centre while A or D is held (D = clockwise).
// Shapes are just several arms on the same hub.
import { BAR_T, SPIN_RATE, TAU, speedOf, wrapAngle } from '../core.js';
import {
  COL, pivot, tones, ang, len, pt, speedKey, oneOf, m, barCollider, drawBar, dot, label, rotate, segDist,
  barHandles, dragBarEnd, speedProp, speedTag,
  matProp, matKey, applyMat, matMark,
} from './common.js';

const SHAPES = [
  { key: 'bar', label: 'Bar' },
  { key: 'arm', label: 'One arm' },
  { key: 'cross', label: 'Cross' },
  { key: 'tri', label: 'Three' },
  { key: 'cup', label: 'Cup' },
];
const CUP_WALL = 0.22; // cup wall height as a fraction of length

// the pieces of a spinner's shape, in its local frame (angle 0):
// [{cx, cy, l, a}] = a bar of length l centred at (cx, cy) turned by a
function parts(o) {
  const L = o.len;
  // one arm from the hub out to the same radius a bar of this length reaches
  if (o.shape === 'arm') return [{ cx: L / 4, cy: 0, l: L / 2, a: 0 }];
  if (o.shape === 'cross') return [{ cx: 0, cy: 0, l: L, a: 0 }, { cx: 0, cy: 0, l: L, a: Math.PI / 2 }];
  if (o.shape === 'tri')
    return [0, 1, 2].map((k) => {
      const a = (k * TAU) / 3;
      return { cx: (Math.cos(a) * L) / 4, cy: (Math.sin(a) * L) / 4, l: L / 2, a };
    });
  if (o.shape === 'cup') {
    const h = L * CUP_WALL;
    return [
      { cx: 0, cy: 0, l: L, a: 0 },
      { cx: -L / 2 + BAR_T / 2, cy: -h / 2, l: h, a: Math.PI / 2 },
      { cx: L / 2 - BAR_T / 2, cy: -h / 2, l: h, a: Math.PI / 2 },
    ];
  }
  return [{ cx: 0, cy: 0, l: L, a: 0 }];
}
// world-space segments of the shape at a given angle (for hit tests / lint)
function segments(o, angle = o.angle) {
  return parts(o).map((p) => {
    const c = rotate({ x: p.cx, y: p.cy }, angle);
    const d = rotate({ x: Math.cos(p.a) * p.l / 2, y: Math.sin(p.a) * p.l / 2 }, angle);
    return [{ x: o.x + c.x - d.x, y: o.y + c.y - d.y }, { x: o.x + c.x + d.x, y: o.y + c.y + d.y }];
  });
}

export default {
  key: 'spinner', list: 'spinners', label: 'Spinner', layer: 50, swatch: COL.spinner, controlled: true,
  blurb: 'Turns about its centre: D clockwise, A back.',
  make: (x, y) => ({ x, y, len: 200, angle: 0, speed: 'normal', shape: 'bar' }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 200, 40, 900), angle: ang(r.angle), speed: speedKey(r.speed), shape: oneOf(r.shape, SHAPES, 'bar'), ...matKey(r) }),
  reach: (o) => Math.hypot(o.len / 2, o.shape === 'cup' ? o.len * CUP_WALL : 0) + BAR_T / 2,

  build({ R, world, o }) {
    const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(m(o.x), m(o.y)).setRotation(o.angle));
    for (const p of parts(o))
      world.createCollider(applyMat(R, barCollider(R, p.l).setTranslation(m(p.cx), m(p.cy)).setRotation(p.a), o), body);
    const h = body.handle, rate = SPIN_RATE * speedOf(o.speed).mult;
    return {
      state: { a: o.angle },
      step(W, st, dir) {
        if (!dir) return;
        st.a += dir * rate;
        W.world.getRigidBody(h).setNextKinematicRotation(st.a);
      },
      pose: (W, st) => st.a,
      key: (st, out) => out.push(Math.round((((st.a % TAU) + TAU) % TAU) / 0.12)),
    };
  },

  rest: (o) => o.angle,
  under(ctx, o, D) {
    if (!D.editor) return;
    const r = this.reach(o);
    ctx.beginPath();
    ctx.arc(o.x, o.y, r, 0, TAU);
    ctx.fillStyle = D.sel ? 'rgba(196,83,45,.10)' : 'rgba(196,83,45,.05)';
    ctx.fill();
  },
  draw(ctx, o, a, D) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(a);
    for (const p of parts(o)) drawBar(ctx, p.cx, p.cy, p.l, p.a, COL.spinner, D.sel, D.u, BAR_T);
    ctx.restore();
    for (const [p, q] of segments(o, a)) matMark(ctx, p, q, o, BAR_T);
    pivot(ctx, o.x, o.y, 11, D.sel);
    // the pin turns with the spinner, so a resting spinner still shows its angle
    dot(ctx, o.x, o.y, 4.5, COL.pin);
    dot(ctx, o.x + Math.cos(a) * 7, o.y + Math.sin(a) * 7, 1.8, COL.pin);
    label(ctx, speedTag(o), o.x, o.y + 27, COL.spinnerInk);
  },

  hit: (o, p, slop) => Math.hypot(p.x - o.x, p.y - o.y) < 11 + slop || segments(o).some(([a, b]) => segDist(p, a, b) < BAR_T / 2 + slop),
  contains: (o, p, r) => segments(o).some(([a, b]) => segDist(p, a, b) < r + BAR_T / 2 - 2),
  segments,
  // a one-armed spinner has only its tip to drag
  handles: (o) => (o.shape === 'arm' ? barHandles(o).slice(1) : barHandles(o)),
  mirror(o) {
    o.angle = wrapAngle(o.shape === 'arm' ? Math.PI - o.angle : -o.angle);
  },
  drag: dragBarEnd,
  props: [speedProp, { key: 'shape', label: 'Shape', options: SHAPES }, matProp],
  hint: 'Drag an end to turn and stretch it. A/D turns it in 15° steps.',
};
