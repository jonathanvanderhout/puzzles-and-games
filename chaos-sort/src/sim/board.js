// The board: a wall down each side, one fixed peg per grid cell, the spout
// above and the vault below. Built once; the pegs are switched off and on
// as pieces come and go (a piece with a shape replaces the peg it stands
// on; a field leaves it there).
//
// The vault is where balls end up. tickBoard watches every ball: one that
// drops below the bottom row is "arrived" and handed to the economy (a good
// guy pays, an enemy takes its toll) and removed. A ball that has sat still
// too long — wedged on a piece, resting on a spinner's hub — gets a nudge
// so nothing stays on the board for ever.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { worldGroups } from './world.js';
import { boardRect, allCells, centerOf, cellKey, cellOfComponent } from '../grid.js';
import { ballArrived } from './economy.js';
import { destroyObject } from './objects.js';

const B = CONFIG.board;

export function initBoard() {
  const R = G.RAPIER, r = { ...boardRect() };
  r.x0 -= B.wallGap; r.x1 += B.wallGap;    // the walls' inner faces sit clear of the outer pegs
  const top = r.y0 - B.spoutHeight, bottom = r.y1 + B.vaultDepth;
  const body = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, 0));
  const wall = (x) => G.world.createCollider(
    R.ColliderDesc.cuboid(B.wallThickness / 2, (bottom - top) / 2 + 1)
      .setTranslation(x, (top + bottom) / 2)
      .setFriction(B.wallFriction).setRestitution(B.wallRestitution)
      .setCollisionGroups(worldGroups()),
    body,
  );
  wall(r.x0 - B.wallThickness / 2);
  wall(r.x1 + B.wallThickness / 2);
  const pegs = new Map();
  for (const k of allCells()) {
    const p = centerOf(k.col, k.row);
    const c = G.world.createCollider(
      R.ColliderDesc.ball(B.pegRadius).setTranslation(p.x, p.y)
        .setFriction(B.pegFriction).setRestitution(B.pegRestitution)
        .setCollisionGroups(worldGroups()),
      body,
    );
    pegs.set(cellKey(k.col, k.row), { col: k.col, row: k.row, x: p.x, y: p.y, collider: c, on: true });
  }
  G.board = { body, pegs, ...r, top, bottom, spoutY: top + 0.6, arriveY: r.y1 + B.vaultDepth };
}

export function pegAt(col, row) { return G.board.pegs.get(cellKey(col, row)) ?? null; }

// A peg is solid unless a solid piece stands on it.
function syncPegs() {
  const covered = new Set();
  for (const c of G.components) {
    if (!c.def.shape) continue;
    const k = cellOfComponent(c);
    covered.add(cellKey(k.col, k.row));
  }
  for (const [key, peg] of G.board.pegs) {
    const on = !covered.has(key);
    if (on !== peg.on) { peg.on = on; peg.collider.setEnabled(on); }
  }
}

export function tickBoard(dt) {
  syncPegs();
  const arriveY = G.board.arriveY;
  for (const obj of G.objects) {
    if (obj.dead) continue;
    const t = obj.body.translation();
    if (t.y >= arriveY) { ballArrived(obj); continue; }
    // wedged? a ball still for stuckAfter seconds gets a shove
    const v = obj.body.linvel();
    if (Math.hypot(v.x, v.y) < 0.15 && t.y > G.board.y0) obj.stillFor += dt; else obj.stillFor = 0;
    if (obj.stillFor > B.stuckAfter) {
      obj.stillFor = 0;
      const a = (Math.random() - 0.5) * Math.PI;    // mostly sideways, a little up
      obj.body.applyImpulse({ x: Math.sin(a) * B.stuckNudge * obj.body.mass(), y: -Math.abs(Math.cos(a)) * B.stuckNudge * 0.6 * obj.body.mass() }, true);
    }
    if (t.y > G.board.bottom + B.despawnBelow) destroyObject(obj);
  }
}

// A drop point on the spout: anywhere across the middle of the board.
export function spoutPoint() {
  const b = G.board, w = (b.x1 - b.x0) * B.spoutSpread;
  return { x: (Math.random() - 0.5) * w, y: b.spoutY, vx: (Math.random() - 0.5) * 2 * B.spoutJitter };
}

