// Spring: a fixed bar that bounces the ball off harder than it arrived.
import { BAR_T } from '../core.js';
import { COL, ang, len, pt, m, barCollider, drawBar, barEnds, segDist, barHandles, dragBarEndFree } from './common.js';

export default {
  key: 'spring', list: 'springs', label: 'Spring', layer: 20, swatch: COL.spring,
  blurb: 'A fixed bar that bounces the ball.',
  make: (x, y) => ({ x, y, len: 140, angle: 0 }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 140), angle: ang(r.angle) }),

  build({ R, world, o, tag }) {
    const c = world.createCollider(
      barCollider(R, o.len).setTranslation(m(o.x), m(o.y)).setRotation(o.angle)
        .setRestitution(1.08).setRestitutionCombineRule(R.CoefficientCombineRule.Max)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS),
    );
    tag(c.handle, 'spring');
    return null;
  },
  draw(ctx, o, _p, D) {
    drawBar(ctx, o.x, o.y, o.len, o.angle, COL.spring, D.sel, D.u, BAR_T);
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(o.angle);
    ctx.strokeStyle = COL.field;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let t = -o.len / 2 + 5; t < o.len / 2 - 8; t += 13) {
      ctx.moveTo(t, 3); ctx.lineTo(t + 5, -3); ctx.lineTo(t + 10, 3);
    }
    ctx.stroke();
    ctx.restore();
  },
  hit: (o, p, slop) => { const [a, b] = barEnds(o); return segDist(p, a, b) < BAR_T / 2 + slop; },
  contains: (o, p, r) => { const [a, b] = barEnds(o); return segDist(p, a, b) < r + BAR_T / 2 - 2; },
  segments: (o) => [barEnds(o)],
  handles: barHandles,
  drag: dragBarEndFree,
  hint: 'Drag an end to turn and stretch it. A/D turns it in 15° steps.',
};
