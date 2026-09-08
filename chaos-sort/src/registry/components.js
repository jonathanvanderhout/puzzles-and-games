// Component registry. A component is any tile the player places: a ship
// part (body, wheel) or a level piece (block, ramp, puffer, goal...). Every type
// is one record implementing the same contract; the palette, the input
// layer, the physics sync and the renderer all iterate this table and never
// special-case a type.
//
// Every component is a TILE: inst.x/y is always the centre of one grid cell
// (src/grid.js) and inst.angle, for rotatable types, is one of eight
// directions (45° steps). A type's geometry should fit, or at least be
// centred on, one cell; things that reach further (a spinner's bar, a
// puffer's cone, a gate's arm) sweep the neighbouring cells.
//
// Contract:
//   id, label, description
//   shape, geom          - (physical components only) geometry for the
//                          collider + default hit test + default outline.
//                          Omit `shape` for a pure field effect with no
//                          body (the puffer).
//   geomOf(inst)         - optional: geometry that depends on the instance
//                          (a slab's thickness). The sim rebuilds the collider
//                          whenever it changes. Always read geometry through
//                          geomFor(def, inst), never def.geom directly.
//   bodyPose(inst)       - optional: { x, y, angle } of the physical body when
//                          it is not the instance pose (a flap: mount angle +
//                          swing; a kicker: the paddle out in front of the base).
//   iconAngle            - optional angle the palette icon is drawn at.
//   handles              - optional grab points shown when the component is
//                          selected: [{ get(inst) -> {x, y}, set(inst, x, y) }]
//                          in WORLD space. Dragging one calls set() with the
//                          centre of the cell under the cursor (the portal exit).
//   motor                - optional: the body is dynamic, hinged at the pose's
//                          x/y and turned by a velocity motor of finite
//                          strength instead of a kinematic body (which has
//                          infinite mass and launches whatever it pinches).
//                            { strength,              // torque per rad/s of error; 0 = no motor,
//                                                     // the arm just swings (the pendulum)
//                              gravity,               // optional: the arm has weight (default: not)
//                              damping,               // optional angular damping
//                              drive(inst, dt) -> rad/s the motor should aim for now,
//                              settle(inst, angle) }  // the body's world angle after
//                                                     // the step: write it back onto inst
//   friction, restitution- (physical only) collider material
//   materialOf(inst)     - optional: per-instance { friction, restitution }
//                          (an ice slab's grip, a trampoline's bounce). Like
//                          geomOf, the collider is rebuilt when it changes.
//   solid(inst)          - optional: false switches the collider off without
//                          losing the body (a shattered pane of glass)
//   rotatable            - can the player turn it? (default true) Turning
//                          steps inst.angle through the eight directions.
//   turns                - how many of those directions this type has: 8 by
//                          default, 4 for a shape that fills its cell
//                          squarely (block, slab, ramp) and would hang out
//                          of the cell on a diagonal.
//   fill, stroke         - flat colours for the default renderer
//   defaults             - per-instance tunables copied onto each instance
//                          (inst.x, inst.y, inst.angle are always present)
//   howItWorks           - a sentence or two for the inspector panel
//   settings             - declarative controls for the inspector, one per
//                          editable instance field:
//                            { key, label, type: 'number', min, max, step, scale?, unit? }
//                            { key, label, type: 'select', options: [{ value, label }], preview? }
//                          `preview: true` on a select draws each option as
//                          the tile itself (a ramp's slope), instead of a
//                          dropdown of words. Same for the free Facing
//                          control on a type with four directions.
//                          `scale` maps inst value -> UI value (e.g. rad->deg).
//                          Rotatable types get a Facing control for free.
//   part                 - makes it a SHIP PART: { attach: 'rigid'|'fused'|'wheel', density }.
//                          On Play the tile joins the live vehicle (sim/ship.js):
//                          'rigid' gets its own body, welded to its structural
//                          neighbours with fixed joints (which flex a little);
//                          'fused' shares ONE body with the fused patch it is
//                          part of, so that patch cannot flex at all; 'wheel'
//                          hinges onto a structural neighbour with a motor.
//                          inst.density / inst.friction / inst.bounce, when
//                          present, override the type's for that one part.
//   controls             - (parts) keyboard bindings the player can change:
//                          [{ id, label, key }] with `key` a KeyboardEvent.code.
//                          Each instance gets inst.keys = { id: code }.
//   drive(inst, held, dt)- (parts) called every tick in play; `held(code)` says
//                          whether a key is down. Return { velocity, torque }
//                          (rad/s wanted, N·m available) for a wheel's motor,
//                          { thrust } (N along the part's facing) for a rocket,
//                          or nothing.
//   partTick(inst, ctx)  - (parts) the part's own physics, every step in play.
//                          `ctx` (sim/ship.js: partContext) = { dt, time, held,
//                          pose, build, body, objects, push, turn, impulse, vel,
//                          spin, ray, burst }: where the part is now, where it
//                          was built, and how to push on it. The gyro, hover
//                          pad, wing, balloon, magnet and jumper are all this.
//   tick(inst, sim)      - optional, called before every physics step.
//                          `sim` = { objects, world, RAPIER, dt, time, burst, spawn, destroy, playing, partInCell }.
//                          `objects` is everything dynamic (dropped shapes and,
//                          in play, the ship's parts). spawn(type, x, y, vx, vy)
//                          drops a shape, destroy(obj) removes one (never a ship
//                          part). Read an object's pose and push it through
//                          sim/objref.js — a fused ship part is one of several
//                          inside a shared body, so obj.body's pose is not its own.
//                          This is the whole "affect the simulation" hook.
//                          Per-object transient state (cooldowns) belongs in
//                          a module WeakMap, not on inst: inst is cloned on
//                          duplicate and shown in the inspector.
//   hitTest(inst, wx, wy)- optional override; default uses shape/geom
//   draw(ctx, inst, S)   - optional override; drawn in the instance's
//                          local frame (already translated + rotated)
//   drawUnder(ctx, inst, S) - optional, drawn beneath everything (fields)
//   icon(ctx, S)         - optional palette icon; default calls draw()
//
// Tunables come from CONFIG.components[id] so rebalancing rarely means
// opening this file. Two more files register into this same table:
// registry/parts.js (the rest of the ship parts) and registry/hazards.js
// (the rest of the level pieces).

import { CONFIG } from '../gameConfig.js';
import { hitTestPosed, shapeOf } from './shapes.js';
import { CELL } from '../grid.js';
import { OBJECT_TYPES } from './objects.js';
import { objPos, objVel, objPush } from '../sim/objref.js';

