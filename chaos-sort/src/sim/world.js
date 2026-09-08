// World bootstrap: gravity + the floor. The floor is the single fixed
// boundary (no side walls, deliberately: a vehicle can drive off the end).
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';

// collision groups for fixed world geometry: only dynamic objects touch it
export function worldGroups() {
  const L = CONFIG.physics.layers;
  return (L.world << 16) | L.object;
}

// collision groups for a dynamic object (ship part, dropped shape): hits everything
export function objectGroups() {
  const L = CONFIG.physics.layers;
  return (L.object << 16) | (L.object | L.component | L.world);
}

export function initWorld(RAPIER) {
  G.RAPIER = RAPIER;
  G.world = new RAPIER.World({ x: 0, y: CONFIG.physics.gravity });
  G.world.timestep = CONFIG.physics.dt;

  const w = CONFIG.world;
  const floor = G.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, w.floorY + w.floorThickness / 2),
  );
  floorCollider = G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(w.floorHalfWidth, w.floorThickness / 2)
      .setFriction(w.floorFriction)
      .setRestitution(w.floorRestitution)
      .setCollisionGroups(worldGroups()),
    floor,
  );
  setFloor(true);
}

let floorCollider = null;

// The world floor is the workshop's; a level brings its own ground and
// switches it off, so a vehicle that drives off the map really falls.
export function setFloor(on) {
  G.floorOn = !!on;
  if (floorCollider) floorCollider.setEnabled(G.floorOn);
}
