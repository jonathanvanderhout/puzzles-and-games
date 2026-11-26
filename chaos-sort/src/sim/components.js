// Places, moves and drives piece instances. The `sim` context handed to
// def.tick is { objects, world, RAPIER, dt, time, burst, destroy, hurt, pay }.
// Generic over the registry: any type with a shape gets a kinematic body
// that is re-synced from its instance pose every tick (so dragging or
// turning it live just works and the running simulation collides with it
// correctly); any type with a tick() gets called before each step.
//
// A type with `motor` gets a DYNAMIC body instead, hinged at its pivot by a
// revolute joint and turned by a velocity motor of finite strength. A
// kinematic body has infinite mass: anything it pinches against a wall or
// another ball gets thrown out at whatever speed closes the overlap. A
// motor-driven arm just stalls. The instance is still the source of truth
// for the pivot (drag it: both bodies follow) and for any angle written from
// outside (inspector, rotate keys); the body is the source of truth for the
// angle the physics produced, which settleComponents() writes back after
// each step.
import { G } from '../state.js';
import { COMPONENT_TYPES, createInstance, geomFor, bodyPoseOf } from '../registry/components.js';
import { shapeOf } from '../registry/shapes.js';
import { burst } from './particles.js';
import { dropFromSelection } from '../selection.js';
import { snapToGrid, quantizeFor } from '../grid.js';
import { destroyObject } from './objects.js';
import { componentGroups } from './world.js';
import { hurt, pay, spend, refundFor } from './economy.js';

// The collider is rebuilt whenever this changes: a type whose geometry or
// material is per-instance is re-made when the player edits it.
function geomKey(def, inst) {
  if (!def.geomOf && !def.materialOf) return '';
  return JSON.stringify([def.geomOf ? def.geomOf(inst) : 0, def.materialOf ? def.materialOf(inst) : 0]);
}

function buildCollider(comp) {
  const R = G.RAPIER, def = comp.def;
  if (comp.collider) G.world.removeCollider(comp.collider, true);
  const mat = def.materialOf ? def.materialOf(comp.inst) : null;
  comp.collider = G.world.createCollider(
    shapeOf(def.shape).collider(R, geomFor(def, comp.inst))
      .setFriction(mat?.friction ?? def.friction).setRestitution(mat?.restitution ?? def.restitution)
      .setCollisionGroups(componentGroups()),
    comp.body,
  );
  comp.geomKey = geomKey(def, comp.inst);
}

// The hinge for a motor-driven type: a fixed anchor at the pivot, the arm as
// a dynamic body joined to it, and a velocity motor on the joint.
function buildHinge(comp, pose) {
  const R = G.RAPIER, m = comp.def.motor;
  comp.anchor = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(pose.x, pose.y));
  comp.body = G.world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(pose.x, pose.y).setRotation(pose.angle)
      .setGravityScale(m.gravity ? 1 : 0).setAngularDamping(m.damping ?? 0).setCcdEnabled(true),
  );
  comp.joint = G.world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }), comp.anchor, comp.body, true);
  comp.joint.configureMotorModel(R.MotorModel.ForceBased);
}

const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a <= -Math.PI) a += Math.PI * 2; return a; };

// A new piece on the peg nearest (x, y). Occupancy is the caller's job
// (input/pointer.js picks a free peg). Does not charge: buyComponent does.
export function placeComponent(kind, x, y, angle) {
  const def = COMPONENT_TYPES[kind];
  const p = snapToGrid(x, y);
  const inst = createInstance(kind, p.x, p.y, angle == null ? undefined : quantizeFor(def, angle));
  inst.spent = def.cost;
  const comp = { id: G.nextCompId++, kind, def, inst, body: null, collider: null, anchor: null, joint: null, dragging: false, geomKey: '' };
  rebuildTileBody(comp);
  G.components.push(comp);
  return comp;
}

