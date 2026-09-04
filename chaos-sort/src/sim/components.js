// Places, moves and drives component instances. Generic over the registry:
// any type with a shape gets a kinematic body that is re-synced from its
// instance pose every tick (so dragging/rotating it live just works and the
// running simulation collides with it correctly); any type with a tick()
// gets called before each step.
import { G } from '../state.js';
import { COMPONENT_TYPES, createInstance } from '../registry/components.js';
import { shapeOf } from '../registry/shapes.js';

export function placeComponent(kind, x, y, angle = 0) {
  const def = COMPONENT_TYPES[kind];
  const inst = createInstance(kind, x, y, angle);
  const comp = { id: G.nextCompId++, kind, def, inst, body: null, collider: null, dragging: false };

  if (def.shape) {
    const R = G.RAPIER;
    comp.body = G.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y).setRotation(angle),
    );
    comp.collider = G.world.createCollider(
      shapeOf(def.shape).collider(R, def.geom).setFriction(def.friction).setRestitution(def.restitution),
      comp.body,
    );
  }
  G.components.push(comp);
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
  const sim = { objects: G.objects, world: G.world, RAPIER: G.RAPIER, dt };
  for (const comp of G.components) {
    if (comp.body) {
      comp.body.setNextKinematicTranslation({ x: comp.inst.x, y: comp.inst.y });
      comp.body.setNextKinematicRotation(comp.inst.angle);
    }
    if (comp.def.tick) comp.def.tick(comp.inst, sim);
  }
}
