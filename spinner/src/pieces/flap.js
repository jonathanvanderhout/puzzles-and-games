// One-way flap: a hinged gate. The ball can push it open from one side only;
// from the other side it is a wall. It swings shut on its own.
import { TAU, wrapAngle } from '../core.js';
import { COL, pivot, tones, ang, len, pt, m, dot, armTip, segDist, dragArmTip, rotate, matProp, matKey, applyMat, matMark } from './common.js';

const T = 8;
const OPEN = 1.7; // how far it can swing open, radians
const SIDES = [{ key: 1, label: 'Clockwise' }, { key: -1, label: 'Anticlockwise' }];

function drawArm(ctx, o, a, color, w = T) {
  const tip = armTip(o, a);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(o.x, o.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.restore();
}

export default {
  key: 'flap', list: 'flaps', label: 'Flap', layer: 42, swatch: COL.passive,
  blurb: 'A one-way gate: the ball pushes through from one side only.',
  make: (x, y) => ({ x, y, len: 80, angle: Math.PI / 2, side: 1 }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 80, 24, 300), angle: ang(r.angle, Math.PI / 2), side: +r.side === -1 ? -1 : 1, ...matKey(r) }),
  reach: (o) => o.len,

  build({ R, world, o }) {
    const anchor = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(m(o.x), m(o.y)).setRotation(o.angle));
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(m(o.x), m(o.y)).setRotation(o.angle)
        .setGravityScale(0).setAngularDamping(2).setCanSleep(false),
    );
    world.createCollider(applyMat(R, R.ColliderDesc.capsule(m(o.len) / 2, m(T) / 2).setRotation(Math.PI / 2).setTranslation(m(o.len) / 2, 0).setDensity(0.6), o), body);
    const joint = world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }), anchor, body, true);
    if (o.side > 0) joint.setLimits(0, OPEN);
    else joint.setLimits(-OPEN, 0);
    joint.configureMotorPosition(0, 1.5, 0.3);
    const h = body.handle;
    return {
      state: {},
      pose: (W) => W.world.getRigidBody(h).rotation(),
      key: (st, out, W) => out.push(Math.round((W.world.getRigidBody(h).rotation() - o.angle) / 0.15)),
    };
  },

  rest: (o) => o.angle,
  under(ctx, o, D) {
    // a faint wedge on the side it opens toward
    ctx.save();
    ctx.fillStyle = D.editor ? 'rgba(85,122,92,.13)' : 'rgba(85,122,92,.07)';
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    const a0 = o.angle, a1 = o.angle + o.side * OPEN * 0.55;
    ctx.arc(o.x, o.y, o.len, Math.min(a0, a1), Math.max(a0, a1));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
  draw(ctx, o, a, D) {
    const tip = armTip(o, a);
    if (D.sel) drawArm(ctx, o, a, COL.sel, T + 6 * D.u);
    drawArm(ctx, o, a, COL.passive);
    matMark(ctx, o, tip, o, T);
    pivot(ctx, o.x, o.y, 6);
    dot(ctx, o.x, o.y, 2.5, COL.pin);
  },
  hit: (o, p, slop) => segDist(p, o, armTip(o)) < T / 2 + slop,
  contains: (o, p, r) => segDist(p, o, armTip(o)) < r + T / 2 - 2,
  segments: (o) => [[{ x: o.x, y: o.y }, armTip(o)]],
  handles: (o) => [{ type: 'tip', ...armTip(o) }],
  drag: (o, h, p, S) => dragArmTip(o, p, S, 24, 300),
  mirror(o) { o.angle = wrapAngle(Math.PI - o.angle); o.side = -o.side; },
  props: [{ key: 'side', label: 'Opens', options: SIDES }, matProp],
  hint: 'Drag the tip to aim and stretch it. The shaded wedge is the side it opens toward.',
};
