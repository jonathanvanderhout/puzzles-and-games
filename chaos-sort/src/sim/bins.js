// Bins: one per colour (generalised to N), built as real geometry on the
// floor so objects stay physical once inside. A bin's catch region is the
// rectangle between its walls, from the floor up to a little below the rim.
//
// Rules:
//   object whose sortKey matches enters the region  -> held (stays as an object)
//   object with a different sortKey enters           -> incinerated
//   held object leaves the region (e.g. dragged out) -> no longer held
//   every bin holds >= 1                             -> one from each clears,
//                                                       +1 spendable set
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { worldGroups } from './world.js';
import { destroyObject } from './objects.js';

export function initBins() {
  const R = G.RAPIER;
  const B = CONFIG.bins;
  const colors = CONFIG.colors;
  const startX = B.centerX - ((colors.length - 1) * B.spacing) / 2;
  const floorY = CONFIG.world.floorY;

  G.bins = colors.map((c, i) => {
    const x = startX + i * B.spacing;
    const body = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x, floorY));
    const halfW = B.width / 2 + B.wallThickness / 2;
    for (const side of [-1, 1]) {
      G.world.createCollider(
        R.ColliderDesc.cuboid(B.wallThickness / 2, B.wallHeight / 2)
          .setTranslation(side * halfW, -B.wallHeight / 2)
          .setFriction(B.wallFriction)
          .setCollisionGroups(worldGroups()),
        body,
      );
    }
    return {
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
