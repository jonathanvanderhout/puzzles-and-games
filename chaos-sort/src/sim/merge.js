// Straight runs of matching tiles are planned into ONE collider each.
//
// Two cuboids side by side are not the same thing as one cuboid twice as
// long. When a wheel crosses the seam it can catch on the inner face of the
// next box — the solver finds a contact there whose normal points sideways —
// and the machine loses speed over a floor the player drew as flat. Rapier
// has no notion of "these tiles are one surface", so we join them ourselves:
// a run of identical tiles in a straight line gets a single collider on the
// first tile of the run and the rest hand theirs in.
//
// Only the physics is joined. Every tile is still its own component: drawn,
// hit-tested, selected, dragged and edited one at a time.
//
// This module is pure planning — no Rapier — so it can be tested on its own
// and so sim/components.js stays the only place that makes colliders.
import { G } from '../state.js';
import { geomFor } from '../registry/components.js';
import { cellOf, centerOf, occupant } from '../grid.js';

// tiles whose colliders may be joined: anything that always sits still
function mergeable(comp) {
  return !!comp.def.merge && !comp.def.motor && !comp.def.bodyPose
    && !!comp.body && !comp.inPlay && !comp.removed;
}

// Everything that has to match for two tiles to be the same surface.
function kindKey(comp) {
  const def = comp.def, g = geomFor(def, comp.inst);
  const m = def.materialOf ? def.materialOf(comp.inst) : null;
  return [comp.kind, g.halfWidth, g.halfHeight, g.cx || 0, g.cy || 0,
    Math.round(comp.inst.angle * 1e4), m?.friction ?? '', m?.restitution ?? ''].join(':');
}

const posKey = (x, y) => `${Math.round(x * 1e3)},${Math.round(y * 1e3)}`;

// The runs the current layout should be joined into: one group per tile that
// leads a run, plus a group of one for every tile that leads nothing.
// Each group is { id, comps, geom } where geom is the merged collider's
// geometry in the LEADER's local frame.
export function planMerges() {
  const all = G.components.filter(mergeable);
  if (!all.length) return [];
  const chained = planChains(all.filter((c) => c.def.chain));
  const taken = new Set(chained.flatMap((g) => (g.comps.length > 1 ? g.comps : [])));
  return [...chained.filter((g) => g.comps.length > 1), ...planBoxes(all.filter((c) => c.def.shape === 'box' && !taken.has(c))),
    ...chained.filter((g) => g.comps.length === 1)];
}

function planBoxes(tiles) {
  if (!tiles.length) return [];
  const at = new Map();
  for (const c of tiles) at.set(posKey(c.inst.x, c.inst.y), c);

  // a run walks along the tile's own axes: +local x for anything, and
  // +local y as well when the tile is square (a block), which is the only
  // case where tiles stack edge to edge in that direction too
  const axesOf = (comp) => {
    const g = geomFor(comp.def, comp.inst);
    return g.halfWidth === g.halfHeight ? ['x', 'y'] : ['x'];
  };
  const stepOf = (comp, axis) => {
    const g = geomFor(comp.def, comp.inst), a = comp.inst.angle;
    const d = axis === 'x' ? g.halfWidth * 2 : g.halfHeight * 2;      // tiles touch face to face
    return axis === 'x' ? { x: Math.cos(a) * d, y: Math.sin(a) * d } : { x: -Math.sin(a) * d, y: Math.cos(a) * d };
  };

  // left to right, top to bottom, so the same layout always plans the same way
  tiles.sort((a, b) => a.inst.y - b.inst.y || a.inst.x - b.inst.x);
  const taken = new Set();
  const groups = [];
  for (const axis of ['x', 'y']) {                 // whole rows first, then whole columns
    for (const comp of tiles) {
      if (taken.has(comp) || !axesOf(comp).includes(axis)) continue;
      const key = kindKey(comp), step = stepOf(comp, axis);
      // only start a run at its beginning
      const back = at.get(posKey(comp.inst.x - step.x, comp.inst.y - step.y));
      if (back && !taken.has(back) && kindKey(back) === key) continue;
      const run = [comp];
      for (;;) {
        const last = run[run.length - 1];
        const next = at.get(posKey(last.inst.x + step.x, last.inst.y + step.y));
        if (!next || taken.has(next) || kindKey(next) !== key) break;
        run.push(next);
      }
      if (run.length < 2) continue;                   // a tile on its own is dealt with below
      for (const c of run) taken.add(c);
      groups.push(makeGroup(run, axis, key));
    }
  }
  for (const comp of tiles) if (!taken.has(comp)) groups.push(makeGroup([comp], 'x', kindKey(comp)));
  return groups;
}

// ---- sloped runs ----------------------------------------------------------
// A ramp says where its surface carries on (def.chain): the next cell along,
// in its own frame, and what that tile has to be. Follow the chain and the
// whole slope becomes one convex shape.
//
// The catch is that the convex hull of a stepped run covers a little more
// than the tiles do — for each step up, the triangle tucked under the next
// tile. That is only fair to merge when the player has already filled that
// cell with something solid, which is how a hill gets built anyway. Where
// they have not, the run stops there and those two tiles stay separate:
// physics never claims ground the drawing does not show.
const KEY_OF = (comp) => [comp.kind, Math.round(comp.inst.angle * 1e4),
  ...(comp.def.chainKeys ?? []).map((k) => comp.inst[k])].join(':');