const TAU = Math.PI * 2;
const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU; return a; };
export const COMPONENT_TYPES = {};

function hexAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function mixHex(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16), b = parseInt(hexB.slice(1), 16);
  const ch = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

export function registerComponentType(def) {
  if (!def.id) throw new Error('component type needs an id');
  const full = {
    rotatable: true,
    defaults: {},
    fill: def.part ? CONFIG.render.ship : CONFIG.render.tool,
    stroke: null,
    friction: 0.4,
    restitution: 0.2,
    ...def,
  };
  if (full.controls) {   // default bindings live on the instance so each part can be rebound
    full.defaults = { ...full.defaults, keys: Object.fromEntries(full.controls.map((c) => [c.id, c.key])) };
  }
  if (!full.hitTest) {
    if (!full.shape) throw new Error(`component "${full.id}" has no shape and no hitTest`);
    full.hitTest = (inst, wx, wy) => hitTestPosed(full.shape, geomFor(full, inst), bodyPoseOf(full, inst), wx, wy, 0.12);
  }
  COMPONENT_TYPES[full.id] = full;
  return full;
}

// Geometry for one instance: static def.geom or per-instance def.geomOf.
export function geomFor(def, inst) {
  return def.geomOf ? def.geomOf(inst) : def.geom;
}

// World pose of the physical body (differs from inst for a flap or a paddle).
export function bodyPoseOf(def, inst) {
  return def.bodyPose ? def.bodyPose(inst) : inst;
}

export function listComponentTypes() {
  return Object.values(COMPONENT_TYPES);
}

// Fresh instance at a pose. Instances are plain data: the sim layer wraps
// them with bodies/colliders; the registry never holds Rapier handles.
export function createInstance(kind, x, y, angle = 0) {
  const def = COMPONENT_TYPES[kind];
  if (!def) throw new Error(`unknown component "${kind}"`);
  return { x, y, angle, ...structuredClone(def.defaults) };
}

// ---------------------------------------------------------------------------
// Built-in components
// ---------------------------------------------------------------------------

const PUF = CONFIG.components.puffer;
const colorOptions = [{ value: 'all', label: 'Everything' },
  ...CONFIG.colors.map((c) => ({ value: c.key, label: `${c.label} shapes only` }))];
const colorHex = Object.fromEntries(CONFIG.colors.map((c) => [c.key, c.hex]));

registerComponentType({
  id: 'puffer',
  label: 'Puffer',
  description: 'Blows nearby objects in the direction it faces.',
  howItWorks: 'Pushes anything inside its cone away from the nozzle, hardest up close and fading to '
    + 'nothing at the edge of its range. Set it to one colour to push only shapes of that colour; the ship counts as everything.',
  // no shape: it occupies no physical space, it is a field
  defaults: { range: PUF.range, coneHalfAngle: PUF.coneHalfAngle, strength: PUF.strength, affects: 'all' },
  settings: [
    { key: 'affects', label: 'Affects', type: 'select', options: colorOptions },
    { key: 'strength', label: 'Strength', type: 'number', min: 0, max: 120, step: 1 },
    { key: 'range', label: 'Range', type: 'number', min: 0.5, max: 10, step: 0.1, unit: 'm' },
    { key: 'coneHalfAngle', label: 'Cone width', type: 'number', min: 5, max: 90, step: 1, scale: 180 / Math.PI, unit: '°' },
  ],
  hitTest: (inst, wx, wy) => Math.hypot(wx - inst.x, wy - inst.y) <= PUF.hitRadius,

  tick(inst, sim) {
    const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle);
    const cosLimit = Math.cos(inst.coneHalfAngle);
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      if (inst.affects !== 'all' && obj.type.sortKey !== inst.affects) continue;
      const t = objPos(obj);
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3 || dist > inst.range) continue;
      if ((dx * fx + dy * fy) / dist < cosLimit) continue;
      const falloff = 1 - dist / inst.range;
      const mag = inst.strength * falloff * falloff * sim.dt;
      objPush(obj, fx * mag, fy * mag);
    }
  },

  drawUnder(ctx, inst, S) {
    const r = inst.range * S;
    ctx.fillStyle = inst.affects === 'all' ? CONFIG.render.toolField : hexAlpha(colorHex[inst.affects] || '#ffffff', 0.09);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, -inst.coneHalfAngle, inst.coneHalfAngle);
    ctx.closePath();
    ctx.fill();
  },

  draw(ctx, inst, S) {
    // body: a disc; nozzle: a short flaring stub in the dim tool tone
    ctx.fillStyle = CONFIG.render.toolDim;
    ctx.beginPath();
    ctx.moveTo(0.12 * S, -0.13 * S);
    ctx.lineTo(0.48 * S, -0.2 * S);
    ctx.lineTo(0.48 * S, 0.2 * S);
    ctx.lineTo(0.12 * S, 0.13 * S);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.28 * S, 0, TAU); ctx.fill();
    if (inst.affects !== 'all') {   // colour dot: which colour this one sorts
      ctx.fillStyle = colorHex[inst.affects] || '#fff';
      ctx.beginPath(); ctx.arc(0, 0, 0.13 * S, 0, TAU); ctx.fill();
    }
  },
});

// ---- bars: anything with an inst.length, drawn as a box about its centre --
const barGeom = (halfHeight) => (inst) => ({ halfWidth: inst.length / 2, halfHeight });
const lengthSetting = (min, max) => ({ key: 'length', label: 'Length', type: 'number', min, max, step: 0.1, unit: 'm' });

// ---- the tileset: block, slab, ramp ---------------------------------------
// The three pieces a level is actually built out of. Each one fills its cell
// or an exact fraction of it, and each turns in QUARTER steps (`turns: 4`),
// because a square-cornered shape stood on a diagonal reaches into the cells
// around it and nothing lines up any more. Between them they make floors,
// walls, ledges, steps, 45° slopes and shallow 1:2 slopes that chain.
const HALF = CELL / 2;
const BK = CONFIG.components.block;
registerComponentType({
  id: 'block',
  label: 'Block',
  description: 'A solid cell. The wall, the floor, the pillar.',
  howItWorks: 'Fills its tile completely and does nothing else. Blocks in a row are a floor, in a column a wall; '
    + 'the rest of the tileset is cut to line up with them.',
  shape: 'box',
  geom: { halfWidth: HALF, halfHeight: HALF },
  rotatable: false,
  merge: true,                    // a line of blocks is one surface, not a row of edges
  fillsCell: true,                // ...and it is solid all the way to its edges (sim/merge.js asks)
  friction: BK.friction,
  restitution: BK.restitution,

  draw(ctx, inst, S) {
    const h = HALF * S;
    ctx.fillStyle = this.fill;
    ctx.fillRect(-h, -h, h * 2, h * 2);
    ctx.strokeStyle = CONFIG.render.toolDim; ctx.lineWidth = Math.max(1, 0.04 * S);
    ctx.strokeRect(-h * 0.62, -h * 0.62, h * 1.24, h * 1.24);      // an inset line so a wall of them reads as bricks
  },
});

