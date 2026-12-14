// Ramp: a fixed bar, made of any material (pieces/common.js MATERIALS).
import { BAR_T } from '../core.js';
import { COL, ang, len, pt, oneOf, m, barCollider, drawBar, barEnds, segDist, barHandles, dragBarEndFree, MATERIALS, matProp, matOf, applyMat, matMark } from './common.js';

// ramps take the material's colour too, since they have no job colour of their own
const BODY = { ice: COL.ice, rubber: COL.rubber, springy: COL.rubber };

export default {
  key: 'ramp', list: 'ramps', label: 'Ramp', layer: 20, swatch: COL.ramp,
  blurb: 'A fixed bar. Its material sets grip and bounce: ice slides, moss grips, rubber and springy bounce.',
  make: (x, y) => ({ x, y, len: 180, angle: 0.2, surface: 'normal' }),
  norm: (r) => ({ ...pt(r), len: len(r.len, 180), angle: ang(r.angle), surface: oneOf(r.surface, MATERIALS, 'normal') }),

  build({ R, world, o }) {
    world.createCollider(applyMat(R, barCollider(R, o.len).setTranslation(m(o.x), m(o.y)).setRotation(o.angle), o));
    return null;
  },
  draw(ctx, o, _p, D) {
    drawBar(ctx, o.x, o.y, o.len, o.angle, BODY[matOf(o).key] ?? COL.ramp, D.sel, D.u, BAR_T);
    const [a, b] = barEnds(o);
    matMark(ctx, a, b, o, BAR_T);
  },
  hit: (o, p, slop) => { const [a, b] = barEnds(o); return segDist(p, a, b) < BAR_T / 2 + slop; },
  contains: (o, p, r) => { const [a, b] = barEnds(o); return segDist(p, a, b) < r + BAR_T / 2 - 2; },
  segments: (o) => [barEnds(o)],
  handles: barHandles,
  drag: dragBarEndFree,
  props: [matProp],
  hint: 'Drag an end to turn and stretch it. A/D turns it in 15° steps.',
};
