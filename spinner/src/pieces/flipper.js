// Flipper: an arm on a hinge that swings between two stops. A swings it to
// its A stop (o.angle), D swings it toward the D stop. It turns clockwise on D
// unless turn is 'ccw', which is what makes mirrored pairs: a left and a right
// flipper that both swing up on D. The swing can be almost a full turn.
// hold: 'a' | 'd' makes it spring-loaded instead: it rests at its A stop,
// swings to the other stop while that key is held, and springs back when it's
// let go.
import { FLIP_RATE, TAU, clamp, speedOf, wrapAngle } from '../core.js';
import {
  COL, pivot, tones, ang, len, num, pt, speedKey, m, dot, label, armTip, segDist, endTag, dragArmTip, speedProp, speedTag, round1,
  matProp, matKey, applyMat, matMark,
} from './common.js';

const T = 12; // arm thickness
const SWING_MIN = 0.26, SWING_MAX = TAU - 0.17; // 15° to 350°
const sense = (o) => (o.turn === 'ccw' ? -1 : 1);
const at = (o, t) => o.angle + sense(o) * t; // arm angle after swinging t from the A stop
const dStop = (o) => at(o, o.swing);
const atOf = (o) => (o.hold ? 0 : o.at); // which stop it starts at (0 = A)
const startAngle = (o) => at(o, atOf(o) * o.swing);
const RETURN = 1.5; // a spring-loaded flipper snaps back this much faster than it swings

function drawArm(ctx, o, a, color, alpha = 1, w = T) {
  const tip = armTip(o, a);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  const seg = () => { ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(tip.x, tip.y); ctx.stroke(); };
  if (alpha === 1) { ctx.strokeStyle = COL.outline; ctx.lineWidth = w + 2.4; seg(); }
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  seg();
  if (alpha === 1) {
    // the lit top edge
    ctx.strokeStyle = tones(color).hi;
    ctx.lineWidth = Math.max(1, w * 0.24);
    ctx.translate(0, -w * 0.3);
    seg();
  }
  ctx.restore();
}

