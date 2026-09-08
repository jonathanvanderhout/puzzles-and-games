// Play mode: the ship-part tiles become one live vehicle.
//
// On Play every part tile gives up its kinematic tile body and joins the
// vehicle. How it joins is its type's `part.attach`:
//
//   'rigid'  one dynamic body of its own, welded to each neighbouring
//            rigid/fused part with a fixed joint. A fixed joint is a solver
//            constraint, so a big frame flexes and jiggles a little — which
//            is what makes a bolted-together machine feel bolted together.
//   'fused'  no joint at all: every fused part in a connected patch shares
//            ONE rigid body, each as a collider at its offset inside it.
//            There is nothing to flex, so a fused hull is dead rigid and
//            perfectly quiet. Where the patch touches a rigid part, the two
//            are welded as usual, so the two kinds mix freely.
//   'wheel'  hinges onto the nearest neighbouring rigid/fused body with a
//            revolute joint. Its type's drive() asks for a spin each tick
//            and the motor here applies a torque toward it, capped at the
//            part's strength, with the equal and opposite torque on the
//            mount (so a strong motor on a light frame really does pop a
//            wheelie). Rapier's own joint motors have no torque cap in this
//            version, which is why it is done by hand.
//
// Contacts between joined parts are off, so a wheel never grinds on the
// block it hangs from.
//
// A part type can also implement partTick(inst, ctx): a hook called every
// step with the part's live pose and helpers to push, spin, ray-cast and
// reach the dropped shapes. Everything that keeps a vehicle in the air or
// upright (gyro, hover pad, wing, balloon) is written with it.
//
// While playing, the part tiles' inst poses follow their bodies (so the
// renderer, hit tests and the inspector see the vehicle where it is) and
// they cannot be dragged. On Stop the bodies go, the insts snap back to the
// cells they were built in, and the tiles get their kinematic bodies back.
//
// Level pieces act on "objects": shipObjects() hands them the parts in the
// same shape as a dropped circle (see sim/objref.js for the fused case), so
// the world treats a vehicle like any other thing that moves.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { shapeOf } from '../registry/shapes.js';
import { geomFor } from '../registry/components.js';
import { objectGroups } from './world.js';
import { dropTileBody, rebuildTileBody } from './components.js';
import { held } from '../input/keys.js';
import { cellOfComponent, CELL } from '../grid.js';
import { burst, exhaust } from './particles.js';
import { objPos } from './objref.js';

const SH = CONFIG.ship;

// Union-find over the parts, so we know which of them are actually bolted
// together: the camera follows the biggest connected piece, not a stray
// wheel left in the corner of the grid.
function find(p) { while (p.root !== p) { p.root = p.root.root; p = p.root; } return p; }
function union(a, b) { const ra = find(a), rb = find(b); if (ra !== rb) ra.root = rb; }

// rotate a vector by `a` (joint anchors are given in each body's LOCAL frame)
const rot = (v, a) => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });

export function isPart(comp) { return !!comp.def.part; }

// The parts, as the sim.objects contract: { id, type: { shape, geom, sortKey }, body, local?, prev, dragging }.
export function shipObjects() {
  return G.ship ? G.ship.objects : [];
}

// Where a part IS: its body's pose, plus its offset inside that body when
// it is one collider of a fused patch.
export function partPose(part) {
  const t = part.body.translation(), a = part.body.rotation();
  if (!part.local) return { x: t.x, y: t.y, angle: a };
  const c = Math.cos(a), s = Math.sin(a);
  return { x: t.x + part.local.x * c - part.local.y * s, y: t.y + part.local.x * s + part.local.y * c, angle: a + part.local.angle };
}

// A part's collider, with the material the inspector may have overridden.
function colliderDesc(part) {
  const R = G.RAPIER, def = part.comp.def, inst = part.comp.inst;
  return shapeOf(def.shape).collider(R, geomFor(def, inst))
    .setDensity(inst.density ?? def.part.density ?? 1)          // per-part overrides from the inspector
    .setFriction(inst.friction ?? def.friction)
    .setRestitution(inst.bounce ?? def.restitution)
    .setFrictionCombineRule(R.CoefficientCombineRule.Multiply)   // grip 0 is ice even on a rough floor
    .setCollisionGroups(objectGroups());
}

function attachCollider(ship, part, desc) {
  part.collider = G.world.createCollider(desc, part.body);
  ship.colliders.add(part.collider.handle);
}

