// Hazard: touch it and the ball is lost.
import { BALL_R, clamp, wrapAngle } from '../core.js';
import { COL, ang, num, pt, inRect, rectDist, rectAt, sizeHandles, dragSize, round1, selRect } from './common.js';

export default {
  key: 'hazard', list: 'hazards', label: 'Hazard', layer: 25, swatch: COL.hazard,
  blurb: 'Touch it and the ball is lost.',
  make: (x, y) => ({ x, y, w: 120, h: 16, angle: 0 }),
  norm: (r) => ({ ...pt(r), w: round1(clamp(num(r.w, 120), 10, 3000)), h: round1(clamp(num(r.h, 16), 8, 3000)), angle: ang(r.angle) }),

  build({ o }) {
    return {
      state: {},
      post: (W) => (rectDist(W.ball, o, o.w, o.h, o.angle) < BALL_R - 1 ? 'lost' : null),
      pose: () => null,
    };
  },
  rest: () => null,
  draw(ctx, o, _p, D) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(o.angle);
    ctx.fillStyle = COL.hazard;
    ctx.fillRect(-o.w / 2, -o.h / 2, o.w, o.h);
    // teeth along both long edges
    ctx.fillStyle = COL.hazardDark;
    const n = Math.max(1, Math.round(o.w / 12)), step = o.w / n;
    for (let k = 0; k < n; k++) {
      const x = -o.w / 2 + k * step;
      ctx.beginPath();
      ctx.moveTo(x + 2, -o.h / 2 + 3);
      ctx.lineTo(x + step / 2, o.h / 2 - 3);
      ctx.lineTo(x + step - 2, -o.h / 2 + 3);
      ctx.fill();
    }
    // a fine gold zigzag: a warning, not a decoration
    ctx.strokeStyle = COL.hazardGold;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (let k = 0; k <= n; k++) ctx.lineTo(-o.w / 2 + k * step, k % 2 ? o.h / 2 - 2 : -o.h / 2 + 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (D.sel) selRect(ctx, -o.w / 2, -o.h / 2, o.w, o.h, D.u);
    ctx.restore();
  },
  hit: (o, p, slop) => inRect(p, o, o.w, o.h, o.angle, slop),
  contains: (o, p, r) => rectDist(p, o, o.w, o.h, o.angle) < r + 4,
  rect: (o) => o,
  handles: (o) => sizeHandles(o),
  drag: (o, h, p, S) => dragSize(o, p, S, o, 8, 3000, h),
  mirror(o) { o.angle = wrapAngle(-o.angle); },
  hint: 'Drag the white square to resize. A/D turns it.',
};