// A slab stands on ONE edge of its cell — the edge it faces away from — so
// whatever thickness it is, it rests on the top of the tile below it.
const SL = CONFIG.components.slab;
const slabGeom = (inst) => ({ halfWidth: HALF, halfHeight: inst.thickness / 2, cy: HALF - inst.thickness / 2 });
registerComponentType({
  id: 'slab',
  label: 'Slab',
  description: 'A platform lying against one edge of its cell.',
  howItWorks: 'Sits on the floor of its tile, so it is a step you can drive up, a ledge, or — thin — a plain '
    + 'walkway. Turn it to put it against any of the four edges: on its side it is a low wall, upside down it is '
    + 'a ceiling. Set the thickness to say how tall a step it makes.',
  shape: 'box',
  geom: slabGeom({ thickness: SL.thickness }),
  geomOf: slabGeom,
  turns: 4,
  merge: true,
  iconAngle: 0,
  friction: SL.friction,
  restitution: SL.restitution,
  defaults: { thickness: SL.thickness },
  settings: [
    { key: 'thickness', label: 'Height', type: 'number', min: SL.minThickness, max: SL.maxThickness, step: 0.05, unit: 'm' },
  ],

  draw(ctx, inst, S) {
    const g = slabGeom(inst), w = g.halfWidth * S, h = g.halfHeight * S, cy = g.cy * S;
    ctx.fillStyle = this.fill;
    ctx.fillRect(-w, cy - h, w * 2, h * 2);
    ctx.fillStyle = CONFIG.render.toolDim;                         // a lip on the standing face
    ctx.fillRect(-w, cy - h, w * 2, Math.max(1, 0.05 * S));
  },
});

// A ramp is a right triangle (or, for the upper half of a shallow run, the
// trapezoid that continues it). `slope` picks which of the three it is,
// `mirror` flips it left to right; four turns put it on any edge.
const RP = CONFIG.components.ramp;
const RAMP_SHAPES = {
  // rising toward +x, base along the +y (lower) edge
  full: [[-HALF, HALF], [HALF, HALF], [HALF, -HALF]],
  low: [[-HALF, HALF], [HALF, HALF], [HALF, 0]],
  high: [[-HALF, HALF], [HALF, HALF], [HALF, -HALF], [-HALF, 0]],
};
const rampGeom = (inst) => ({
  points: (RAMP_SHAPES[inst.slope] ?? RAMP_SHAPES.full).map(([x, y]) => [inst.mirror === 'yes' ? -x : x, y]),
});
registerComponentType({
  id: 'ramp',
  label: 'Ramp',
  description: 'A slope that fills its cell. 45°, or half of a shallower one.',
  howItWorks: 'At 45° it is a triangle corner to corner. The two shallow settings are the bottom and top halves '
    + 'of a 1-in-2 slope: put a lower next to an upper and you get one long gentle climb a wheeled machine can '
    + 'actually take. Mirror flips which way it rises; turning it puts the slope on any edge, including upside '
    + 'down as an overhang.',
  shape: 'polygon',
  geom: { points: RAMP_SHAPES.full },
  geomOf: rampGeom,
  turns: 4,
  merge: true,
  chainKeys: ['slope', 'mirror'],
  // Where this ramp's surface carries on: the next cell along in its own
  // frame (+x is the way it faces, +y is "down" in that frame) and what has
  // to be there. A 45° ramp is followed by another one a step up; the two
  // halves of a shallow slope follow each other, low then high then low
  // again a step up. sim/merge.js walks this to join a slope into one shape.
  chain(inst) {
    const m = inst.mirror === 'yes' ? -1 : 1;
    if (inst.slope === 'low') return { dx: m, dy: 0, want: { slope: 'high', mirror: inst.mirror } };
    const slope = inst.slope === 'full' ? 'full' : 'low';
    return { dx: m, dy: -1, want: { slope, mirror: inst.mirror } };
  },
  friction: RP.friction,
  restitution: RP.restitution,
  iconAngle: 0,
  defaults: { slope: 'full', mirror: 'no' },
  settings: [
    { key: 'slope', label: 'Slope', type: 'select', preview: true, options: [
      { value: 'full', label: '45°' },
      { value: 'low', label: 'Shallow, lower half' },
      { value: 'high', label: 'Shallow, upper half' }] },
    { key: 'mirror', label: 'Mirror', type: 'select', preview: true, options: [{ value: 'no', label: 'Rises right' }, { value: 'yes', label: 'Rises left' }] },
  ],

  draw(ctx, inst, S) {
    shapeOf('polygon').path(ctx, rampGeom(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.strokeStyle = CONFIG.render.toolDim; ctx.lineWidth = Math.max(1, 0.05 * S);
    ctx.stroke();                                                   // the sloped face reads at a glance
  },
});

// ---- bumper ----------------------------------------------------------------
const BU = CONFIG.components.bumper;
const bumperHits = new WeakMap();   // inst -> Map(objId -> time of last kick)
registerComponentType({
  id: 'bumper',
  label: 'Bumper',
  description: 'A round pad that kicks whatever touches it.',
  howItWorks: 'Solid and springy. Anything that hits it gets a sharp shove straight away from the centre, '
    + 'so a bumper can bat objects across the field or up and out of trouble. Same object, same bumper: one kick per bounce.',
  shape: 'circle',
  geom: { radius: BU.radius },
  rotatable: false,
  friction: BU.friction,
  restitution: BU.restitution,
  defaults: { kick: BU.kick, flash: 0 },
  settings: [
    { key: 'kick', label: 'Kick', type: 'number', min: 0, max: 12, step: 0.5 },
  ],

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 4);
    let hits = bumperHits.get(inst);
    if (!hits) { hits = new Map(); bumperHits.set(inst, hits); }
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const t = objPos(obj);
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const dist = Math.hypot(dx, dy);
      const reach = BU.radius + shapeOf(obj.type.shape).boundingRadius(obj.type.geom) + 0.04;
      if (dist > reach || dist < 1e-4) continue;
      const last = hits.get(obj.id);
      if (last !== undefined && sim.time - last < BU.cooldown) continue;
      hits.set(obj.id, sim.time);
      const a = Math.atan2(dy, dx) + (Math.random() * 2 - 1) * BU.spread;
      objPush(obj, Math.cos(a) * inst.kick, Math.sin(a) * inst.kick);
      inst.flash = 1;
    }
    if (hits.size > 64) for (const [id, t] of hits) if (sim.time - t > 1) hits.delete(id);
  },

  draw(ctx, inst, S) {
    const r = BU.radius * S;
    ctx.fillStyle = inst.flash > 0 ? mixHex(this.fill, '#ffffff', inst.flash * 0.6) : this.fill;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.fillStyle = CONFIG.render.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, TAU); ctx.fill();
  },
});

