// Bumper: a round post that kicks the ball away, pinball style.
import { TAU, clamp } from '../core.js';
import { COL, num, pt, m, dot, ring, round1 } from './common.js';

export default {
  key: 'bumper', list: 'bumpers', label: 'Bumper', layer: 30, swatch: COL.spring,
  blurb: 'A round post that kicks the ball away.',
  make: (x, y) => ({ x, y, r: 22 }),
  norm: (raw) => ({ ...pt(raw), r: round1(clamp(num(raw.r, 22), 10, 70)) }),

  build({ R, world, o, tag }) {
    const c = world.createCollider(
      R.ColliderDesc.ball(m(o.r)).setTranslation(m(o.x), m(o.y))
        .setRestitution(1.22).setRestitutionCombineRule(R.CoefficientCombineRule.Max)
        .setFriction(0.2).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS),
    );
    tag(c.handle, 'bump');
    return null;
  },
  draw(ctx, o, _p, D) {
    dot(ctx, o.x, o.y, o.r, COL.spring);
    dot(ctx, o.x, o.y, o.r * 0.62, COL.field);
    dot(ctx, o.x, o.y, o.r * 0.36, COL.spring);
    if (D.sel) ring(ctx, o.x, o.y, o.r + 4 * D.u, D.u);
  },
  hit: (o, p, slop) => Math.hypot(p.x - o.x, p.y - o.y) < o.r + slop,
  contains: (o, p, r) => Math.hypot(p.x - o.x, p.y - o.y) < o.r + r - 2,
  circle: (o) => ({ x: o.x, y: o.y, r: o.r }),
  handles: (o) => [{ type: 'radius', x: o.x + o.r, y: o.y }],
  drag(o, h, p, S) { o.r = clamp(S.v(Math.hypot(p.x - o.x, p.y - o.y)), 10, 70); },
  hint: 'Drag the handle to resize it.',
  noAngle: true,
};
