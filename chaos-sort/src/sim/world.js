// World bootstrap: gravity + the floor. The floor is the single fixed
// boundary in v0 (no side walls, deliberately).
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';

export function initWorld(RAPIER) {
  G.RAPIER = RAPIER;
  G.world = new RAPIER.World({ x: 0, y: CONFIG.physics.gravity });
  G.world.timestep = CONFIG.physics.dt;

  const w = CONFIG.world;
  const floor = G.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, w.floorY + w.floorThickness / 2),
  );
  G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(w.floorHalfWidth, w.floorThickness / 2)
      .setFriction(w.floorFriction)
      .setRestitution(w.floorRestitution),
    floor,
  );
}