// ---- spinner ---------------------------------------------------------------
const SPN = CONFIG.components.spinner;
registerComponentType({
  id: 'spinner',
  label: 'Spinner',
  description: 'A bar that turns on its own.',
  howItWorks: 'Rotates steadily about the middle of its tile and never stops. Objects that land on it get carried round and flung off; '
    + 'set the speed low for a slow paddle or high for a propeller. A jam stalls it until it clears. Its length is how far it sweeps into the tiles around it.',
  shape: 'box',
  geom: { halfWidth: SPN.length / 2, halfHeight: SPN.halfHeight },
  geomOf: barGeom(SPN.halfHeight),
  rotatable: false,             // it is always turning; a starting angle means nothing
  defaults: { length: SPN.length, spin: SPN.spin },
  settings: [
    { key: 'spin', label: 'Spin', type: 'number', min: -SPN.maxSpin * 180 / Math.PI, max: SPN.maxSpin * 180 / Math.PI, step: 5, scale: 180 / Math.PI, unit: '°/s' },
    lengthSetting(SPN.minLength, SPN.maxLength),
  ],
  friction: SPN.friction,
  restitution: SPN.restitution,
  // a motor-driven hinge: it turns at its spin rate and stalls on a jam
  // instead of launching whatever it pinches
  motor: {
    strength: SPN.motorStrength,
    drive: (inst) => inst.spin,
    settle(inst, angle) { inst.angle = wrapAngle(angle); },
  },

  draw(ctx, inst, S) {
    shapeOf('box').path(ctx, barGeom(SPN.halfHeight)(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.fillStyle = CONFIG.render.toolDim;                       // the pivot
    ctx.beginPath(); ctx.arc(0, 0, SPN.halfHeight * 1.6 * S, 0, TAU); ctx.fill();
  },
});

// ---- portal ----------------------------------------------------------------
const PO = CONFIG.components.portal;
const portalLock = new Map();   // body handle -> time until which it ignores portals
registerComponentType({
  id: 'portal',
  label: 'Portal',
  description: 'Two rings. In one, out the other.',
  howItWorks: 'An object that enters the bright ring reappears at the dim ring, still moving the same way. '
    + 'Select the portal and drag the dim ring onto whichever tile you want the exit in; moving the portal moves both.',
  // no shape: the entrance is a field
  rotatable: false,
  defaults: { dx: PO.exit.dx, dy: PO.exit.dy, boost: PO.boost },
  settings: [
    { key: 'boost', label: 'Exit speed', type: 'number', min: 0.25, max: 2.5, step: 0.05, unit: '×' },
  ],
  hitTest: (inst, wx, wy) => Math.hypot(wx - inst.x, wy - inst.y) <= PO.radius,
  handles: [
    { get: (inst) => ({ x: inst.x + inst.dx, y: inst.y + inst.dy }), set: (inst, x, y) => { inst.dx = x - inst.x; inst.dy = y - inst.y; } },
  ],

  tick(inst, sim) {
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const t = objPos(obj);
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > PO.radius) continue;
      const until = portalLock.get(obj.body.handle);
      if (until !== undefined && sim.time < until) continue;
      portalLock.set(obj.body.handle, sim.time + PO.cooldown);
      const ex = inst.x + inst.dx, ey = inst.y + inst.dy;
      const v = obj.body.linvel(), b = obj.body.translation();
      // the offset is the whole body's, so a vehicle goes through in one piece
      obj.body.setTranslation({ x: b.x + ex - inst.x, y: b.y + ey - inst.y }, true);
      obj.body.setLinvel({ x: v.x * inst.boost, y: v.y * inst.boost }, true);
      obj.prev.x = ex; obj.prev.y = ey;         // no swept-grab ghost trail across the map
      sim.burst(inst.x, inst.y, this.fill, 4);
      sim.burst(ex, ey, this.fill, 4);
    }
  },

  drawUnder(ctx, inst, S) {
    ctx.strokeStyle = CONFIG.render.toolField; ctx.lineWidth = Math.max(1, 0.06 * S);
    ctx.setLineDash([0.25 * S, 0.25 * S]);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(inst.dx * S, inst.dy * S); ctx.stroke();
    ctx.setLineDash([]);
  },

  draw(ctx, inst, S) {
    const r = PO.radius * S, w = Math.max(2, 0.1 * S);
    ctx.lineWidth = w;
    ctx.strokeStyle = this.fill;                                  // entrance
    ctx.beginPath(); ctx.arc(0, 0, r - w / 2, 0, TAU); ctx.stroke();
    ctx.strokeStyle = CONFIG.render.toolDim;                      // exit
    ctx.beginPath(); ctx.arc(inst.dx * S, inst.dy * S, r - w / 2, 0, TAU); ctx.stroke();
  },
});

