// Block: slides along its route while A or D is held. D pushes it toward the
// route's D end, A pulls it back toward A. A looped route never runs out.
import { SLIDE_RATE, clamp, wrapAngle } from '../core.js';
import {
  COL, pivot, tones, ang, num, pt, round1, m, normRoute, routeLength, routeAt, routeStart, routeStep, drawRoute, rectAt,
  inRect, rectDist, rotate, segDist, routeHandles, dragRoute, sizeHandles, dragSize, label, speedProp, speedTag, loopProp, routeActions,
  matProp, matKey, applyMat, matMark,
} from './common.js';
import { BOARD } from '../core.js';

// A block is a w×h rectangle, or, once its corners are freed, any simple
// four-sided shape: `pts` holds the four corners in the block's own frame
// (before `angle`), relative to the start of its route. Concave shapes are
// fine; a drag that would make the edges cross is refused.
const PT_MAX = 300; // how far a corner may sit from the block's centre
const AREA_MIN = 150;
const rectPts = (w, h) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const cornersOf = (o) => o.pts ?? rectPts(o.w, o.h);
const area2 = (P) => P.reduce((s, p, k) => { const q = P[(k + 1) % P.length]; return s + p.x * q.y - q.x * p.y; }, 0);
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function segsCross(a, b, c, d) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)) && d1 && d2 && d3 && d4;
}
const simple = (P) => !segsCross(P[0], P[1], P[2], P[3]) && !segsCross(P[1], P[2], P[3], P[0]) && Math.abs(area2(P)) / 2 >= AREA_MIN;
// corners in world space for a block whose centre is at c
const worldPts = (o, c) => cornersOf(o).map((q) => { const r = rotate(q, o.angle); return { x: c.x + r.x, y: c.y + r.y }; });
function inPoly(p, P) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++)
    if ((P[i].y > p.y) !== (P[j].y > p.y) && p.x < ((P[j].x - P[i].x) * (p.y - P[i].y)) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  return inside;
}
const polyDist = (p, P) => (inPoly(p, P) ? 0 : Math.min(...P.map((a, k) => segDist(p, a, P[(k + 1) % P.length]))));
// convex pieces for the collider: the quad itself, or two triangles split
// at its one reflex corner
function convexParts(P) {
  const s = Math.sign(area2(P));
  const k = P.findIndex((_, i) => Math.sign(cross(P[(i + 3) % 4], P[i], P[(i + 1) % 4])) === -s);
  if (k < 0) return [P];
  const at = (i) => P[(k + i) % 4];
  return [[at(0), at(1), at(2)], [at(0), at(2), at(3)]];
}
function tracePoly(ctx, P) {
  ctx.beginPath();
  P.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath();
}

