// Seesaw: a bar on a pivot at its middle. Nobody drives it: the ball's weight
// tips it, up to TILT either way from where it starts.
import { BAR_T, TAU } from '../core.js';
import { COL, pivot, tones, ang, len, pt, m, barCollider, drawBar, dot, barEnds, segDist, barHandles, dragBarEnd, matProp, matKey, applyMat, matMark } from './common.js';

const TILT = 0.5; // radians either way
const T = 10;

export default {
  key: 'seesaw', list: 'seesaws', label: 'Seesaw', layer: 40, swatch: COL.passive,
  blurb: 'A bar on a centre pivot that the ball tips.',
  make: (x, y) => ({ x, y, len: 200, angle: 0 }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 200, 40, 900), angle: ang(r.angle), ...matKey(r) }),
  reach: (o) => o.len / 2 + T / 2,

  build({ R, world, o }) {
    const anchor = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(m(o.x), m(o.y)).setRotation(o.angle));
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(m(o.x), m(o.y)).setRotation(o.angle).setAngularDamping(0.8).setCanSleep(false),
    );
    world.createCollider(applyMat(R, barCollider(R, o.len, T).setDensity(0.5), o), body);
    const joint = world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }), anchor, body, true);
    joint.setLimits(-TILT, TILT);
    const h = body.handle;
    return {
      state: {},
      pose: (W) => W.world.getRigidBody(h).rotation(),
      key: (st, out, W) => {
        const b = W.world.getRigidBody(h);
        out.push(Math.round(b.rotation() / 0.08), Math.round(b.angvel() / 0.6));
      },
    };
  },

  rest: (o) => o.angle,
  under(ctx, o, D) {
    if (!D.editor) return;
    for (const s of [-TILT, TILT]) drawBar(ctx, o.x, o.y, o.len, o.angle + s, 'rgba(85,122,92,.16)', false, D.u, T);
  },
  draw(ctx, o, a, D) {
    // a small fixed wedge under the pivot says "this tips"
    ctx.fillStyle = COL.passiveDark;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(o.x - 13, o.y + 21);
    ctx.lineTo(o.x + 13, o.y + 21);
    ctx.fill();
    drawBar(ctx, o.x, o.y, o.len, a, COL.passive, D.sel, D.u, T);
    const dx = Math.cos(a) * o.len / 2, dy = Math.sin(a) * o.len / 2;
    matMark(ctx, { x: o.x - dx, y: o.y - dy }, { x: o.x + dx, y: o.y + dy }, o, T);
    pivot(ctx, o.x, o.y, 5);
  },
  hit: (o, p, slop) => { const [a, b] = barEnds(o); return segDist(p, a, b) < T / 2 + slop || Math.hypot(p.x - o.x, p.y - o.y - 10) < 12 + slop; },
  contains: (o, p, r) => { const [a, b] = barEnds(o); return segDist(p, a, b) < r + T / 2 - 2; },
  segments: (o) => [barEnds(o)],
  handles: barHandles,
  drag: dragBarEnd,
  props: [matProp],
  hint: 'Drag an end to turn and stretch it. It tips up to about 30° either way.',
};