export default {
  key: 'flipper', list: 'flippers', label: 'Flipper', layer: 52, swatch: COL.spinner, controlled: true,
  blurb: 'An arm on a hinge: D swings it to one stop, A swings it back to the other.',
  // a left-hand pinball flipper: rests pointing down-right, D swings it up
  make: (x, y) => ({ x, y, len: 110, angle: 0.5, swing: 1.0, speed: 'normal', at: 0, turn: 'ccw' }),
  norm: (r) => ({
    ...pt(r), len: len(r.len, 110, 30, 300), angle: ang(r.angle, 0.5),
    swing: Math.round(clamp(num(r.swing, 1), SWING_MIN, SWING_MAX) * 1000) / 1000, speed: speedKey(r.speed),
    at: +r.at === 1 ? 1 : 0, ...(r.turn === 'ccw' ? { turn: 'ccw' } : {}),
    ...(r.hold === 'a' || r.hold === 'd' ? { hold: r.hold } : {}), ...matKey(r),
  }),
  reach: (o) => o.len + T / 2,

  build({ R, world, o }) {
    const t0 = atOf(o) * o.swing;
    const key = o.hold === 'a' ? -1 : 1;
    const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(m(o.x), m(o.y)).setRotation(at(o, t0)));
    world.createCollider(applyMat(R, R.ColliderDesc.capsule(m(o.len) / 2, m(T) / 2).setRotation(Math.PI / 2).setTranslation(m(o.len) / 2, 0).setFriction(0.9), o), body);
    const h = body.handle, rate = FLIP_RATE * speedOf(o.speed).mult;
    return {
      state: { t: t0 }, // radians swung from the A stop, 0..swing
      step(W, st, dir) {
        let t;
        if (o.hold) {
          // held: swing out; otherwise spring back to rest
          const out = dir === key;
          t = out ? Math.min(st.t + rate, o.swing) : Math.max(st.t - rate * RETURN, 0);
        } else {
          if (!dir) return;
          t = clamp(st.t + dir * rate, 0, o.swing);
        }
        if (t === st.t) return;
        st.t = t;
        W.world.getRigidBody(h).setNextKinematicRotation(at(o, t));
      },
      pose: (W, st) => at(o, st.t),
      key: (st, out) => out.push(Math.round(st.t / 0.1)),
    };
  },

  rest: startAngle,
  under(ctx, o, D) {
    // the arc the tip travels, with A and D at its stops
    const r = o.len + 14;
    ctx.save();
    ctx.strokeStyle = 'rgba(196,83,45,.35)';
    ctx.setLineDash([3, 5]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(o.x, o.y, r, o.angle, dStop(o), sense(o) < 0);
    ctx.stroke();
    ctx.restore();
    if (D.editor) drawArm(ctx, o, at(o, (1 - atOf(o)) * o.swing), COL.spinner, 0.25);
    if (o.hold) endTag(ctx, armTip(o, dStop(o), r), o.hold.toUpperCase(), COL.spinnerInk); // only the key, where it swings to
    else {
      endTag(ctx, armTip(o, o.angle, r), 'A', COL.spinnerInk);
      endTag(ctx, armTip(o, dStop(o), r), 'D', COL.spinnerInk);
    }
  },
  draw(ctx, o, a, D) {
    const tip = armTip(o, a);
    if (D.sel) drawArm(ctx, o, a, COL.sel, 1, T + 6 * D.u);
    drawArm(ctx, o, a, COL.spinner);
    matMark(ctx, o, tip, o, T);
    pivot(ctx, o.x, o.y, 9, D.sel);
    dot(ctx, o.x, o.y, 3.5, COL.pin);
    const mid = armTip(o, a, o.len / 2);
    label(ctx, speedTag(o), mid.x, mid.y + 4, COL.hub, COL.spinner);
  },

  hit: (o, p, slop) => segDist(p, o, armTip(o, startAngle(o))) < T / 2 + slop,
  contains: (o, p, r) => segDist(p, o, armTip(o, startAngle(o))) < r + T / 2 - 2,
  segments: (o) => [[{ x: o.x, y: o.y }, armTip(o, startAngle(o))]],
  handles: (o) => [{ type: 'tip', ...armTip(o, startAngle(o)) }, { type: 'swing', ...armTip(o, at(o, (1 - atOf(o)) * o.swing)) }],
  drag(o, h, p, S) {
    // The solid arm is where it starts; the faint one is the other stop. The
    // swing follows the way you drag: drag a stop round past the other one and
    // the flipper turns that way, so the direction never has to be set first.
    // h.signed is the swing from the A stop to the D stop, + = clockwise,
    // carried through the drag so it can grow past half a turn without jumping.
    const dragA = (h.type === 'tip') !== (atOf(o) === 1); // dragging the A stop?
    h.signed ??= sense(o) * o.swing;
    const fit = (v) => {
      const sg = v < 0 ? -1 : v > 0 ? 1 : Math.sign(h.signed) || 1, mag = clamp(Math.abs(v), SWING_MIN, SWING_MAX);
      return sg * mag;
    };
    const setSigned = (v) => {
      h.signed = v;
      o.swing = Math.round(Math.abs(v) * 100) / 100;
      if (v < 0) o.turn = 'ccw'; else delete o.turn;
    };
    if (dragA) {
      const keepD = dStop(o), oldA = o.angle;
      if (h.type === 'tip') dragArmTip(o, p, S, 30, 300);
      else o.angle = wrapAngle(S.angle(Math.atan2(p.y - o.y, p.x - o.x)));
      setSigned(fit(h.signed - wrapAngle(o.angle - oldA)));
      o.angle = wrapAngle(keepD - h.signed);
    } else {
      if (h.type === 'tip') o.len = clamp(S.v(Math.hypot(p.x - o.x, p.y - o.y)), 30, 300);
      const was = o.angle + h.signed, now = S.angle(Math.atan2(p.y - o.y, p.x - o.x));
      setSigned(fit(h.signed + wrapAngle(now - was)));
    }
  },
  mirror(o) {
    // reflect left-right: both stops mirror and the turn reverses, so the copy
    // swings the mirror image of the original on the same key
    o.angle = wrapAngle(Math.PI - o.angle);
    if (o.turn === 'ccw') delete o.turn; else o.turn = 'ccw';
  },
  readout: (o) => `swing ${Math.round((o.swing * 180) / Math.PI)}° ${sense(o) > 0 ? 'clockwise' : 'counter-clockwise'}${o.hold ? ` while ${o.hold.toUpperCase()} is held` : ''}`,
  props: [
    speedProp,
    { key: 'hold', label: 'Controls', value: (o) => o.hold ?? 'ad',
      options: [{ key: 'ad', label: 'A / D', clear: true }, { key: 'a', label: 'Hold A' }, { key: 'd', label: 'Hold D' }] },
    { key: 'turn', label: 'Swings', value: (o) => o.turn ?? 'cw', options: [{ key: 'cw', label: 'Clockwise', clear: true }, { key: 'ccw', label: 'Counter-clockwise' }] },
    matProp,
    { key: 'at', label: 'Starts at', show: (o) => !o.hold, options: [{ key: 0, label: 'A stop' }, { key: 1, label: 'D stop' }] },
  ],
  hint: 'Drag the solid arm to set where it rests, the faint arm round the way you want it to swing (up to 350°). Hold A / Hold D make it spring back when the key is let go. Shift+H adds its mirror image.',
};