// ---- gate ------------------------------------------------------------------
// One arm hanging from a pivot at the centre of its tile (the gate itself
// never rotates). It swings between two positions, each marked by a dot
// where the arm's tip lands: the coloured mark is where it goes when its
// trigger colour holds a strict majority of what is inside its trigger
// area, the dim mark is where it rests. Both positions are set in the
// inspector, in 45° steps. The trigger area is a sector of configurable
// radius, arc and direction (default: straight up); a full-circle arc
// counts everything in range.
//   gate mode   - latches: once open it stays open until no trigger-colour
//                 object is left in the area.
//   paddle mode - swings out and straight back, then waits out a cooldown.
// The swing rate is the whole point: a fast stream arrives while it is
// still moving.
const GT = CONFIG.components.gate;
const gateState = new WeakMap();   // inst -> { active, phase: 'idle'|'out'|'back', coolUntil, set }
// The arm is a motor-driven hinge: `set` is where the arm is TOLD to be
// (advanced at swingSpeed every tick) and inst.flap is where it IS (written
// back from the body after each step). Unloaded they are a frame apart;
// pinched, the arm stalls and the setpoint carries on without it.
const gateStateOf = (inst) => {
  let st = gateState.get(inst);
  if (!st) { st = { active: false, phase: 'idle', coolUntil: -1, set: inst.flap }; gateState.set(inst, st); }
  return st;
};
const gateGeom = (inst) => ({ halfWidth: inst.length / 2, halfHeight: GT.halfHeight, cx: inst.length / 2 });
const swingFor = (inst, active) => (active ? inst.open : inst.rest);
const gatePose = (inst) => ({ x: inst.x, y: inst.y, angle: inst.angle + inst.flap, length: inst.length });
// relative angle of a world point about the pivot (0 = straight down), wrapped to (-π, π]
const relAngle = (inst, x, y) => wrapAngle(Math.atan2(y - inst.y, x - inst.x) - inst.angle);
const MARK_OUT = 0.4;    // position marks sit this far past the tip
registerComponentType({
  id: 'gate',
  label: 'Gate',
  description: 'A hinged arm that swings aside when something comes near.',
  howItWorks: 'Hangs from its pivot and swings between the two marks. It rests at the dim mark; when what it is '
    + 'triggered by is the majority of what is inside its trigger area, it swings to the other mark. As a gate it stays there '
    + 'until the area has cleared; as a paddle it swings straight back and then has to reset. It can '
    + 'only swing so fast: a second object arrives while it is still moving, and anything that jams it stalls it '
    + 'until the jam clears. The rest and open positions are set below, in 45° steps.',
  shape: 'box',
  geom: { halfWidth: GT.length / 2, halfHeight: GT.halfHeight, cx: GT.length / 2 },
  geomOf: gateGeom,
  bodyPose: gatePose,
  rotatable: false,
  iconAngle: Math.PI / 2 - 0.35,
  friction: GT.friction,
  restitution: GT.restitution,
  motor: {
    strength: GT.motorStrength,
    // chase the setpoint: close the gap within a step, but never ask for more
    // than catchup x the swing rate, so a stalled arm pushes with bounded force
    drive(inst, dt) {
      const err = wrapAngle(gateStateOf(inst).set - inst.flap), vmax = inst.swingSpeed * GT.motorCatchup;
      return Math.max(-vmax, Math.min(vmax, err / dt));
    },
    settle(inst, angle) { inst.flap = wrapAngle(angle - inst.angle); },
  },
  // angle is fixed (hangs down); flap is where the arm is (from the body); ready is visual state kept current by tick
  defaults: { angle: Math.PI / 2, flap: GT.rest, length: GT.length, rest: GT.rest, open: GT.open, swingSpeed: GT.swingSpeed,
    color: 'all', range: GT.range, arc: GT.arc, arcDir: GT.arcDir, mode: 'gate', cooldown: GT.cooldown, ready: 1 },
  settings: [
    { key: 'color', label: 'Triggered by', type: 'select', options: [{ value: 'all', label: 'Anything' }, ...CONFIG.colors.map((c) => ({ value: c.key, label: `${c.label} shapes` }))] },
    { key: 'mode', label: 'Acts as', type: 'select', options: [{ value: 'gate', label: 'Gate · holds until clear' }, { value: 'paddle', label: 'Paddle · swings and returns' }] },
    { key: 'range', label: 'Trigger range', type: 'number', min: 0.5, max: GT.maxRange, step: 0.1, unit: 'm' },
    { key: 'arc', label: 'Trigger arc', type: 'number', min: 45, max: 360, step: 45, scale: 180 / Math.PI, unit: '°' },
    { key: 'arcDir', label: 'Trigger direction', type: 'number', min: -180, max: 180, step: 45, scale: 180 / Math.PI, unit: '°' },
    { key: 'cooldown', label: 'Paddle reset', type: 'number', min: 0, max: 4, step: 0.1, unit: 's' },
    { key: 'rest', label: 'Rest position', type: 'number', min: -180, max: 180, step: 45, scale: 180 / Math.PI, unit: '°', wrap: true },
    { key: 'open', label: 'Open position', type: 'number', min: -180, max: 180, step: 45, scale: 180 / Math.PI, unit: '°', wrap: true },
    { key: 'swingSpeed', label: 'Swing speed', type: 'number', min: 30, max: GT.maxSwingSpeed * 180 / Math.PI, step: 10, scale: 180 / Math.PI, unit: '°/s' },
    lengthSetting(GT.minLength, GT.maxLength),
  ],
  hitTest(inst, wx, wy) {
    if (Math.hypot(wx - inst.x, wy - inst.y) <= GT.pivotRadius + 0.12) return true;
    return hitTestPosed('box', gateGeom(inst), gatePose(inst), wx, wy, 0.12);
  },

  tick(inst, sim) {
    const st = gateStateOf(inst);
    let mine = 0, others = 0;
    const half = inst.arc / 2;
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const t = objPos(obj);
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > inst.range) continue;
      if (half < Math.PI) {                                         // sector: arcDir from straight up
        let a = relAngle(inst, t.x, t.y) - Math.PI - inst.arcDir;  // 0 = the sector's centre line
        while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU;
        if (Math.abs(a) > half) continue;
      }
      if (inst.color === 'all' || obj.type.sortKey === inst.color) mine++; else others++;
    }
    const trigger = mine > 0 && mine > others;
    const atTarget = (a) => Math.abs(wrapAngle(swingFor(inst, a) - st.set)) < 1e-4;
    if (inst.mode === 'gate') {
      // latch: open on a majority, close only once the colour has cleared the area
      if (!st.active) { if (trigger) st.active = true; } else if (mine === 0) st.active = false;
      inst.ready = 1;
    } else {
      if (st.phase === 'idle') {
        if (trigger && sim.time >= st.coolUntil) { st.phase = 'out'; st.active = true; st.coolUntil = sim.time + inst.cooldown; }
      } else if (st.phase === 'out') {
        if (atTarget(true)) { st.phase = 'back'; st.active = false; }
      } else if (atTarget(false)) {
        st.phase = 'idle';
      }
      inst.ready = st.phase === 'idle' && sim.time >= st.coolUntil ? 1
        : Math.max(0, Math.min(1, 1 - (st.coolUntil - sim.time) / (inst.cooldown || 1e-6)));
    }
    // swing the short way round; positions may be anywhere on the circle
    const step = inst.swingSpeed * sim.dt;
    const diff = wrapAngle(swingFor(inst, st.active) - st.set);
    st.set = wrapAngle(st.set + (Math.abs(diff) <= step ? diff : Math.sign(diff) * step));
  },

  // the trigger area: a sector about the pivot (local +x = down, so straight up is π)
  drawUnder(ctx, inst, S) {
    const half = Math.min(Math.PI, inst.arc / 2), r = inst.range * S, c = Math.PI + inst.arcDir;
    ctx.fillStyle = inst.color === 'all' ? CONFIG.render.toolField : hexAlpha(colorHex[inst.color] || '#ffffff', 0.07);
    ctx.globalAlpha = 0.35 + 0.65 * inst.ready;
    ctx.beginPath();
    if (half >= Math.PI) ctx.arc(0, 0, r, 0, TAU);
    else { ctx.moveTo(0, 0); ctx.arc(0, 0, r, c - half, c + half); ctx.closePath(); }
    ctx.fill();
    ctx.globalAlpha = 1;
  },

  draw(ctx, inst, S) {
    // marks where the tip lands: coloured for open, dim for rest
    const r = (inst.length + MARK_OUT) * S;
    for (const [a, hex] of [[inst.open, colorHex[inst.color] || CONFIG.render.tool], [inst.rest, CONFIG.render.toolDim]]) {
      ctx.fillStyle = hex;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 0.07 * S, 0, TAU); ctx.fill();
    }
    ctx.save(); ctx.rotate(inst.flap);
    shapeOf('box').path(ctx, gateGeom(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.restore();
    ctx.fillStyle = CONFIG.render.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, GT.pivotRadius * S, 0, TAU); ctx.fill();
  },
});

