// Places, moves and drives component instances. The `sim` context handed
// to def.tick is { objects, world, RAPIER, dt, time, burst }. Generic over the registry:
// any type with a shape gets a kinematic body that is re-synced from its
// instance pose every tick (so dragging/rotating it live just works and the
// running simulation collides with it correctly); any type with a tick()
// gets called before each step.
import { G } from '../state.js';
import { COMPONENT_TYPES, createInstance, geomFor, bodyPoseOf } from '../registry/components.js';
import { shapeOf } from '../registry/shapes.js';
import { CONFIG } from '../gameConfig.js';
import { burst } from './particles.js';

function geomKey(def, inst) {
  return def.geomOf ? JSON.stringify(def.geomOf(inst)) : '';
}

function buildCollider(comp) {
  const R = G.RAPIER, def = comp.def;
  if (comp.collider) G.world.removeCollider(comp.collider, true);
  comp.collider = G.world.createCollider(
    shapeOf(def.shape).collider(R, geomFor(def, comp.inst)).setFriction(def.friction).setRestitution(def.restitution),
    comp.body,
  );
  comp.geomKey = geomKey(def, comp.inst);
}

export function placeComponent(kind, x, y, angle = 0) {
  const def = COMPONENT_TYPES[kind];
  const inst = createInstance(kind, x, y, angle);
  const comp = { id: G.nextCompId++, kind, def, inst, body: null, collider: null, dragging: false, geomKey: '' };

  if (def.shape) {
    const R = G.RAPIER, pose = bodyPoseOf(def, inst);
    comp.body = G.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(pose.x, pose.y).setRotation(pose.angle),
    );
    buildCollider(comp);
  }
  G.components.push(comp);
  return comp;
}

// A copy with the same settings, offset a little so it does not sit on
// top of the original. The caller has already paid for it.
export function duplicateComponent(src) {
  const o = CONFIG.input.duplicateOffset;
  const comp = placeComponent(src.kind, src.inst.x + o, src.inst.y + o, src.inst.angle);
  Object.assign(comp.inst, structuredClone(src.inst), { x: comp.inst.x, y: comp.inst.y });
  return comp;
}

export function removeComponent(comp) {
  if (G.pointer.drag?.ref === comp) G.pointer.drag = null;
  if (G.pointer.hover?.ref === comp) G.pointer.hover = null;
  if (G.selected === comp) G.selected = null;
  comp.removed = true;
  if (comp.body) G.world.removeRigidBody(comp.body);
  comp.body = null;
  G.components = G.components.filter((c) => c !== comp);
}

export function tickComponents(dt) {
  const sim = { objects: G.objects, world: G.world, RAPIER: G.RAPIER, dt, time: G.time, burst };
  for (const comp of G.components) {
    if (comp.body) {
      if (comp.def.geomOf && geomKey(comp.def, comp.inst) !== comp.geomKey) buildCollider(comp);
      const pose = bodyPoseOf(comp.def, comp.inst);
      comp.body.setNextKinematicTranslation({ x: pose.x, y: pose.y });
      comp.body.setNextKinematicRotation(pose.angle);
    }
    if (comp.def.tick) comp.def.tick(comp.inst, sim);
  }
}