// the world cell a tile's surface carries on into, and what must be there
function chainTarget(comp) {
  const c = comp.def.chain(comp.inst);
  const a = comp.inst.angle, cs = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
  const k = cellOf(comp.inst.x, comp.inst.y);
  return { col: k.col + c.dx * cs - c.dy * sn, row: k.row + c.dx * sn + c.dy * cs, want: c.want };
}

// The cell the hull would swallow between two tiles of a run: the diagonal
// neighbour on the solid side of the surface. Null when the step is straight
// (a shallow run's two halves), where the hull adds nothing at all.
function sliverCell(a, b) {
  const ka = cellOf(a.inst.x, a.inst.y), kb = cellOf(b.inst.x, b.inst.y);
  if (ka.col === kb.col || ka.row === kb.row) return null;
  const mid = { x: (a.inst.x + b.inst.x) / 2, y: (a.inst.y + b.inst.y) / 2 };
  const dir = { x: b.inst.x - a.inst.x, y: b.inst.y - a.inst.y };
  const side = (p) => Math.sign(dir.x * (p.y - mid.y) - dir.y * (p.x - mid.x));
  const solid = side(centroidOf(a));
  for (const k of [{ col: kb.col, row: ka.row }, { col: ka.col, row: kb.row }]) {
    if (side(centerOf(k.col, k.row)) === solid) return k;
  }
  return null;
}

function centroidOf(comp) {
  const g = geomFor(comp.def, comp.inst), a = comp.inst.angle;
  const n = g.points.length;
  const cx = g.points.reduce((s, [x]) => s + x, 0) / n, cy = g.points.reduce((s, [, y]) => s + y, 0) / n;
  return { x: comp.inst.x + cx * Math.cos(a) - cy * Math.sin(a), y: comp.inst.y + cx * Math.sin(a) + cy * Math.cos(a) };
}

function planChains(tiles) {
  if (!tiles.length) return [];
  const at = new Map();
  for (const c of tiles) { const k = cellOf(c.inst.x, c.inst.y); at.set(`${k.col},${k.row}`, c); }
  // a tile is the start of a run when nothing chains into it
  const fedBy = new Map();
  for (const c of tiles) {
    const t = chainTarget(c);
    fedBy.set(`${t.col},${t.row}|${JSON.stringify(t.want)}|${Math.round(c.inst.angle * 1e4)}`, c);
  }
  const wants = (comp) => JSON.stringify(Object.fromEntries((comp.def.chainKeys ?? []).map((k) => [k, comp.inst[k]])));
  const isStart = (c) => {
    const k = cellOf(c.inst.x, c.inst.y);
    const feeder = fedBy.get(`${k.col},${k.row}|${wants(c)}|${Math.round(c.inst.angle * 1e4)}`);
    return !feeder || feeder === c;
  };
  tiles.sort((a, b) => a.inst.y - b.inst.y || a.inst.x - b.inst.x);
  const taken = new Set(), groups = [];
  for (const comp of tiles) {
    if (taken.has(comp) || !isStart(comp)) continue;
    const run = [comp];
    for (;;) {
      const last = run[run.length - 1], t = chainTarget(last);
      const next = at.get(`${t.col},${t.row}`);
      if (!next || taken.has(next) || next === comp) break;
      if (Math.round(next.inst.angle * 1e4) !== Math.round(last.inst.angle * 1e4)) break;
      if (wants(next) !== JSON.stringify(t.want)) break;
      const sliver = sliverCell(last, next);            // the hull may not invent ground
      if (sliver) {
        const filler = occupant(sliver.col, sliver.row);
        if (!filler || !filler.def.fillsCell) break;
      }
      run.push(next);
    }
    for (const c of run) taken.add(c);
    groups.push(hullGroup(run));
  }
  for (const comp of tiles) if (!taken.has(comp)) groups.push(hullGroup([comp]));
  return groups;
}

// One convex shape for the whole run, in the leader's local frame. Rapier
// takes the convex hull of the points it is given, so handing it every
// tile's corners is enough.
function hullGroup(run) {
  const leader = run[0], a = leader.inst.angle;
  const cs = Math.cos(-a), sn = Math.sin(-a);
  const points = [];
  for (const c of run) {
    const dx = c.inst.x - leader.inst.x, dy = c.inst.y - leader.inst.y;
    const ox = dx * cs - dy * sn, oy = dx * sn + dy * cs;        // the tile's offset, in the leader's frame
    for (const [px, py] of geomFor(c.def, c.inst).points) points.push([px + ox, py + oy]);
  }
  const k = cellOf(leader.inst.x, leader.inst.y);
  return { id: `${KEY_OF(leader)}|chain|${run.length}|${k.col},${k.row}`, comps: run, geom: { points } };
}

function makeGroup(run, axis, key) {
  const leader = run[0];
  const g = geomFor(leader.def, leader.inst), n = run.length;
  const geom = axis === 'x'
    ? { halfWidth: g.halfWidth * n, halfHeight: g.halfHeight, cx: (g.cx || 0) + g.halfWidth * (n - 1), cy: g.cy || 0 }
    : { halfWidth: g.halfWidth, halfHeight: g.halfHeight * n, cx: g.cx || 0, cy: (g.cy || 0) + g.halfHeight * (n - 1) };
  return { id: `${key}|${axis}|${n}|${posKey(leader.inst.x, leader.inst.y)}`, comps: run, geom };
}