// ---- kicker ----------------------------------------------------------------
// A real paddle: a thin kinematic box held out in front of the base. When
// the EDGE of a matching object enters the trigger zone in front of the
// face, the paddle drives forward at its strike speed, so contact does the
// kicking (anything else in the way gets hit too), then it retracts and
// waits out its cooldown.
const KK = CONFIG.components.kicker;
const kickerState = new WeakMap();   // inst -> { phase: 'ready'|'out'|'back'|'cool', t }
const kickerGeom = (inst) => ({ halfWidth: KK.thickness / 2, halfHeight: inst.length / 2 });
registerComponentType({
  id: 'kicker',
  label: 'Kicker',
  description: 'A paddle that snaps out and hits what comes in front of it.',
  howItWorks: 'The paddle is solid. When the edge of an object it is set to hit crosses into the zone in front of '
    + 'the face, the paddle drives forward at its strike speed and knocks it away, along with anything else in '
    + 'the way, then draws back and has to reset before it can fire again. Widen the zone to fire earlier.',
  shape: 'box',
  geom: { halfWidth: KK.thickness / 2, halfHeight: KK.length / 2 },
  geomOf: kickerGeom,
  bodyPose: (inst) => ({ x: inst.x + Math.cos(inst.angle) * inst.offset, y: inst.y + Math.sin(inst.angle) * inst.offset, angle: inst.angle }),
  friction: KK.friction,
  restitution: KK.restitution,
  // offset / ready are visual + pose state kept current by tick
  defaults: { affects: 'all', speed: KK.speed, stroke: KK.stroke, triggerDepth: KK.triggerDepth, cooldown: KK.cooldown,
    length: KK.length, offset: KK.rest, ready: 1 },
  settings: [
    { key: 'affects', label: 'Fires at', type: 'select', options: colorOptions },
    { key: 'speed', label: 'Strike speed', type: 'number', min: 2, max: KK.maxSpeed, step: 1, unit: ' m/s' },
    { key: 'triggerDepth', label: 'Trigger zone', type: 'number', min: 0.05, max: 2.5, step: 0.05, unit: 'm' },
    { key: 'stroke', label: 'Stroke', type: 'number', min: 0.2, max: 2.5, step: 0.1, unit: 'm' },
    { key: 'cooldown', label: 'Reset time', type: 'number', min: 0, max: 4, step: 0.1, unit: 's' },
    { key: 'length', label: 'Paddle length', type: 'number', min: 0.4, max: 3, step: 0.1, unit: 'm' },
  ],
  hitTest(inst, wx, wy) {
    if (Math.hypot(wx - inst.x, wy - inst.y) <= KK.hitRadius) return true;
    return hitTestPosed('box', kickerGeom(inst), this.bodyPose(inst), wx, wy, 0.12);
  },

  tick(inst, sim) {
    let st = kickerState.get(inst);
    if (!st) { st = { phase: 'ready', t: 0 }; kickerState.set(inst, st); }
    st.t += sim.dt;
    const rest = KK.rest;
    if (st.phase === 'out') {
      inst.offset = Math.min(rest + inst.stroke, inst.offset + inst.speed * sim.dt);
      if (inst.offset >= rest + inst.stroke) { st.phase = 'back'; st.t = 0; }
    } else if (st.phase === 'back') {
      inst.offset = rest + inst.stroke * Math.max(0, 1 - st.t / KK.retractTime);
      if (st.t >= KK.retractTime) { inst.offset = rest; st.phase = 'cool'; st.t = 0; }
    } else if (st.phase === 'cool') {
      if (st.t >= inst.cooldown) { st.phase = 'ready'; st.t = 0; }
    }
    inst.ready = st.phase === 'ready' ? 1 : st.phase === 'cool' ? Math.min(1, st.t / inst.cooldown) : 0;
    if (st.phase !== 'ready') return;

    // trigger: a matching object's edge inside the zone in front of the face
    const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle);
    const face = rest + KK.thickness / 2;
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      if (inst.affects !== 'all' && obj.type.sortKey !== inst.affects) continue;
      const t = objPos(obj);
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const along = dx * fx + dy * fy - face;             // distance of the centre past the face
      const lateral = -dx * fy + dy * fx;
      const r = shapeOf(obj.type.shape).boundingRadius(obj.type.geom);
      if (along - r > inst.triggerDepth || along + r < 0) continue;   // edge not yet in, or behind the face
      if (Math.abs(lateral) > inst.length / 2 + r) continue;
      st.phase = 'out'; st.t = 0;
      sim.burst(inst.x + fx * face, inst.y + fy * face, this.fill, 4);
      break;
    }
  },

  // the trigger zone: a box in front of the rest face, its far edge the threshold
  drawUnder(ctx, inst, S) {
    const x0 = (KK.rest + KK.thickness / 2) * S, d = inst.triggerDepth * S, h = inst.length / 2 * S;
    ctx.fillStyle = inst.affects === 'all' ? CONFIG.render.toolField : hexAlpha(colorHex[inst.affects] || '#ffffff', 0.09);
    ctx.globalAlpha = 0.35 + 0.65 * inst.ready;
    ctx.fillRect(x0, -h, d, h * 2);
    ctx.fillStyle = inst.affects === 'all' ? CONFIG.render.toolDim : (colorHex[inst.affects] || '#fff');
    ctx.globalAlpha = 0.25 + 0.5 * inst.ready;
    ctx.fillRect(x0 + d - 1, -h, 2, h * 2);                   // the threshold line
    ctx.globalAlpha = 1;
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = CONFIG.render.toolDim;
    ctx.fillRect(0, -0.06 * S, inst.offset * S, 0.12 * S);    // arm
    ctx.save(); ctx.translate(inst.offset * S, 0);
    shapeOf('box').path(ctx, kickerGeom(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();                    // paddle
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, 0.26 * S, 0, TAU); ctx.fill();   // base
    if (inst.affects !== 'all') {
      ctx.fillStyle = colorHex[inst.affects] || '#fff';
      ctx.beginPath(); ctx.arc(0, 0, 0.12 * S, 0, TAU); ctx.fill();
    }
  },
});