export function startPlay() {
  if (G.playing) return;
  const R = G.RAPIER;
  const ship = { parts: [], objects: [], joints: [], colliders: new Set() };
  const byCell = new Map();

  // 1. one record per part tile, no bodies yet
  for (const comp of G.components.filter(isPart)) {
    const inst = comp.inst, def = comp.def;
    comp.buildPose = { x: inst.x, y: inst.y, angle: inst.angle };
    dropTileBody(comp);
    const part = { comp, attach: def.part.attach, body: null, collider: null, local: null, joint: null, mount: null, group: 0 };
    part.root = part;
    part.cell = cellOfComponent(comp);
    byCell.set(`${part.cell.col},${part.cell.row}`, part);
    comp.inPlay = part;
    ship.parts.push(part);
  }

  const at = (col, row) => byCell.get(`${col},${row}`);
  const near = SH.weldNeighbours === 8
    ? [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [0, 1], [-1, 0], [0, -1]];

  // 2. fused patches: one shared body per connected group of fused parts
  const claimed = new Set();
  for (const seed of ship.parts) {
    if (seed.attach !== 'fused' || claimed.has(seed)) continue;
    const patch = [seed];
    claimed.add(seed);
    for (let i = 0; i < patch.length; i++) {                      // flood fill over the grid
      const { col, row } = patch[i].cell;
      for (const [dc, dr] of near) {
        const o = at(col + dc, row + dr);
        if (o && o.attach === 'fused' && !claimed.has(o)) { claimed.add(o); patch.push(o); }
      }
    }
    // the shared body sits at the patch's centre, unrotated; each part is a
    // collider placed (and turned) at its offset inside it
    let cx = 0, cy = 0;
    for (const p of patch) { cx += p.comp.inst.x; cy += p.comp.inst.y; }
    cx /= patch.length; cy /= patch.length;
    const body = G.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(cx, cy).setCcdEnabled(true));
    for (const p of patch) {
      p.body = body;
      p.local = { x: p.comp.inst.x - cx, y: p.comp.inst.y - cy, angle: p.comp.inst.angle };
      attachCollider(ship, p, colliderDesc(p).setTranslation(p.local.x, p.local.y).setRotation(p.local.angle));
      union(p, seed);
    }
  }

  // 3. every other part gets its own body at its own pose
  for (const part of ship.parts) {
    if (part.body) continue;
    const inst = part.comp.inst;
    part.body = G.world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(inst.x, inst.y).setRotation(inst.angle).setCcdEnabled(true),
    );
    attachCollider(ship, part, colliderDesc(part));
  }

  // 4. what the level pieces see: one entry per part, carrying its offset
  //    inside a fused body so objref.js can place and push it correctly
  for (const part of ship.parts) {
    const def = part.comp.def, pose = partPose(part);
    ship.objects.push({
      id: -part.comp.id,
      type: { shape: def.shape, geom: geomFor(def, part.comp.inst), sortKey: null, fill: def.fill },
      body: part.body, local: part.local, prev: { x: pose.x, y: pose.y }, dragging: false, part,
    });
  }

  // 5. welds and hinges
  const structural = (p) => p && (p.attach === 'rigid' || p.attach === 'fused');
  for (const part of ship.parts) {
    const { col, row } = part.cell;
    if (structural(part)) {
      // weld to each structural neighbour once (only toward +col / +row so a
      // pair is joined a single time); parts already sharing a fused body
      // need no joint at all
      for (const [dc, dr] of near) {
        if (dc < 0 || (dc === 0 && dr < 0)) continue;
        const other = at(col + dc, row + dr);
        if (!structural(other) || other.body === part.body) continue;
        const pa = partPose(part), pb = partPose(other);
        const a = part.body.translation(), b = other.body.translation();
        const ra = part.body.rotation(), rb = other.body.rotation();
        const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };     // the seam between the two tiles
        // frames: body1's at 0, body2's at (ra - rb), so the weld keeps each
        // part's own facing (a rocket pointing up stays pointing up)
        const data = R.JointData.fixed(rot({ x: mid.x - a.x, y: mid.y - a.y }, -ra), 0, rot({ x: mid.x - b.x, y: mid.y - b.y }, -rb), ra - rb);
        const joint = G.world.createImpulseJoint(data, part.body, other.body, true);
        joint.setContactsEnabled(false);
        ship.joints.push(joint);
        union(part, other);
      }
    } else if (part.attach === 'wheel') {
      // hinge onto the closest structural neighbour: edges first, then corners
      let mount = null;
      for (const [dc, dr] of [[0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
        const o = at(col + dc, row + dr);
        if (structural(o)) { mount = o; break; }
      }
      if (!mount) continue;   // a lone wheel just rolls
      const a = mount.body.translation(), w = part.body.translation();
      const data = R.JointData.revolute(rot({ x: w.x - a.x, y: w.y - a.y }, -mount.body.rotation()), { x: 0, y: 0 });
      const joint = G.world.createImpulseJoint(data, mount.body, part.body, true);
      joint.setContactsEnabled(false);
      part.joint = joint;
      part.mount = mount;
      ship.joints.push(joint);
      union(part, mount);
    }
  }

  // number the connected pieces, then pick the biggest for the camera
  const groups = new Map();
  for (const part of ship.parts) {
    const root = find(part);
    if (!groups.has(root)) groups.set(root, groups.size + 1);
    part.group = groups.get(root);
  }
  ship.followGroup = largestGroup(ship.parts);

  G.ship = ship;
  G.playing = true;
  G.playTime = 0;
  G.camFollow = CONFIG.camera.follow.enabled;   // the camera rides the vehicle (camera.js)
}