export default {
  key: 'block', list: 'blocks', label: 'Block', layer: 45, swatch: COL.block, controlled: true,
  blurb: 'Slides along its route: D toward the D end, A back.',
  make: (x, y) => ({ x, y, w: 60, h: 60, angle: 0, speed: 'normal', path: [{ x: x > BOARD.w - 180 ? -150 : 150, y: 0 }], start: 0, loop: false }),
  norm(r) {
    const o = { ...pt(r), w: round1(clamp(num(r.w, 60), 12, 400)), h: round1(clamp(num(r.h, 60), 12, 400)), angle: ang(r.angle) };
    if (Array.isArray(r.pts) && r.pts.length === 4) {
      const P = r.pts.map((q) => ({ x: round1(clamp(num(q?.x, 0), -PT_MAX, PT_MAX)), y: round1(clamp(num(q?.y, 0), -PT_MAX, PT_MAX)) }));
      if (simple(P)) o.pts = P;
    }
    Object.assign(o, matKey(r));
    normRoute(o, r, [{ x: 150, y: 0 }]);
    if (!o.path.length) o.path = [{ x: 150, y: 0 }];
    return o;
  },

  build({ R, world, o }) {
    const L = routeLength(o), p = routeStart(o);
    const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(m(p.x), m(p.y)).setRotation(o.angle));
    if (!o.pts) world.createCollider(applyMat(R, R.ColliderDesc.cuboid(m(o.w) / 2, m(o.h) / 2).setFriction(1), o), body);
    else
      for (const part of convexParts(o.pts)) {
        const desc = R.ColliderDesc.convexHull(new Float32Array(part.flatMap((q) => [m(q.x), m(q.y)])));
        if (desc) world.createCollider(applyMat(R, desc.setFriction(1), o), body);
      }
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
      for (const d of [0, L]) {
        if (!o.pts) { rectAt(ctx, routeAt(o, d), o.w, o.h, o.angle, null, 'rgba(183,138,53,.55)', 1.5 * D.u, [5 * D.u, 4 * D.u]); continue; }
        ctx.save();
        ctx.setLineDash([5 * D.u, 4 * D.u]);
        ctx.strokeStyle = 'rgba(183,138,53,.55)';
        ctx.lineWidth = 1.5 * D.u;
        tracePoly(ctx, worldPts(o, routeAt(o, d)));
        ctx.stroke();
        ctx.restore();
      }
  },
  draw(ctx, o, pos, D) {
    if (o.pts) return drawFree(ctx, o, pos, D);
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
  hit: (o, p, slop) => (o.pts ? polyDist(p, worldPts(o, routeStart(o))) < slop : inRect(p, routeStart(o), o.w, o.h, o.angle, slop)),
  contains: (o, p, r) => (o.pts ? polyDist(p, worldPts(o, routeStart(o))) : rectDist(p, routeStart(o), o.w, o.h, o.angle)) < r - 2,
  rect: (o) => ({ ...routeStart(o), w: o.w, h: o.h, angle: o.angle }),
  route: true,
  handles: (o) => [
    ...routeHandles(o),
    ...(o.pts ? worldPts(o, routeStart(o)).map((q, k) => ({ type: 'size', corner: k, x: q.x, y: q.y })) : sizeHandles(o, routeStart(o))),
  ],
  drag(o, h, p, S) {
    if (dragRoute(o, h, p, S)) return;
    if (h.type !== 'size') return;
    if (h.corner == null) return dragSize(o, p, S, routeStart(o), 12, 400, h);
    // a freed corner moves on its own; the others stay where they are
    const c = routeStart(o), q = rotate({ x: p.x - c.x, y: p.y - c.y }, -o.angle);
    const P = o.pts.map((v) => ({ ...v }));
    P[h.corner] = { x: clamp(S.v(q.x), -PT_MAX, PT_MAX), y: clamp(S.v(q.y), -PT_MAX, PT_MAX) };
    if (simple(P)) o.pts = P;
  },
  mirror(o) {
    o.angle = wrapAngle(-o.angle);
    o.path = o.path.map((q) => ({ x: -q.x, y: q.y }));
    if (o.pts) o.pts = o.pts.map((q) => ({ x: -q.x, y: q.y }));
  },
  readout: (o) => `${o.pts ? 'free corners' : `${Math.round(o.w)}×${Math.round(o.h)}`}  ·  route ${Math.round(routeLength(o))}`,
  props: [speedProp, loopProp, matProp],
  actions: [
    ...routeActions,
    {
      label: 'Free corners',
      enabled: (o) => !o.pts,
      run: (o) => { o.pts = rectPts(o.w, o.h); },
    },
    {
      label: 'Make rectangle',
      enabled: (o) => !!o.pts,
      run: (o) => {
        // the rectangle that fits the corners, centred where they are
        const P = o.pts, xs = P.map((q) => q.x), ys = P.map((q) => q.y);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const mid = rotate({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, o.angle);
        o.w = round1(clamp(x1 - x0, 12, 400));
        o.h = round1(clamp(y1 - y0, 12, 400));
        o.x = round1(o.x + mid.x);
        o.y = round1(o.y + mid.y);
        delete o.pts;
      },
    },
  ],
  hint: 'Drag the gold dots to shape the route, the diamond to set where it starts, the white squares to resize (or, with Free corners, to move each corner). A/D turns it.',
};

// a block with freed corners: the same slab, cut to its shape
function drawFree(ctx, o, pos, D) {
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(o.angle);
  let P = o.pts;
  if (area2(P) < 0) P = [...P].reverse(); // clockwise on screen, so edge normals face out
  ctx.lineJoin = 'round';
  tracePoly(ctx, P);
  ctx.strokeStyle = COL.outline;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = COL.block;
  ctx.fill();
  // lit from above: faces that look up get a light band, faces that look down a dark one
  ctx.save();
  tracePoly(ctx, P);
  ctx.clip();
  const { hi, lo } = tones(COL.block);
  ctx.lineWidth = 8;
  P.forEach((a, k) => {
    const b = P[(k + 1) % 4], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const n = rotate({ x: (b.y - a.y) / l, y: -(b.x - a.x) / l }, o.angle); // outward normal, on screen
    if (Math.abs(n.y) < 0.35) return;
    ctx.strokeStyle = n.y < 0 ? hi : lo;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  });
  ctx.restore();
  // rivets a little in from each corner
  const cx = P.reduce((s, q) => s + q.x, 0) / 4, cy = P.reduce((s, q) => s + q.y, 0) / 4;
  ctx.fillStyle = COL.blockLine;
  for (const q of P) {
    const dx = cx - q.x, dy = cy - q.y, l = Math.hypot(dx, dy);
    if (l < 22) continue;
    ctx.beginPath();
    ctx.arc(q.x + (dx / l) * 11, q.y + (dy / l) * 11, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  // the material runs round every face, just inside the edge
  P.forEach((a, k) => {
    const b = P[(k + 1) % 4], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / l) * 3, ny = ((b.x - a.x) / l) * 3; // inward
    matMark(ctx, { x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, o, 6);
  });
  if (D.sel) { tracePoly(ctx, P); ctx.strokeStyle = COL.sel; ctx.lineWidth = 2 * D.u; ctx.stroke(); }
  ctx.restore();
  const c = rotate({ x: cx, y: cy }, o.angle);
  label(ctx, speedTag(o), pos.x + c.x, pos.y + c.y + 4, COL.blockInk, COL.block);
}
