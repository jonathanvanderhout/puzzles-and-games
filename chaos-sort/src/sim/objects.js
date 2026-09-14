// Creating, destroying and reaping balls. Everything type-specific comes
// from the ball's registry record. Nothing here decides WHEN a ball
// appears: sim/waves.js calls spawnObject.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { shapeOf } from '../registry/shapes.js';
import { burst } from './particles.js';
import { objectGroups } from './world.js';

export function spawnObject(type, px, py, vx = 0, vy = 0, extra = {}) {
  const R = G.RAPIER;
  const body = G.world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(px, py).setLinvel(vx, vy).setLinearDamping(type.linearDamping).setCcdEnabled(true),
  );
  const collider = G.world.createCollider(
    shapeOf(type.shape).collider(R, type.geom)
      .setDensity(type.density)
      .setFriction(type.friction)
      .setRestitution(type.restitution)
      .setCollisionGroups(objectGroups()),
    body,
  );
  const obj = { id: G.nextObjId++, type, body, collider, dead: false,
    hp: type.hp, maxHp: type.hp, stillFor: 0,
    prev: { x: px, y: py },      // position before the last step (a portal resets it)
    ...extra };
  G.objects.push(obj);
  return obj;
}

export function destroyObject(obj, effect) {
  if (obj.dead) return;
  obj.dead = true;
  if (G.pointer.hover?.ref === obj) G.pointer.hover = null;
  if (effect) {
    const t = obj.body.translation();
    burst(t.x, t.y, obj.type.fill, CONFIG.effects.clearParticles);
  }
  G.world.removeRigidBody(obj.body);
}

// remember where every ball was before this step
export function tickRememberPositions() {
  for (const obj of G.objects) {
    if (obj.dead) continue;
    const t = obj.body.translation();
    obj.prev.x = t.x; obj.prev.y = t.y;
  }
}

// Every ball goes (restart).
export function clearObjects() {
  let n = 0;
  for (const obj of G.objects) {
    if (obj.dead) continue;
    destroyObject(obj); n++;
  }
  G.objects = [];
  return n;
}

export function tickReap() {
  if (G.objects.some((o) => o.dead)) G.objects = G.objects.filter((o) => !o.dead);
}