export function stopPlay() {
  if (!G.playing) return;
  const ship = G.ship;
  G.ship = null;
  G.playing = false;
  G.camFollow = false;
  const gone = new Set();
  for (const part of ship.parts) {
    const comp = part.comp;
    comp.inPlay = null;
    if (G.pointer.hover?.ref === comp) G.pointer.hover = null;
    if (!gone.has(part.body)) { gone.add(part.body); G.world.removeRigidBody(part.body); }   // a fused patch shares one
    if (comp.removed) continue;
    Object.assign(comp.inst, comp.buildPose);
    comp.buildPose = null;
    rebuildTileBody(comp);
  }
}

export function togglePlay() {
  if (G.playing) stopPlay(); else startPlay();
}

// Before the step: steer the parts from the keyboard.
//   motor    - pushes its wheel toward the asked-for spin (relative to the
//              mount), at full torque until within MOTOR_BAND rad/s of it,
//              then proportionally. A wheel whose drive() returns nothing
//              freewheels. See motorTorque: nothing here caps how fast a
//              wheel may turn.
//   thrust   - a force on the part itself along its current facing.
//   partTick - the part runs its own physics (see partContext).
const MOTOR_BAND = 2;

// The torque a wheel's motor applies this step, given what its drive() asked
// for and how fast the wheel is already turning relative to its mount.
//
// A motor PUSHES; it never holds back. Once the wheel is already turning
// faster the way it was asked to — a rocket driving the machine, a long
// hill, a hard landing — the motor lets go instead of dragging it back to
// its drive speed. So a wheel has no top speed of its own: `speed` is how
// fast this motor can wind it up, not a limit on the wheel. The exception
// is a drive that asks for a standstill (a wheel set to brake): there,
// holding back IS the ask.
export function motorTorque(want, rel) {
  const err = want.velocity - rel;
  const torque = want.torque * Math.max(-1, Math.min(1, err / MOTOR_BAND));
  if (want.velocity !== 0 && Math.sign(torque) !== Math.sign(want.velocity)) return 0;
  return torque;
}

export function tickShip(dt) {
  if (!G.playing) return;
  G.playTime += dt;
  for (const part of G.ship.parts) {
    const def = part.comp.def;
    if (def.drive) {
      const want = def.drive(part.comp.inst, held, dt);
      if (want && want.torque !== undefined && part.mount) {
        const torque = motorTorque(want, part.body.angvel() - part.mount.body.angvel());
        if (torque !== 0) {
          part.body.applyTorqueImpulse(torque * dt, true);
          part.mount.body.applyTorqueImpulse(-torque * dt, true);
        }
      }
      if (want && want.thrust) {
        const pose = partPose(part), fx = Math.cos(pose.angle), fy = Math.sin(pose.angle);
        part.body.applyImpulseAtPoint({ x: fx * want.thrust * dt, y: fy * want.thrust * dt }, pose, true);
        const back = geomFor(def, part.comp.inst).halfWidth ?? 0.4;
        exhaust(pose.x - fx * back, pose.y - fy * back, pose.angle + Math.PI, CONFIG.components.rocket.exhaustColor);
      }
    }
    if (def.partTick) def.partTick(part.comp.inst, partContext(part, dt));
  }
  for (const o of G.ship.objects) { const p = objPos(o); o.prev.x = p.x; o.prev.y = p.y; }
}