// ===========================================================================
// Ship parts
// ===========================================================================

// ---- body ------------------------------------------------------------------
// The block a vehicle is built from. Bodies in edge-adjacent cells weld into
// one rigid frame when Play starts; wheels hang off them.
const BO = CONFIG.components.body;
registerComponentType({
  id: 'body',
  label: 'Body',
  description: 'A solid block. Bodies side by side become one frame.',
  howItWorks: 'Fills its tile. When you press Play, every body touching another edge to edge is welded to it, '
    + 'and a wheel next to a body hinges onto it. A body on its own is just a crate.',
  part: { attach: 'rigid', density: BO.density },
  shape: 'box',
  geom: { halfWidth: BO.halfSize, halfHeight: BO.halfSize },
  rotatable: false,
  friction: CONFIG.ship.partFriction,
  restitution: CONFIG.ship.partRestitution,
  defaults: { density: BO.density },
  settings: [
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: BO.maxDensity, step: 0.1 },
  ],

  draw(ctx, inst, S) {
    const h = BO.halfSize * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-h, -h, h * 2, h * 2, 0.08 * S); ctx.fill();
    ctx.fillStyle = CONFIG.render.shipDim;                       // a rivet line so the frame reads as panels
    ctx.fillRect(-h * 0.7, -h * 0.7, h * 1.4, Math.max(1, 0.05 * S));
  },
});

// ---- wheel -----------------------------------------------------------------
// A driven wheel. Hinges onto the nearest neighbouring body on Play; its
// motor is steered by two keys the player can rebind per wheel.
const WH = CONFIG.components.wheel;
registerComponentType({
  id: 'wheel',
  label: 'Wheel',
  description: 'A driven wheel. Bind keys to roll it either way.',
  howItWorks: 'Put it in the tile beside or below a body and it hinges onto that body when you press Play. '
    + 'Hold its keys to spin it: the motor pushes toward the drive speed you set with up to the strength you set, so a heavy '
    + 'vehicle on a weak wheel crawls up a ramp and a strong one pops a wheelie. The drive speed is how fast the '
    + 'motor can wind the wheel up, not a limit on it — a rocket, a hill or a landing will spin it far faster and '
    + 'the motor simply stops pushing. With no key held it freewheels, '
    + 'or brakes if you set it to. Rebind the keys to give each wheel its own control.',
  part: { attach: 'wheel', density: WH.density },
  shape: 'circle',
  geom: { radius: WH.radius },
  rotatable: false,
  friction: WH.friction,
  restitution: WH.bounce,
  defaults: { speed: WH.speed, torque: WH.torque, density: WH.density, friction: WH.friction, bounce: WH.bounce, idle: 'free' },
  controls: [
    { id: 'right', label: 'Roll right', key: WH.keys.right },
    { id: 'left', label: 'Roll left', key: WH.keys.left },
  ],
  settings: [
    { key: 'speed', label: 'Drive speed', type: 'number', min: 1, max: WH.maxSpeed, step: 1, unit: ' rad/s' },
    { key: 'torque', label: 'Strength', type: 'number', min: 1, max: WH.maxTorque, step: 1, unit: ' N·m' },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: WH.maxDensity, step: 0.1 },
    { key: 'friction', label: 'Grip', type: 'number', min: 0, max: WH.maxFriction, step: 0.1 },
    { key: 'bounce', label: 'Bounce', type: 'number', min: 0, max: 1, step: 0.05 },
    { key: 'idle', label: 'No key held', type: 'select', options: [{ value: 'free', label: 'Freewheel' }, { value: 'brake', label: 'Brake' }] },
  ],
  drive(inst, held) {
    const dir = (held(inst.keys.right) ? 1 : 0) - (held(inst.keys.left) ? 1 : 0);   // +angle = clockwise = rolls right
    if (dir === 0 && inst.idle !== 'brake') return null;
    return { velocity: dir * inst.speed, torque: inst.torque };
  },

  draw(ctx, inst, S) {
    const r = WH.radius * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.fillStyle = CONFIG.render.shipDim;                       // spokes show the spin
    for (let i = 0; i < 3; i++) {
      ctx.save(); ctx.rotate((i * TAU) / 3);
      ctx.fillRect(0, -0.05 * S, r * 0.8, 0.1 * S);
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, TAU); ctx.fill();   // hub
  },
});

