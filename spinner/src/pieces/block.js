// Block: slides along its route while A or D is held. D pushes it toward the
// route's D end, A pulls it back toward A. A looped route never runs out.
import { SLIDE_RATE, clamp, wrapAngle } from '../core.js';
import {
  COL, pivot, tones, ang, num, pt, round1, m, normRoute, routeLength, routeAt, routeStart, routeStep, drawRoute, rectAt,
  inRect, rectDist, routeHandles, dragRoute, sizeHandles, dragSize, label, speedProp, speedTag, loopProp, routeActions,
  matProp, matKey, applyMat, matMark,
} from './common.js';
import { BOARD } from '../core.js';

export default {
  key: 'block', list: 'blocks', label: 'Block', layer: 45, swatch: COL.block, controlled: true,
  blurb: 'Slides along its route: D toward the D end, A back.',
  make: (x, y) => ({ x, y, w: 60, h: 60, angle: 0, speed: 'normal', path: [{ x: x > BOARD.w - 180 ? -150 : 150, y: 0 }], start: 0, loop: false }),
  norm(r) {
    const o = { ...pt(r), w: round1(clamp(num(r.w, 60), 12, 400)), h: round1(clamp(num(r.h, 60), 12, 400)), angle: ang(r.angle) };
    Object.assign(o, matKey(r));
    normRoute(o, r, [{ x: 150, y: 0 }]);
    if (!o.path.length) o.path = [{ x: 150, y: 0 }];
    return o;
  },

  build({ R, world, o }) {
    const L = routeLength(o), p = routeStart(o);
    const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(m(p.x), m(p.y)).setRotation(o.angle));
    world.createCollider(applyMat(R, R.ColliderDesc.cuboid(m(o.w) / 2, m(o.h) / 2).setFriction(1), o), body);
    const h = body.handle;
    return {
      state: { d: o.start * L },
      step(W, st, dir) {
        if (!L || !dir) return;
        const d = routeStep(o, L, st.d, dir, SLIDE_RATE);
        if (d === st.d) return;
        st.d = d;
        const q = routeAt(o, d);
        W.world.getRigidBody(h).setNextKinematicTranslation({ x: m(q.x), y: m(q.y) });
      },
      pose: (W, st) => routeAt(o, st.d),
      key: (st, out) => out.push(Math.round(st.d / 12)),
    };
  },

  rest: (o) => routeStart(o),
  under(ctx, o, D) {
    drawRoute(ctx, o, D.sel);
    const L = routeLength(o);
    if (D.editor && !o.loop && L > 0)
      for (const d of [0, L]) rectAt(ctx, routeAt(o, d), o.w, o.h, o.angle, null, 'rgba(183,138,53,.55)', 1.5 * D.u, [5 * D.u, 4 * D.u]);
  },
  draw(ctx, o, pos, D) {
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(o.angle);
    const w = o.w, h = o.h;
    ctx.fillStyle = COL.outline;
    ctx.beginPath();
    ctx.roundRect(-w / 2 - 1.2, -h / 2 - 1.2, w + 2.4, h + 2.4, 4);
    ctx.fill();
    ctx.fillStyle = COL.block;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 3);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = tones(COL.block).hi;
    ctx.fillRect(-w / 2, -h / 2, w, Math.min(4, h * 0.2));
    ctx.fillStyle = tones(COL.block).lo;
    ctx.fillRect(-w / 2, h / 2 - Math.min(4, h * 0.2), w, Math.min(4, h * 0.2));
    ctx.restore();
    // an inset panel and corner rivets: reads as a solid machined slab
    const i = Math.min(6, w / 5, h / 5);
    ctx.strokeStyle = COL.blockLine;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-w / 2 + i, -h / 2 + i, w - 2 * i, h - 2 * i);
    if (w > 26 && h > 26) {
      ctx.fillStyle = COL.blockLine;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(sx * (w / 2 - i - 4), sy * (h / 2 - i - 4), 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    {
      // the material runs round all four faces, just inside the edge (clockwise, so its outer side faces out)
      const x = w / 2 - 3, y = h / 2 - 3;
      const c = [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }];
      c.forEach((p, k) => matMark(ctx, p, c[(k + 1) % 4], o, 6));
    }
    if (D.sel) { ctx.strokeStyle = COL.sel; ctx.lineWidth = 2 * D.u; ctx.strokeRect(-w / 2 - 3 * D.u, -h / 2 - 3 * D.u, w + 6 * D.u, h + 6 * D.u); }
    ctx.restore();
    label(ctx, speedTag(o), pos.x, pos.y + 4, COL.blockInk, COL.block);
  },
  hit: (o, p, slop) => inRect(p, routeStart(o), o.w, o.h, o.angle, slop),
  contains: (o, p, r) => rectDist(p, routeStart(o), o.w, o.h, o.angle) < r - 2,
  rect: (o) => ({ ...routeStart(o), w: o.w, h: o.h, angle: o.angle }),
  route: true,
  handles: (o) => [...routeHandles(o), ...sizeHandles(o, routeStart(o))],
  drag(o, h, p, S) {
    if (dragRoute(o, h, p, S)) return;
    if (h.type === 'size') dragSize(o, p, S, routeStart(o), 12, 400, h);
  },
  mirror(o) { o.angle = wrapAngle(-o.angle); o.path = o.path.map((q) => ({ x: -q.x, y: q.y })); },
  readout: (o) => `${Math.round(o.w)}×${Math.round(o.h)}  ·  route ${Math.round(routeLength(o))}`,
  props: [speedProp, loopProp, matProp],
  actions: routeActions,
  hint: 'Drag the gold dots to shape the route, the diamond to set where it starts, the white square to resize. A/D turns it.',
};