// What a part's own physics gets to see and do. `pose`, `vel` and `push`
// are about the PART; the body they act on may be shared with the rest of a
// fused patch, which is exactly what makes a gyro bolted anywhere on a hull
// steady the whole hull.
function partContext(part, dt) {
  const pose = partPose(part);
  return {
    dt, time: G.time, held, pose,
    build: part.comp.buildPose,               // the pose the tile was built at: "level" for a gyro
    body: part.body,
    world: G.world,
    RAPIER: G.RAPIER,
    objects: G.objects,                       // the dropped shapes (not the ship itself)
    burst: (x, y, color, n) => burst(x, y, color, n),
    // velocity of the part's own point, not the body's centre
    vel() {
      const v = part.body.linvel(), t = part.body.translation(), w = part.body.angvel();
      return { x: v.x - w * (pose.y - t.y), y: v.y + w * (pose.x - t.x) };
    },
    spin: () => part.body.angvel(),
    // a force in newtons, applied at the part for this step
    push(fx, fy) { part.body.applyImpulseAtPoint({ x: fx * dt, y: fy * dt }, pose, true); },
    // a torque in N·m, applied for this step
    turn(t) { part.body.applyTorqueImpulse(t * dt, true); },
    // a one-off impulse in N·s at the part (a jumper's kick), not a force
    impulse(ix, iy) { part.body.applyImpulseAtPoint({ x: ix, y: iy }, pose, true); },
    // distance to the first thing that is NOT the vehicle along a direction,
    // or null within `max` metres. This is how a hover pad finds the ground.
    ray(dx, dy, max) {
      const R = G.RAPIER;
      const len = Math.hypot(dx, dy) || 1;
      const hit = G.world.castRay(
        new R.Ray({ x: pose.x, y: pose.y }, { x: dx / len, y: dy / len }), max, true,
        undefined, undefined, undefined, undefined,
        (collider) => !G.ship.colliders.has(collider.handle),
      );
      return hit ? hit.timeOfImpact : null;
    },
  };
}

// After the step: the tiles follow their bodies.
export function settleShip() {
  if (!G.playing) return;
  for (const part of G.ship.parts) {
    if (part.comp.removed) continue;
    const pose = partPose(part);
    part.comp.inst.x = pose.x; part.comp.inst.y = pose.y; part.comp.inst.angle = pose.angle;
  }
}

// The group number with the most parts (mass breaks a tie: two equal piles
// of tiles, the heavier one is the vehicle). 0 when there are no parts.
function largestGroup(parts) {
  const size = new Map(), mass = new Map();
  for (const p of parts) {
    size.set(p.group, (size.get(p.group) ?? 0) + 1);
    mass.set(p.group, (mass.get(p.group) ?? 0) + (p.collider?.mass() ?? 0));
  }
  let best = 0;
  for (const g of size.keys()) {
    if (best === 0 || size.get(g) > size.get(best) ||
        (size.get(g) === size.get(best) && mass.get(g) > mass.get(best))) best = g;
  }
  return best;
}

// Where the camera should look: the mass-weighted centre and velocity of
// the followed piece, or null when nothing is being followed. Parts deleted
// mid-run can empty the piece; if that happens the next biggest takes over.
export function followTarget() {
  const ship = G.ship;
  if (!ship) return null;
  let parts = ship.parts.filter((p) => p.group === ship.followGroup);
  if (!parts.length) {
    ship.followGroup = largestGroup(ship.parts);
    parts = ship.parts.filter((p) => p.group === ship.followGroup);
    if (!parts.length) return null;
  }
  let m = 0, x = 0, y = 0, vx = 0, vy = 0;
  for (const p of parts) {
    const w = (p.collider?.mass() || 1e-3), pose = partPose(p), v = p.body.linvel();
    m += w; x += pose.x * w; y += pose.y * w; vx += v.x * w; vy += v.y * w;
  }
  return { x: x / m, y: y / m, vx: vx / m, vy: vy / m };
}

// A part removed mid-play (Delete): its collider goes with it, and the body
// too once nothing else is using it.
export function releasePart(comp) {
  const part = comp.inPlay;
  if (!part || !G.ship) return;
  comp.inPlay = null;
  G.ship.parts = G.ship.parts.filter((p) => p !== part);
  G.ship.objects = G.ship.objects.filter((o) => o.part !== part);
  if (part.collider) G.ship.colliders.delete(part.collider.handle);
  if (G.ship.parts.some((p) => p.body === part.body)) {
    if (part.collider) G.world.removeCollider(part.collider, true);   // one collider out of a fused patch
  } else {
    G.world.removeRigidBody(part.body);
  }
}

// Is any part of the ship inside this cell? (goal tiles ask)
export function partInCell(x, y) {
  if (!G.playing) return false;
  for (const part of G.ship.parts) {
    const pose = partPose(part);
    if (Math.abs(pose.x - x) <= CELL / 2 && Math.abs(pose.y - y) <= CELL / 2) return true;
  }
  return false;
}
