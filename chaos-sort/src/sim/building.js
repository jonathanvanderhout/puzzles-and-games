// The building: the hall that houses the bins, and the thing the raiders
// are trying to level. Its footprint is derived from the bins (so it must
// be built after them): their span plus CONFIG.building.margin cells each
// side, snapped to grid lines. Two solid walls stand on that footprint,
// open on top so the satellite's drops still reach the bins.
//
// It has health. sim/impacts.js and sim/bins.js call damageBuilding when a
// rock reaches its floor, walls or bins; at zero the game is over. The sim
// keeps running after that, the raiders just stop coming.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { worldGroups, claimBody } from './world.js';
import { CELL } from '../grid.js';

const BD = CONFIG.building;

export function initBuilding() {
  const R = G.RAPIER, floorY = CONFIG.world.floorY;
  let lo = Infinity, hi = -Infinity;
  for (const b of G.bins) {
    const halfW = b.innerHalfWidth + b.wallThickness / 2;   // to the wall's centre line, which sits on a grid line
    lo = Math.min(lo, b.x - halfW); hi = Math.max(hi, b.x + halfW);
  }
  const x0 = Math.floor(lo / CELL) * CELL - BD.margin * CELL;
  const x1 = Math.ceil(hi / CELL) * CELL + BD.margin * CELL;
  const body = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, floorY));
  for (const x of [x0, x1]) {
    G.world.createCollider(
      R.ColliderDesc.cuboid(BD.wallThickness / 2, BD.height / 2)
        .setTranslation(x, -BD.height / 2)
        .setFriction(0.4).setRestitution(0.1)
        .setCollisionGroups(worldGroups()),
      body,
    );
  }
  claimBody(body, { kind: 'building', ref: null });
  G.building = { hp: BD.maxHealth, max: BD.maxHealth, flash: 0, x0, x1, height: BD.height, wallThickness: BD.wallThickness, body };
}

// Is a world x over the building's floor (between the walls)?
export function insideBuilding(x) {
  const b = G.building;
  return x >= b.x0 && x <= b.x1;
}

export function damageBuilding(amount) {
  const b = G.building;
  if (b.hp <= 0) return;
  b.hp = Math.max(0, b.hp - amount);
  b.flash = 1;
  if (b.hp === 0) G.gameOver = true;
}

export function tickBuilding(dt) {
  G.building.flash = Math.max(0, G.building.flash - dt * 2);
}
