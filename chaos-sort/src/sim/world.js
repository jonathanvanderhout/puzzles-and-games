// World bootstrap: gravity + the floor (the pad; the building's walls are in sim/building.js).
// The floor is the single fixed boundary in v0 (no side walls, deliberately).
//
// Also the body -> owner map: every rigid body that matters to a collision
// event (objects, components, the floor, bin walls) is claimed here, so
// sim/impacts.js can turn a pair of collider handles back into "this rock
// hit that plank".
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';

const owners = new Map();   // body handle -> { kind: 'object'|'component'|'floor'|'bin', ref }

export function claimBody(body, owner) { owners.set(body.handle, owner); }
export function releaseBody(body) { owners.delete(body.handle); }
export function ownerOfCollider(handle) {
  const c = G.world.getCollider(handle);
  const b = c && c.parent();
  return b ? owners.get(b.handle) ?? null : null;
}

// collision groups for fixed world geometry: only sortable objects touch it
export function worldGroups() {
  const L = CONFIG.physics.layers;
  return (L.world << 16) | L.object;
}

export function initWorld(RAPIER) {
  G.RAPIER = RAPIER;
  G.world = new RAPIER.World({ x: 0, y: CONFIG.physics.gravity });
  G.world.timestep = CONFIG.physics.dt;
  G.eventQueue = new RAPIER.EventQueue(true);   // collision starts, drained by sim/impacts.js after each step

  const w = CONFIG.world;
  const floor = G.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, w.floorY + w.floorThickness / 2),
  );
  G.world.createCollider(
    RAPIER.ColliderDesc.cuboid(w.floorHalfWidth, w.floorThickness / 2)
      .setFriction(w.floorFriction)
      .setRestitution(w.floorRestitution)
      .setCollisionGroups(worldGroups()),
    floor,
  );
  claimBody(floor, { kind: 'floor', ref: null });
}
