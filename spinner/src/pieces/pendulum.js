// Pendulum: a weight on a rod, hanging from a pivot. Nobody drives it; it swings
// when hit (or from the start, if it starts raised).
import { clamp, wrapAngle } from '../core.js';
import { COL, pivot, tones, ang, len, num, pt, m, dot, ring, armTip, segDist, dragArmTip, round1 } from './common.js';

const ROD = 5;

export default {
  key: 'pendulum', list: 'pendulums', label: 'Pendulum', layer: 44, swatch: COL.weight,
  blurb: 'A weight on a rod that swings when hit.',
  make: (x, y) => ({ x, y, len: 120, angle: Math.PI / 2, r: 18 }),
  norm: (raw) => ({ ...pt(raw), len: len(raw.len, 120, 30, 400), angle: ang(raw.angle, Math.PI / 2), r: round1(clamp(num(raw.r, 18), 8, 50)) }),
  reach: (o) => o.len + o.r,

  build({ R, world, o }) {
    const anchor = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(m(o.x), m(o.y)));
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(m(o.x), m(o.y)).setRotation(o.angle).setAngularDamping(0.05).setCanSleep(false),
    );
    world.createCollider(R.ColliderDesc.cuboid(m(o.len) / 2, m(ROD) / 2).setTranslation(m(o.len) / 2, 0).setDensity(0.2), body);
    world.createCollider(R.ColliderDesc.ball(m(o.r)).setTranslation(m(o.len), 0).setDensity(4).setFriction(0.6), body);
    world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }), anchor, body, true);
    const h = body.handle;
    return {
      state: {},
      pose: (W) => W.world.getRigidBody(h).rotation(),
      key: (st, out, W) => {
        const b = W.world.getRigidBody(h);
        out.push(Math.round(wrapAngle(b.rotation()) / 0.1), Math.round(b.angvel() / 0.5));
      },
    };
  },

  rest: (o) => o.angle,
  draw(ctx, o, a, D) {
    const tip = armTip(o, a);
    ctx.save();
    ctx.strokeStyle = D.sel ? COL.sel : COL.passiveDark;
    ctx.lineWidth = ROD;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.restore();
    dot(ctx, tip.x, tip.y, o.r, COL.weight);
    dot(ctx, tip.x, tip.y, o.r * 0.55, COL.passiveDark);
    dot(ctx, tip.x, tip.y, o.r * 0.25, COL.weight);
    if (D.sel) ring(ctx, tip.x, tip.y, o.r + 4 * D.u, D.u);
    pivot(ctx, o.x, o.y, 5);
    dot(ctx, o.x, o.y, 2, COL.pin);
  },
  hit: (o, p, slop) => { const t = armTip(o); return Math.hypot(p.x - t.x, p.y - t.y) < o.r + slop || segDist(p, o, t) < ROD / 2 + slop; },
  contains: (o, p, r) => { const t = armTip(o); return Math.hypot(p.x - t.x, p.y - t.y) < o.r + r - 2; },
  segments: (o) => [[{ x: o.x, y: o.y }, armTip(o)]],
  handles: (o) => {
    const t = armTip(o);
    return [{ type: 'tip', ...t }, { type: 'radius', x: t.x + o.r * Math.cos(o.angle - Math.PI / 2), y: t.y + o.r * Math.sin(o.angle - Math.PI / 2) }];
  },
  drag(o, h, p, S) {
    if (h.type === 'tip') return dragArmTip(o, p, S, 30, 400);
    const t = armTip(o);
    o.r = clamp(S.v(Math.hypot(p.x - t.x, p.y - t.y)), 8, 50);
  },
  mirror(o) { o.angle = wrapAngle(Math.PI - o.angle); },
  hint: 'Drag the weight to set the rod, its edge handle to resize the weight. Raise it to start it swinging.',
};
