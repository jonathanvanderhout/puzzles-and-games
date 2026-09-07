// Bins: one per colour (generalised to N), built as real geometry on the
// floor so objects stay physical once inside. A bin's catch region is the
// rectangle between its walls, from the floor up to a little below the rim.
//
// Rules:
//   object whose sortKey matches enters the region  -> held (stays as an object)
//   object with a different sortKey enters           -> incinerated
//   a rock falls in                                   -> the building takes its damage
//   held object leaves the region (e.g. dragged out) -> no longer held
//   every bin holds >= 1                             -> one from each clears,
//                                                       +1 spendable set
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { worldGroups, claimBody } from './world.js';
import { destroyObject } from './objects.js';
import { damageBuilding } from './building.js';
import { CELL } from '../grid.js';

export function initBins() {
  const R = G.RAPIER;
  const B = CONFIG.bins;
  const colors = CONFIG.colors;
  const startX = B.centerX - ((colors.length - 1) * B.spacing) / 2;
  const floorY = CONFIG.world.floorY;

  G.bins = colors.map((c, i) => {
    const halfW = B.width / 2 + B.wallThickness / 2;      // centre to wall centre
    // nudge so the left wall's centre lands on a grid line (the right one follows if width fits the grid)
    const raw = startX + i * B.spacing;
    const x = Math.round((raw - halfW) / CELL) * CELL + halfW;
    const body = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x, floorY));
    for (const side of [-1, 1]) {
      G.world.createCollider(
        R.ColliderDesc.cuboid(B.wallThickness / 2, B.wallHeight / 2)
          .setTranslation(side * halfW, -B.wallHeight / 2)
          .setFriction(B.wallFriction)
          .setCollisionGroups(worldGroups()),
        body,
      );
    }
    const bin = {
      id: i,
      sortKey: c.key,
      label: c.label,
      hex: c.hex,
      x,
      body,
      innerHalfWidth: B.width / 2,
      wallHeight: B.wallHeight,
      wallThickness: B.wallThickness,
      flash: 0,          // incineration flash, visual only
      pulse: 0,          // set-clear pulse, visual only
    };
    claimBody(body, { kind: 'bin', ref: bin });
    return bin;
  });
}

function binContaining(wx, wy) {
  const floorY = CONFIG.world.floorY;
  for (const bin of G.bins) {
    if (Math.abs(wx - bin.x) <= bin.innerHalfWidth &&
        wy <= floorY && wy >= floorY - bin.wallHeight + CONFIG.bins.catchDepth) return bin;
  }
  return null;
}

export function heldIn(bin) {
  return G.objects.filter((o) => !o.dead && o.heldBy === bin);
}

export function tickBins(dt) {
  for (const obj of G.objects) {
    if (obj.dead || obj.dragging) { continue; }
    const t = obj.body.translation();
    const bin = binContaining(t.x, t.y);
    if (!bin) { obj.heldBy = null; continue; }
    if (bin.sortKey === obj.type.sortKey) {
      if (obj.heldBy !== bin) { obj.heldBy = bin; obj.enteredAt = G.time; }
    } else if (obj.type.hostile) {
      bin.flash = 1;
      damageBuilding(obj.type.damage);
      destroyObject(obj, 'impact');
    } else {
      bin.flash = 1;
      G.incinerated++;
      destroyObject(obj, 'incinerate');
    }
  }
  for (const bin of G.bins) {
    bin.flash = Math.max(0, bin.flash - dt * 3);
    bin.pulse = Math.max(0, bin.pulse - dt * 2);
  }
  maybeClearSet();
}

function maybeClearSet() {
  if (G.bins.length === 0) return;
  const picks = [];
  for (const bin of G.bins) {
    const held = heldIn(bin);
    if (held.length === 0) return;
    held.sort((a, b) => a.enteredAt - b.enteredAt);
    picks.push(held[0]);
  }
  for (const obj of picks) destroyObject(obj, 'clear');
  for (const bin of G.bins) bin.pulse = 1;
  G.sets++;
  G.setsCleared++;
}
