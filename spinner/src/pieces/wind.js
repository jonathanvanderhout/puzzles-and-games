// Wind: a zone that pushes the ball steadily the way its arrows point.
import { WINDS, wrapAngle } from '../core.js';
import { COL, ang, num, pt, oneOf, inRect, rectAt, sizeHandles, dragSize, chevron, round1, selRect, rotate } from './common.js';
import { clamp } from '../core.js';

const accOf = (o) => (WINDS.find((w) => w.key === o.strength) ?? WINDS[1]).acc;

export default {
  key: 'wind', list: 'winds', label: 'Wind', layer: 5, swatch: COL.wind,
  blurb: 'A zone that pushes the ball the way its arrows point.',
  make: (x, y) => ({ x, y, w: 120, h: 200, angle: -Math.PI / 2, strength: 'normal' }),
  norm: (r) => ({
    ...pt(r), w: round1(clamp(num(r.w, 120), 20, 3000)), h: round1(clamp(num(r.h, 200), 20, 3000)),
    angle: ang(r.angle, -Math.PI / 2), strength: oneOf(r.strength, WINDS, 'normal'),
  }),

  // w runs along the wind, h across it; the force points along `angle`
  build({ o }) {
    const acc = accOf(o) / 60; // m/s per tick
    const fx = Math.cos(o.angle) * acc, fy = Math.sin(o.angle) * acc;
    return {
      state: {},
      pre(W) {
        if (!inRect(W.ball, o, o.w, o.h, o.angle)) return;
        const b = W.ballBody(), v = b.linvel();
        b.setLinvel({ x: v.x + fx, y: v.y + fy }, true);
      },
      pose: () => null,
    };
  },

  rest: () => null,
  draw(ctx, o, _p, D) {
    rectAt(ctx, o, o.w, o.h, o.angle, 'rgba(111,143,163,.08)', 'rgba(111,143,163,.35)', 1.2, [4, 5]);
    // streaks drift with time: the world moves, the chrome doesn't
    const speed = accOf(o) * 2.2;
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(o.angle);
    ctx.beginPath();
    ctx.rect(-o.w / 2, -o.h / 2, o.w, o.h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(111,143,163,.45)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    const gx = 46, gy = 30, off = ((D.t * speed) % gx + gx) % gx;
    for (let y = -o.h / 2 + gy / 2, row = 0; y < o.h / 2; y += gy, row++)
      for (let x = -o.w / 2 - gx + off + (row % 2) * (gx / 2); x < o.w / 2 + gx; x += gx) {
        ctx.beginPath();
        ctx.moveTo(x - 9, y);
        ctx.lineTo(x + 9, y);
        ctx.stroke();
      }
    ctx.restore();
    const n = WINDS.findIndex((w) => w.key === o.strength) + 1;
    for (let k = 0; k < n; k++) {
      const q = rotate({ x: -6 + k * 9 - (n - 1) * 4.5 + 6, y: 0 }, o.angle);
      chevron(ctx, o.x + q.x, o.y + q.y, o.angle, 6, COL.wind);
    }
    if (D.sel) {
      ctx.save();
      ctx.translate(o.x, o.y);
      ctx.rotate(o.angle);
      selRect(ctx, -o.w / 2, -o.h / 2, o.w, o.h, D.u);
      ctx.restore();
    }
  },
  // grab by the middle (the zone is big and sits behind everything)
  hit: (o, p, slop) => Math.hypot(p.x - o.x, p.y - o.y) < 22 + slop || (inRect(p, o, o.w, o.h, o.angle, 0) && !inRect(p, o, o.w - 16, o.h - 16, o.angle, 0)),
  contains: () => false,
  rect: (o) => o,
  handles: (o) => sizeHandles(o),
  drag: (o, h, p, S) => dragSize(o, p, S, o, 20, 3000, h),
  mirror(o) { o.angle = wrapAngle(Math.PI - o.angle); },
  props: [{ key: 'strength', label: 'Strength', options: WINDS }],
  hint: 'Drag the white square to resize. A/D turns which way it blows. Grab it by its middle or edge.',
};
