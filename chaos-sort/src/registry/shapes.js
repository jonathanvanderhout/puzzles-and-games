// Shape registry. A "shape" is pure geometry: how to build a Rapier collider
// for it, how to hit-test a point against it, and how to trace its outline
// on a canvas. Both sortable objects and physical components pick a shape
// by name and pass a `geom` object; nothing else needs to know the maths.
//
// Everything is in the shape's LOCAL frame: the caller has already
// translated/rotated to the body's pose (for canvas) or attaches the
// collider to a positioned body (for Rapier).
//
// To add a shape: add an entry with the same five functions (pad() returns
// the geom grown by a margin, for selection outlines).

const TAU = Math.PI * 2;

function pointInPolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const SHAPES = {
  circle: {
    // geom: { radius, cx?, cy? } — cx/cy offset the disc from the body origin
    // (a wrecking ball on the end of a pendulum's arm)
    collider: (R, g) => R.ColliderDesc.ball(g.radius).setTranslation(g.cx || 0, g.cy || 0),
    hitTest: (g, lx, ly, pad = 0) => Math.hypot(lx - (g.cx || 0), ly - (g.cy || 0)) <= g.radius + pad,
    path(ctx, g, S) { ctx.beginPath(); ctx.arc((g.cx || 0) * S, (g.cy || 0) * S, g.radius * S, 0, TAU); },
    boundingRadius: (g) => Math.hypot(g.cx || 0, g.cy || 0) + g.radius,
    pad: (g, p) => ({ ...g, radius: g.radius + p }),
    // a circle is symmetric, so give it an off-centre dot that shows spin
    spinMark(ctx, g, S) {
      const r = g.radius * S;
      ctx.beginPath(); ctx.arc((g.cx || 0) * S + r * 0.45, (g.cy || 0) * S, r * 0.22, 0, TAU);
    },
  },

  box: {
    // geom: { halfWidth, halfHeight, cx?, cy? } — cx/cy offset the box from
    // the body origin (a flap hinged at one end: cx = halfWidth)
    collider: (R, g) => R.ColliderDesc.cuboid(g.halfWidth, g.halfHeight).setTranslation(g.cx || 0, g.cy || 0),
    hitTest: (g, lx, ly, pad = 0) => Math.abs(lx - (g.cx || 0)) <= g.halfWidth + pad && Math.abs(ly - (g.cy || 0)) <= g.halfHeight + pad,
    path(ctx, g, S) {
      const w = g.halfWidth * S, h = g.halfHeight * S;
      ctx.beginPath();
      ctx.roundRect((g.cx || 0) * S - w, (g.cy || 0) * S - h, w * 2, h * 2, Math.min(w, h) * 0.6);
    },
    boundingRadius: (g) => Math.hypot(Math.abs(g.cx || 0) + g.halfWidth, Math.abs(g.cy || 0) + g.halfHeight),
    pad: (g, p) => ({ ...g, halfWidth: g.halfWidth + p, halfHeight: g.halfHeight + p }),
  },

  polygon: {
    // geom: { points: [[x,y], ...] } — convex, any winding
    collider: (R, g) => R.ColliderDesc.convexHull(new Float32Array(g.points.flat())),
    hitTest: (g, lx, ly, pad = 0) => {
      if (pointInPolygon(g.points, lx, ly)) return true;
      if (!pad) return false;
      // cheap pad: check distance to each vertex/edge midpoint
      for (let i = 0; i < g.points.length; i++) {
        const [ax, ay] = g.points[i], [bx, by] = g.points[(i + 1) % g.points.length];
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (Math.hypot(lx - ax, ly - ay) <= pad || Math.hypot(lx - mx, ly - my) <= pad) return true;
      }
      return false;
    },
    path(ctx, g, S) {
      ctx.beginPath();
      g.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * S, y * S) : ctx.moveTo(x * S, y * S)));
      ctx.closePath();
    },
    boundingRadius: (g) => Math.max(...g.points.map(([x, y]) => Math.hypot(x, y))),
    // push every vertex away from the centroid; close enough for an outline
    pad(g, p) {
      const n = g.points.length;
      const cx = g.points.reduce((s, [x]) => s + x, 0) / n, cy = g.points.reduce((s, [, y]) => s + y, 0) / n;
      return { points: g.points.map(([x, y]) => { const d = Math.hypot(x - cx, y - cy) || 1; return [x + (x - cx) / d * p, y + (y - cy) / d * p]; }) };
    },
  },
};

export function shapeOf(name) {
  const s = SHAPES[name];
  if (!s) throw new Error(`unknown shape "${name}" — register it in registry/shapes.js`);
  return s;
}

// World-point → local-frame hit test for anything with a pose {x, y, angle}.
export function hitTestPosed(shapeName, geom, pose, wx, wy, pad = 0) {
  const dx = wx - pose.x, dy = wy - pose.y;
  const c = Math.cos(-(pose.angle || 0)), s = Math.sin(-(pose.angle || 0));
  return shapeOf(shapeName).hitTest(geom, dx * c - dy * s, dx * s + dy * c, pad);
}
