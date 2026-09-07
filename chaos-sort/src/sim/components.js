// Places, moves and drives component instances. The `sim` context handed
// to def.tick is { objects, world, RAPIER, dt, time, burst, fire }. Generic over the registry:
// any type with a shape gets a kinematic body that is re-synced from its
// instance pose every tick (so dragging/rotating it live just works and the
// running simulation collides with it correctly); any type with a tick()
// gets called before each step.
//
// A type with `motor` gets a DYNAMIC body instead, hinged at its pivot by
// a revolute joint and turned by a velocity motor of finite strength. A
// kinematic body has infinite mass: anything it pinches against a wall,
// the floor or another object gets thrown out at whatever speed closes the
// overlap. A motor-driven arm just stalls. The instance is still the
// source of truth for the pivot (drag it: both bodies follow) and for any
// angle written from outside (inspector, rotate keys: the body is
// teleported to match); the body is the source of truth for the angle the
// physics produced, which settleComponents() writes back after each step.
import { G } from '../state.js';
import { COMPONENT_TYPES, createInstance, geomFor, bodyPoseOf } from '../registry/components.js';
import { shapeOf } from '../registry/shapes.js';
import { CONFIG } from '../gameConfig.js';
import { burst } from './particles.js';
import { dropFromSelection } from '../selection.js';
import { snapToGrid, quantizeAngle, centerOf, cellOfComponent, planCopyCells } from '../grid.js';
import { claimBody, releaseBody } from './world.js';
import { fireBullet } from './bullets.js';

function geomKey(def, inst) {
  return def.geomOf ? JSON.stringify(def.geomOf(inst)) : '';
}

function buildCollider(comp) {
  const R = G.RAPIER, def = comp.def;
  if (comp.collider) G.world.removeCollider(comp.collider, true);
  const L = CONFIG.physics.layers;
  comp.collider = G.world.createCollider(
    shapeOf(def.shape).collider(R, geomFor(def, comp.inst)).setFriction(def.friction).setRestitution(def.restitution)
      .setCollisionGroups((L.component << 16) | L.object),   // I am a component; I only touch objects
    comp.body,
  );
  comp.geomKey = geomKey(def, comp.inst);
}

// The hinge for a motor-driven type: a fixed anchor at the pivot, the arm as
// a dynamic body joined to it, and a velocity motor on the joint. Gravity is
// off for the arm (it is a machine, the motor holds it) and CCD on (the tip
// moves fast).
function buildHinge(comp, pose) {
  const R = G.RAPIER;
  comp.anchor = G.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(pose.x, pose.y));
  comp.body = G.world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(pose.x, pose.y).setRotation(pose.angle).setGravityScale(0).setCcdEnabled(true),
  );
  comp.joint = G.world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }), comp.anchor, comp.body, true);
  comp.joint.configureMotorModel(R.MotorModel.ForceBased);
}

const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a <= -Math.PI) a += Math.PI * 2; return a; };

// A new tile at the cell containing (x, y): the pose is snapped to the cell
// centre and one of the eight directions. Occupancy is the caller's job
// (input/pointer.js and duplicateComponents below pick free cells).
export function placeComponent(kind, x, y, angle = 0) {
  const def = COMPONENT_TYPES[kind];
  const p = snapToGrid(x, y);
  const inst = createInstance(kind, p.x, p.y, quantizeAngle(angle));
  const maxHp = def.health ?? CONFIG.defense.componentHealth;
  const comp = { id: G.nextCompId++, kind, def, inst, body: null, collider: null, anchor: null, joint: null, dragging: false, geomKey: '',
    hp: maxHp, maxHp, hit: 0 };   // hit: a brief flash after taking damage, visual only

  if (def.shape) {
    const R = G.RAPIER, pose = bodyPoseOf(def, inst);
    if (def.motor) buildHinge(comp, pose);
    else comp.body = G.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(pose.x, pose.y).setRotation(pose.angle),
    );
    buildCollider(comp);
    claimBody(comp.body, { kind: 'component', ref: comp });
  }
  G.components.push(comp);
  return comp;
}

// Where copies of these tiles would land (see grid.planCopyCells), or null
// when the grid has no room for them. Ask before paying.
export function planDuplicate(srcs) {
  return planCopyCells(srcs.map(cellOfComponent));
}

// Copies of several tiles at once with the same settings, keeping their
// layout where the grid allows: every copy is offset by the same amount, so
// the group lands intact beside the original. `cells` comes from
// planDuplicate; the caller has already paid.
export function duplicateComponents(srcs, cells = planDuplicate(srcs)) {
  if (!cells) return [];
  return srcs.map((src, i) => {
    const p = centerOf(cells[i].col, cells[i].row);
    const comp = placeComponent(src.kind, p.x, p.y, src.inst.angle);
    Object.assign(comp.inst, structuredClone(src.inst), { x: comp.inst.x, y: comp.inst.y });
    return comp;
  });
}

export function removeComponent(comp) {
  if (G.pointer.drag?.ref === comp) G.pointer.drag = null;
  if (G.pointer.hover?.ref === comp) G.pointer.hover = null;
  comp.removed = true;
  dropFromSelection(comp);
  if (comp.body) { releaseBody(comp.body); G.world.removeRigidBody(comp.body); }   // takes its collider and joint with it
  if (comp.anchor) G.world.removeRigidBody(comp.anchor);
  comp.body = comp.anchor = comp.joint = null;
  G.components = G.components.filter((c) => c !== comp);
}

// A rock landed on it. Below zero it breaks for good: gone from the world,
// not back to the palette.
export function damageComponent(comp, amount) {
  if (comp.removed) return;
  comp.hp -= amount;
  comp.hit = 1;
  if (comp.hp > 0) return;
  burst(comp.inst.x, comp.inst.y, comp.def.fill, CONFIG.effects.incinerateParticles);
  G.componentsLost++;
  removeComponent(comp);
}

export function tickComponents(dt) {
  const sim = { objects: G.objects, world: G.world, RAPIER: G.RAPIER, dt, time: G.time, burst, fire: fireBullet };
  for (const comp of G.components) {
    comp.hit = Math.max(0, comp.hit - dt * 3);
    if (comp.body) {
      if (comp.def.geomOf && geomKey(comp.def, comp.inst) !== comp.geomKey) buildCollider(comp);
      const pose = bodyPoseOf(comp.def, comp.inst);
      if (comp.joint) syncHinge(comp, pose);
      else {
        comp.body.setNextKinematicTranslation({ x: pose.x, y: pose.y });
        comp.body.setNextKinematicRotation(pose.angle);
      }
    }
    if (comp.def.tick) comp.def.tick(comp.inst, sim);
    if (comp.joint) {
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