// Buy and place: null (nothing placed) when the purse is short.
export function buyComponent(kind, x, y, angle) {
  if (!spend(COMPONENT_TYPES[kind].cost)) return null;
  return placeComponent(kind, x, y, angle);
}

// Sell: the piece goes and part of what it cost comes back.
export function sellComponent(comp) {
  const back = refundFor(comp);
  pay(back, comp.inst.x, comp.inst.y - 0.4);
  removeComponent(comp);
  return back;
}

export function rebuildTileBody(comp) {
  const def = comp.def, inst = comp.inst;
  if (!def.shape) return;
  const R = G.RAPIER, pose = bodyPoseOf(def, inst);
  if (def.motor) buildHinge(comp, pose);
  else comp.body = G.world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(pose.x, pose.y).setRotation(pose.angle),
  );
  buildCollider(comp);
}

export function dropTileBody(comp) {
  if (comp.body) G.world.removeRigidBody(comp.body);
  if (comp.anchor) G.world.removeRigidBody(comp.anchor);
  comp.body = comp.collider = comp.anchor = comp.joint = null;
}

export function removeComponent(comp) {
  if (G.pointer.drag?.ref === comp) G.pointer.drag = null;
  if (G.pointer.hover?.ref === comp) G.pointer.hover = null;
  comp.removed = true;
  dropFromSelection(comp);
  dropTileBody(comp);
  G.components = G.components.filter((c) => c !== comp);
}

export function clearComponents() {
  for (const c of [...G.components]) removeComponent(c);
}

export function tickComponents(dt) {
  // `objects` is read fresh by every piece: a ball one piece destroys this
  // tick (a zapper's kill) must not reach the next piece's loop, because
  // touching a removed Rapier body panics the wasm
  const sim = { get objects() { return G.objects.filter((o) => !o.dead); }, world: G.world, RAPIER: G.RAPIER, dt, time: G.time, burst,
    destroy: (obj) => destroyObject(obj, 'clear'), hurt, pay };
  for (const comp of G.components) {
    if (comp.body) {
      if ((comp.def.geomOf || comp.def.materialOf) && geomKey(comp.def, comp.inst) !== comp.geomKey) buildCollider(comp);
      const pose = bodyPoseOf(comp.def, comp.inst);
      if (comp.joint) syncHinge(comp, pose);
      else {
        comp.body.setNextKinematicTranslation({ x: pose.x, y: pose.y });
        comp.body.setNextKinematicRotation(pose.angle);
      }
    }
    if (comp.def.tick) comp.def.tick(comp.inst, sim);
    if (comp.def.solid && comp.collider) comp.collider.setEnabled(!!comp.def.solid(comp.inst));
    if (comp.joint && comp.def.motor.strength > 0) {
      const v = comp.def.motor.drive(comp.inst, dt);
      comp.joint.configureMotorVelocity(v, comp.def.motor.strength);
      if (v !== 0 && comp.body.isSleeping()) comp.body.wakeUp();
    }
  }
}

// Only what changed from OUTSIDE the physics is pushed into a hinged body:
// a moved pivot (dragging) or an angle somebody wrote (inspector, rotate
// keys). Otherwise the body keeps the angle and spin it earned.
function syncHinge(comp, pose) {
  const a = comp.anchor.translation();
  if (a.x !== pose.x || a.y !== pose.y) {
    comp.anchor.setTranslation({ x: pose.x, y: pose.y }, true);
    comp.body.setTranslation({ x: pose.x, y: pose.y }, true);
    comp.body.setLinvel({ x: 0, y: 0 }, true);
  }
  if (Math.abs(wrapAngle(pose.angle - comp.body.rotation())) > 1e-4) {
    comp.body.setRotation(pose.angle, true);
    comp.body.setAngvel(0, true);
  }
}

// After the step: the angle the physics actually produced goes back onto
// the instance, so drawing, handles and the next tick see where the arm is.
export function settleComponents() {
  for (const comp of G.components) {
    if (comp.joint) comp.def.motor.settle(comp.inst, comp.body.rotation());
  }
}
