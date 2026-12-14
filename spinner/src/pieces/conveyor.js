// Conveyor: a fixed bar whose surface runs while A or D is held. D runs the top
// surface toward the bar's far end (clockwise, like a wheel turning right).
import { BELT_RATE, PX, speedOf, wrapAngle } from '../core.js';
import {
  COL, ang, len, pt, speedKey, m, barCollider, drawBar, barEnds, segDist, barHandles, dragBarEndFree, chevron,
  speedProp, speedTag, label, rotate,
} from './common.js';

const T = 14;

export default {
  key: 'conveyor', list: 'conveyors', label: 'Conveyor', layer: 22, swatch: COL.spinner, controlled: true,
  blurb: 'A belt: D runs its top toward the arrows, A runs it back.',
  make: (x, y) => ({ x, y, len: 200, angle: 0, speed: 'normal' }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 200), angle: ang(r.angle), speed: speedKey(r.speed) }),

  build({ R, world, o }) {
    const c = world.createCollider(barCollider(R, o.len, T).setTranslation(m(o.x), m(o.y)).setRotation(o.angle).setFriction(1));
    const ch = c.handle;
    const ux = Math.cos(o.angle), uy = Math.sin(o.angle);
    const speed = (BELT_RATE * speedOf(o.speed).mult * 60) / PX; // m/s
    return {
      state: { run: 0 }, // belt travel for drawing only
      pre(W, st, dir) {
        if (!dir) return;
        st.run += dir * BELT_RATE * speedOf(o.speed).mult;
        let touching = false;
        W.world.contactPair(W.world.getCollider(ch), W.ballCollider(), (mf) => { if (mf.numContacts() > 0) touching = true; });
        if (!touching) return;
        // the surface the ball sits on moves along +u (top) or -u (underside)
        const b = W.ballBody(), t = b.translation(), v = b.linvel();
        const side = rotate({ x: t.x - m(o.x), y: t.y - m(o.y) }, -o.angle).y < 0 ? 1 : -1;
        const target = dir * side * speed;
        const vt = v.x * ux + v.y * uy;
        const dv = (target - vt) * 0.35;
        b.setLinvel({ x: v.x + ux * dv, y: v.y + uy * dv }, true);
      },
      pose: (W, st) => st.run,
    };
  },

  rest: () => 0,
  draw(ctx, o, run, D) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(o.angle);
    const l = o.len;
    ctx.fillStyle = COL.belt;
    ctx.beginPath();
    ctx.roundRect(-l / 2, -T / 2, l, T, T / 2);
    ctx.fill();
    ctx.strokeStyle = COL.spinner;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.clip();
    const gap = 22, off = ((run % gap) + gap) % gap;
    for (let x = -l / 2 - gap + off; x < l / 2 + gap; x += gap) chevron(ctx, x, 0, 0, 4, COL.spinner);
    if (D.sel) { ctx.restore(); ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.angle); ctx.strokeStyle = COL.sel; ctx.lineWidth = 2 * D.u; ctx.strokeRect(-l / 2 - 3 * D.u, -T / 2 - 3 * D.u, l + 6 * D.u, T + 6 * D.u); }
    ctx.restore();
    const q = rotate({ x: 0, y: T / 2 + 14 }, o.angle);
    label(ctx, speedTag(o), o.x + q.x, o.y + q.y + 4, COL.spinnerInk);
  },
  hit: (o, p, slop) => { const [a, b] = barEnds(o); return segDist(p, a, b) < T / 2 + slop; },
  contains: (o, p, r) => { const [a, b] = barEnds(o); return segDist(p, a, b) < r + T / 2 - 2; },
  segments: (o) => [barEnds(o)],
  handles: barHandles,
  drag: dragBarEndFree,
  mirror(o) { o.angle = wrapAngle(Math.PI - o.angle); },
  props: [speedProp],
  hint: 'Drag an end to turn and stretch it. The arrows show which way D runs the top.',
};