// ---- rocket ----------------------------------------------------------------
// A thruster. Welds to neighbouring bodies like a block and, while its key
// is held, pushes the vehicle the way it faces (the exhaust is behind it).
// Turn it to point it: a rocket facing up lifts, one facing right shoves.
const RK = CONFIG.components.rocket;
registerComponentType({
  id: 'rocket',
  label: 'Rocket',
  description: 'A thruster. Hold its key to push the way it faces.',
  howItWorks: 'Welds to the bodies beside it. While its key is held it pushes with its thrust along the way it '
    + 'faces, wherever the vehicle has turned to by then, so a rocket on the tail pushes forward and one '
    + 'underneath lifts. Its push is on itself, not the middle of the vehicle: a rocket far from the centre '
    + 'spins the vehicle as much as it moves it.',
  part: { attach: 'rigid', density: RK.density },
  shape: 'box',
  geom: { halfWidth: RK.halfLength, halfHeight: RK.halfWidth },
  iconAngle: -Math.PI / 2,
  friction: CONFIG.ship.partFriction,
  restitution: CONFIG.ship.partRestitution,
  defaults: { angle: 3 * Math.PI / 2, thrust: RK.thrust, density: RK.density, firing: 0 },   // faces up by default
  controls: [{ id: 'fire', label: 'Fire', key: RK.key }],
  settings: [
    { key: 'thrust', label: 'Thrust', type: 'number', min: 1, max: RK.maxThrust, step: 1, unit: ' N' },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: BO.maxDensity, step: 0.1 },
  ],
  drive(inst, held) {
    const on = held(inst.keys.fire);
    inst.firing = on ? 1 : 0;
    return on ? { thrust: inst.thrust } : null;
  },

  draw(ctx, inst, S) {
    // local +x is the thrust direction: nose at +x, nozzle and flame at -x
    const l = RK.halfLength * S, w = RK.halfWidth * S;
    if (inst.firing) {
      ctx.fillStyle = RK.exhaustColor;
      const f = (0.5 + Math.random() * 0.4) * S;
      ctx.beginPath(); ctx.moveTo(-l, -w * 0.6); ctx.lineTo(-l - f, 0); ctx.lineTo(-l, w * 0.6); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = this.fill;
    ctx.beginPath();
    ctx.moveTo(l, 0); ctx.lineTo(l * 0.5, -w); ctx.lineTo(-l * 0.8, -w); ctx.lineTo(-l * 0.8, w); ctx.lineTo(l * 0.5, w); ctx.closePath(); ctx.fill();
    ctx.fillStyle = CONFIG.render.shipDim;                                   // nozzle
    ctx.fillRect(-l, -w * 0.7, l * 0.25, w * 1.4);
  },
});

// ===========================================================================
// Level pieces (continued)
// ===========================================================================

// ---- goal ------------------------------------------------------------------
// The finish. Any part of the ship entering its tile during play wins the
// run (G.goalReached; the HUD shows it).
const GO = CONFIG.components.goal;
registerComponentType({
  id: 'goal',
  label: 'Goal',
  description: 'The finish line. Get any part of the ship into it.',
  howItWorks: 'Not solid. The run is won the moment any part of the vehicle is inside this tile while playing.',
  // no shape: a marker
  rotatable: false,
  hitTest: (inst, wx, wy) => Math.abs(wx - inst.x) <= CELL / 2 && Math.abs(wy - inst.y) <= CELL / 2,
  defaults: { lit: 0 },

  tick(inst, sim) {
    inst.lit = Math.max(0, inst.lit - sim.dt * 2);
    if (sim.playing && sim.partInCell(inst.x, inst.y)) { inst.lit = 1; sim.reachGoal?.(); }
  },

  drawUnder(ctx, inst, S) {
    const h = (CELL / 2) * S;
    ctx.fillStyle = hexAlpha(CONFIG.render.goal, 0.08 + 0.2 * inst.lit);
    ctx.fillRect(-h, -h, h * 2, h * 2);
  },

  draw(ctx, inst, S) {
    // a flag: pole on the left of the tile, pennant to the right
    const h = (CELL / 2) * S, r = GO.radius * S;
    ctx.fillStyle = CONFIG.render.goal;
    ctx.fillRect(-r, -h * 0.8, Math.max(2, 0.06 * S), h * 1.6);
    ctx.beginPath(); ctx.moveTo(-r + 0.06 * S, -h * 0.8); ctx.lineTo(r * 1.6, -h * 0.5); ctx.lineTo(-r + 0.06 * S, -h * 0.2); ctx.closePath(); ctx.fill();
  },
});

// ---- dropper ---------------------------------------------------------------
// Releases a shape of its colour every so often, just below itself. The
// one piece that makes shapes; everything else pushes them around.
const DR = CONFIG.components.dropper;
const dropperClock = new WeakMap();   // inst -> time of the next drop
registerComponentType({
  id: 'dropper',
  label: 'Dropper',
  description: 'Lets a shape fall every few seconds.',
  howItWorks: 'Not solid. Every interval it releases one shape of the chosen colour from its underside. '
    + 'Shapes are ordinary physics: they roll, they pile up, they get in the way of a vehicle or ride on it.',
  // no shape: a marker
  rotatable: false,
  hitTest: (inst, wx, wy) => Math.abs(wx - inst.x) <= CELL / 2 && Math.abs(wy - inst.y) <= CELL / 2,
  defaults: { color: CONFIG.colors[0].key, interval: DR.interval, active: 'on' },
  settings: [
    { key: 'color', label: 'Colour', type: 'select', options: CONFIG.colors.map((c) => ({ value: c.key, label: c.label })) },
    { key: 'active', label: 'Running', type: 'select', options: [{ value: 'on', label: 'Always' }, { value: 'play', label: 'Only while playing' }, { value: 'off', label: 'Off' }] },
    { key: 'interval', label: 'Interval', type: 'number', min: 0.2, max: DR.maxInterval, step: 0.1, unit: 's' },
  ],

  tick(inst, sim) {
    if (inst.active === 'off' || (inst.active === 'play' && !sim.playing)) { dropperClock.set(inst, sim.time + inst.interval); return; }
    let next = dropperClock.get(inst);
    if (next === undefined) { next = sim.time + inst.interval; dropperClock.set(inst, next); }
    if (sim.time < next) return;
    dropperClock.set(inst, sim.time + inst.interval);
    const type = OBJECT_TYPES[`${inst.color}Circle`];
    if (type) sim.spawn(type, inst.x, inst.y + CELL / 2 + type.geom.radius + 0.05);
  },

  draw(ctx, inst, S) {
    // a hopper: a trapezoid mouth pointing down, colour dot for what it drops
    const h = (CELL / 2) * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.moveTo(-h * 0.8, -h * 0.5); ctx.lineTo(h * 0.8, -h * 0.5); ctx.lineTo(h * 0.35, h * 0.7); ctx.lineTo(-h * 0.35, h * 0.7); ctx.closePath(); ctx.fill();
    ctx.fillStyle = colorHex[inst.color] || '#fff';
    ctx.beginPath(); ctx.arc(0, 0, 0.14 * S, 0, TAU); ctx.fill();
  },
});
