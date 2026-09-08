// Places, moves and drives component instances. The `sim` context handed
// to def.tick is { objects, world, RAPIER, dt, time, burst, spawn, destroy, playing, partInCell }.
// `objects` is every dynamic thing: dropped shapes plus, in play, the ship's parts. Generic over the registry:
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
import { snapToGrid, quantizeFor, centerOf, cellOf, cellOfComponent, planCopyCells } from '../grid.js';

// the centre of whatever cell holds the point, bench zone or not
function centerOfPoint(x, y) { const k = cellOf(x, y); return centerOf(k.col, k.row); }
import { spawnObject, destroyObject } from './objects.js';
import { shipObjects, releasePart, partInCell } from './ship.js';
import { planMerges } from './merge.js';

// The collider is rebuilt whenever this changes: a type whose geometry
// (a plank's length) or material (an ice slab's grip) is per-instance is
// re-made when the player edits it, and left alone otherwise.
function geomKey(def, inst) {
  if (!def.geomOf && !def.materialOf) return '';
  return JSON.stringify([def.geomOf ? def.geomOf(inst) : 0, def.materialOf ? def.materialOf(inst) : 0]);
}

function buildCollider(comp, geom = geomFor(comp.def, comp.inst)) {
  const R = G.RAPIER, def = comp.def;
  if (comp.collider) G.world.removeCollider(comp.collider, true);
  const L = CONFIG.physics.layers;
  const mat = def.materialOf ? def.materialOf(comp.inst) : null;
  comp.collider = G.world.createCollider(
    shapeOf(def.shape).collider(R, geom)
      .setFriction(mat?.friction ?? def.friction).setRestitution(mat?.restitution ?? def.restitution)
      .setCollisionGroups((L.component << 16) | L.object),   // I am a component; I only touch objects
    comp.body,
  );
  comp.geomKey = geomKey(def, comp.inst);
}

// Join straight runs of matching tiles into one collider each (see
// sim/merge.js for why). The plan is recomputed every tick — it is cell
// arithmetic, no Rapier — but colliders are only touched for the runs that
// actually changed, so dragging a tile across a floor of a hundred blocks
// rebuilds two runs, not a hundred.
function syncMerges() {
  for (const group of planMerges()) {
    if (group.comps.every((c) => c.mergeId === group.id)) continue;
    for (const c of group.comps) {
      if (c.collider) { G.world.removeCollider(c.collider, true); c.collider = null; }
      c.mergeId = group.id;
    }
    buildCollider(group.comps[0], group.geom);      // the run's one collider, on its first tile
  }
}

// The hinge for a motor-driven type: a fixed anchor at the pivot, the arm as
// a dynamic body joined to it, and a velocity motor on the joint. Gravity is
// off for the arm by default (it is a machine, the motor holds it) and CCD
// on (the tip moves fast). A type whose motor sets `gravity` keeps its
// weight and, with strength 0, swings freely: that is the pendulum.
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

// A new tile at the cell containing (x, y): the pose is snapped to the cell
// centre and one of the eight directions. Occupancy is the caller's job
// (input/pointer.js and duplicateComponents below pick free cells).
// `locked` marks a tile as the level's own (src/level.js): drawn and
// simulated like any other, but the player cannot select, move or remove it.
export function placeComponent(kind, x, y, angle = 0, locked = false) {
  const def = COMPONENT_TYPES[kind];
  const p = locked ? centerOfPoint(x, y) : snapToGrid(x, y);
  const inst = createInstance(kind, p.x, p.y, quantizeFor(def, angle));
  const comp = { id: G.nextCompId++, kind, def, inst, body: null, collider: null, anchor: null, joint: null, dragging: false, geomKey: '',
    locked,
    inPlay: null,     // set by sim/ship.js while this tile is part of the live vehicle
    mergeId: null };  // set by syncMerges when this tile is part of a joined run
  rebuildTileBody(comp);
  G.components.push(comp);
  return comp;
}

// The tile's own body: kinematic (or hinged) at its instance pose. Ship
// parts have one too while building, so dropped shapes can rest on them.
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

// Take the tile's body away (sim/ship.js does this when a part goes live).
export function dropTileBody(comp) {
  if (comp.body) G.world.removeRigidBody(comp.body);
  if (comp.anchor) G.world.removeRigidBody(comp.anchor);
  comp.body = comp.collider = comp.anchor = comp.joint = null;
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
  if (comp.inPlay) releasePart(comp);
  dropTileBody(comp);
  G.components = G.components.filter((c) => c !== comp);
}

export function tickComponents(dt) {
  syncMerges();
  const objects = G.playing ? [...G.objects, ...shipObjects()] : G.objects;
  const sim = { objects, world: G.world, RAPIER: G.RAPIER, dt, time: G.time, burst, spawn: spawnObject, playing: G.playing, partInCell,
    // dropped shapes can be destroyed; a ship part is the player's, never ours
    destroy: (obj) => { if (!obj.part) destroyObject(obj, 'clear'); },
    reachGoal: () => { G.goalReached = true; } };
  for (const comp of G.components) {
    if (comp.inPlay) continue;                 // the vehicle owns this tile's body for now
    if (comp.body) {
      // a merged tile's collider belongs to its run; syncMerges rebuilds it
      if (!comp.mergeId && (comp.def.geomOf || comp.def.materialOf) && geomKey(comp.def, comp.inst) !== comp.geomKey) buildCollider(comp);
      const pose = bodyPoseOf(comp.def, comp.inst);
      if (comp.joint) syncHinge(comp, pose);
      else {
        comp.body.setNextKinematicTranslation({ x: pose.x, y: pose.y });
        comp.body.setNextKinematicRotation(pose.angle);
      }
    }
    if (comp.def.tick) comp.def.tick(comp.inst, sim);
    // a type that can stop being solid (a shattered pane) keeps its body and
    // just switches the collider off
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
