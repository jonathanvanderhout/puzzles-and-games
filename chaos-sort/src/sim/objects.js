// Creating, destroying, dragging and reaping sortable objects. Everything
// type-specific comes from the object's registry record. Nothing here
// decides WHEN an object appears: ships unload into the satellite, and
// sim/satellite.js calls spawnObject.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { shapeOf } from '../registry/shapes.js';
import { burst } from './particles.js';

export function spawnObject(type, px, py) {
  const R = G.RAPIER;
  const body = G.world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(px, py).setLinearDamping(type.linearDamping).setCcdEnabled(true),
  );
  const collider = G.world.createCollider(
    shapeOf(type.shape).collider(R, type.geom)
      .setDensity(type.density)
      .setFriction(type.friction)
      .setRestitution(type.restitution),
    body,
  );
  const obj = { id: G.nextObjId++, type, body, collider, dragging: false, dead: false, heldBy: null,
    prev: { x: px, y: py } };   // position before the last step, for swept grab tests
  G.objects.push(obj);
  return obj;
}

export function destroyObject(obj, effect) {
  if (obj.dead) return;
  obj.dead = true;
  // drop every live reference to the body BEFORE removing it: calling into a
  // removed Rapier body panics the wasm and poisons every later call
  if (G.pointer.drag?.ref === obj) G.pointer.drag = null;
  if (G.pointer.hover?.ref === obj) G.pointer.hover = null;
  if (effect) {
    const t = obj.body.translation();
    burst(t.x, t.y, effect === 'incinerate' ? CONFIG.render.ember : obj.type.fill,
      effect === 'incinerate' ? CONFIG.effects.incinerateParticles : CONFIG.effects.clearParticles);
  }
  G.world.removeRigidBody(obj.body);
}

// A dragged object stays a live dynamic body: we steer it toward the cursor
// with velocity, not teleportation, so it still collides with everything
// and a release keeps whatever velocity it had (a natural throw).
export function beginObjectDrag(obj) {
  obj.dragging = true;
  obj.body.setGravityScale(0, true);
  obj.body.setAngvel(0, true);
  obj.body.setAngularDamping(CONFIG.input.dragAngularDamping);   // strong: the ball stops rolling in hand
}

// remember where every object was before this step (swept grab test)
export function tickRememberPositions() {
  for (const obj of G.objects) {
    if (obj.dead) continue;
    const t = obj.body.translation();
    obj.prev.x = t.x; obj.prev.y = t.y;
  }
}

export function tickObjectDrag(dt) {
  const d = G.pointer.drag;
  if (!d || d.kind !== 'object') return;
  const obj = d.ref;
  const t = obj.body.translation();
  const inp = CONFIG.input;
  let vx = (G.pointer.wx - t.x) * inp.dragStiffness;
  let vy = (G.pointer.wy - t.y) * inp.dragStiffness;
  const sp = Math.hypot(vx, vy);
  if (sp > inp.dragMaxSpeed) { vx *= inp.dragMaxSpeed / sp; vy *= inp.dragMaxSpeed / sp; }
  obj.body.setLinvel({ x: vx, y: vy }, true);
}

export function endObjectDrag(obj) {
  obj.dragging = false;
  obj.body.setGravityScale(1, true);
  obj.body.setAngularDamping(0);
  const v = obj.body.linvel();
  obj.body.setLinvel({ x: v.x * CONFIG.input.throwScale, y: v.y * CONFIG.input.throwScale }, true);
}

// The Clear button: every object not sitting in its bin (and not in the
// player's hand) is destroyed. Sorted objects stay where they are.
export function clearLooseObjects() {
  let n = 0;
  for (const obj of G.objects) {
    if (obj.dead || obj.dragging || obj.heldBy) continue;
    destroyObject(obj, 'clear'); n++;
  }
  G.objects = G.objects.filter((o) => !o.dead);
  return n;
}

export function tickReap() {
  const limit = CONFIG.world.floorY + CONFIG.world.despawnBelowFloor;
  for (const obj of G.objects) {
    if (obj.dead || obj.dragging) continue;
    if (obj.body.translation().y > limit) destroyObject(obj);
  }
  if (G.objects.some((o) => o.dead)) G.objects = G.objects.filter((o) => !o.dead);
}
