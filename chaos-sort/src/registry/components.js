// Component registry. A component is anything the player places and moves
// around the world, live. Every type — active (puffer) or passive (plank,
// wedge) — is one record implementing the same contract; the palette, the
// input layer, the physics sync and the renderer all iterate this table and
// never special-case a type.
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
//                          (a plank's length). The sim rebuilds the collider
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
//                            { strength,              // torque per rad/s of error
//                              drive(inst, dt) -> rad/s the motor should aim for now,
//                              settle(inst, angle) }  // the body's world angle after
//                                                     // the step: write it back onto inst
//   friction, restitution- (physical only) collider material
//   rotatable            - can the player turn it? (default true) Turning
//                          steps inst.angle through the eight directions.
//   fill, stroke         - flat colours for the default renderer
//   defaults             - per-instance tunables copied onto each instance
//                          (inst.x, inst.y, inst.angle are always present)
//   howItWorks           - a sentence or two for the inspector panel
//   settings             - declarative controls for the inspector, one per
//                          editable instance field:
//                            { key, label, type: 'number', min, max, step, scale?, unit? }
//                            { key, label, type: 'select', options: [{ value, label }] }
//                          `scale` maps inst value -> UI value (e.g. rad->deg).
//                          Rotatable types get a Facing control for free.
//   health               - optional hits it takes before it breaks (default
//                          CONFIG.defense.componentHealth); only shaped types
//                          can be hit at all
//   tick(inst, sim)      - optional, called before every physics step.
//                          `sim` = { objects, world, RAPIER, dt, time, burst, fire }.
//                          fire(x, y, angle, damage) launches a bullet (sim/bullets.js).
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
// opening this file.

import { CONFIG } from '../gameConfig.js';
import { hitTestPosed, shapeOf } from './shapes.js';
import { CELL, isDiagonal } from '../grid.js';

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
    fill: CONFIG.render.tool,
    stroke: null,
    friction: 0.4,
    restitution: 0.2,
    ...def,
  };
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
  ...CONFIG.colors.map((c) => ({ value: c.key, label: `${c.label} only` }))];
const colorHex = Object.fromEntries(CONFIG.colors.map((c) => [c.key, c.hex]));

registerComponentType({
  id: 'puffer',
  label: 'Puffer',
  description: 'Blows nearby objects in the direction it faces.',
  howItWorks: 'Pushes anything inside its cone away from the nozzle, hardest up close and fading to '
    + 'nothing at the edge of its range. Set it to one colour to pick that colour out of a mixed stream.',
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
      const t = obj.body.translation();
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3 || dist > inst.range) continue;
      if ((dx * fx + dy * fy) / dist < cosLimit) continue;
      const falloff = 1 - dist / inst.range;
      const mag = inst.strength * falloff * falloff * sim.dt;
      obj.body.applyImpulse({ x: fx * mag, y: fy * mag }, true);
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

// A plank is exactly one tile long: flat it spans the cell edge to edge, on
// a diagonal it spans corner to corner, so neighbouring planks meet.
const PL = CONFIG.components.plank;
const plankLength = (inst) => (isDiagonal(inst.angle) ? CELL * Math.SQRT2 : CELL);
const plankGeom = (inst) => ({ halfWidth: plankLength(inst) / 2, halfHeight: PL.halfHeight });
registerComponentType({
  id: 'plank',
  label: 'Plank',
  description: 'A flat bar, one tile long. Turn it to build ramps.',
  howItWorks: 'Solid on both faces. Objects roll along it and drop off the low end, so its facing decides where they go. '
    + 'Flat it fills its tile; on a diagonal it runs corner to corner, so a row of planks makes a ramp.',
  shape: 'box',
  geom: { halfWidth: CELL / 2, halfHeight: PL.halfHeight },
  geomOf: plankGeom,
  friction: PL.friction,
  restitution: PL.restitution,
});

const WD = CONFIG.components.wedge;
registerComponentType({
  id: 'wedge',
  label: 'Wedge',
  description: 'A right-angle deflector.',
  howItWorks: 'A solid triangle. The slope kicks falling objects sideways; the flat faces work as a stop or a short shelf.',
  shape: 'polygon',
  geom: { points: [[-WD.size / 2, WD.size / 2], [WD.size / 2, WD.size / 2], [-WD.size / 2, -WD.size / 2]] },
  friction: WD.friction,
  restitution: WD.restitution,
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
      const t = obj.body.translation();
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const dist = Math.hypot(dx, dy);
      const reach = BU.radius + shapeOf(obj.type.shape).boundingRadius(obj.type.geom) + 0.04;
      if (dist > reach || dist < 1e-4) continue;
      const last = hits.get(obj.id);
      if (last !== undefined && sim.time - last < BU.cooldown) continue;
      hits.set(obj.id, sim.time);
      const a = Math.atan2(dy, dx) + (Math.random() * 2 - 1) * BU.spread;
      obj.body.applyImpulse({ x: Math.cos(a) * inst.kick, y: Math.sin(a) * inst.kick }, true);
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
const portalLock = new WeakMap();   // obj -> time until which it ignores portals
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
      const t = obj.body.translation();
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > PO.radius) continue;
      const until = portalLock.get(obj);
      if (until !== undefined && sim.time < until) continue;
      portalLock.set(obj, sim.time + PO.cooldown);
      const ex = inst.x + inst.dx, ey = inst.y + inst.dy;
      const v = obj.body.linvel();
      obj.body.setTranslation({ x: ex + (t.x - inst.x), y: ey + (t.y - inst.y) }, true);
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
  description: 'A hinged arm that swings aside for one colour.',
  howItWorks: 'Hangs from its pivot and swings between the two marks. It rests at the dim mark; when its colour is '
    + 'the majority of what is inside its trigger area, it swings to the coloured mark. As a gate it stays there '
    + 'until that colour has cleared the area; as a paddle it swings straight back and then has to reset. It can '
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
    color: CONFIG.colors[0].key, range: GT.range, arc: GT.arc, arcDir: GT.arcDir, mode: 'gate', cooldown: GT.cooldown, ready: 1 },
  settings: [
    { key: 'color', label: 'Colour', type: 'select', options: CONFIG.colors.map((c) => ({ value: c.key, label: c.label })) },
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
      const t = obj.body.translation();
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > inst.range) continue;
      if (half < Math.PI) {                                         // sector: arcDir from straight up
        let a = relAngle(inst, t.x, t.y) - Math.PI - inst.arcDir;  // 0 = the sector's centre line
        while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU;
        if (Math.abs(a) > half) continue;
      }
      if (obj.type.sortKey === inst.color) mine++; else others++;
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
    ctx.fillStyle = hexAlpha(colorHex[inst.color] || '#ffffff', 0.07);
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
    for (const [a, hex] of [[inst.open, colorHex[inst.color] || '#fff'], [inst.rest, CONFIG.render.toolDim]]) {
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
      const t = obj.body.translation();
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

// ---- turret ----------------------------------------------------------------
// Anti-rock. Picks the nearest hostile object inside its range, swings the
// barrel onto where that rock will be when the bullet gets there, and
// fires at its rate while it has a bead. Bullets only hurt rocks. It has a
// solid base, so a rock that reaches it breaks it like anything else.
const TU = CONFIG.components.turret;
const BL = CONFIG.defense.bullets;
const turretState = new WeakMap();   // inst -> { cool }
registerComponentType({
  id: 'turret',
  label: 'Turret',
  description: 'Shoots incoming rocks.',
  howItWorks: 'Tracks the nearest rock inside its range, aims ahead of it and fires. It takes '
    + `${CONFIG.defense.rock.hp} hits to break a rock, and only rocks are hit. The barrel can only swing so fast, `
    + 'so a wide range with a low fire rate leaves gaps; it cannot shoot the ships, only what they drop.',
  shape: 'circle',
  geom: { radius: TU.radius },
  rotatable: false,             // it aims itself
  friction: TU.friction,
  restitution: TU.restitution,
  defaults: { range: TU.range, fireRate: TU.fireRate, aim: -Math.PI / 2, flash: 0 },
  settings: [
    { key: 'range', label: 'Range', type: 'number', min: 2, max: TU.maxRange, step: 0.5, unit: 'm' },
    { key: 'fireRate', label: 'Fire rate', type: 'number', min: 0.5, max: TU.maxFireRate, step: 0.5, unit: '/s' },
  ],

  tick(inst, sim) {
    let st = turretState.get(inst);
    if (!st) { st = { cool: 0 }; turretState.set(inst, st); }
    st.cool = Math.max(0, st.cool - sim.dt);
    inst.flash = Math.max(0, inst.flash - sim.dt * 6);

    let target = null, bestD = inst.range;
    for (const obj of sim.objects) {
      if (obj.dead || obj.dragging || !obj.type.hostile) continue;
      const t = obj.body.translation();
      const d = Math.hypot(t.x - inst.x, t.y - inst.y);
      if (d < bestD) { target = obj; bestD = d; }
    }
    if (!target) return;

    // lead: aim where the rock will be when the bullet arrives (one pass is plenty)
    const t = target.body.translation(), v = target.body.linvel();
    const flight = bestD / BL.speed;
    const ax = t.x + v.x * flight - inst.x, ay = t.y + v.y * flight - inst.y;
    const want = Math.atan2(ay, ax);
    const err = wrapAngle(want - inst.aim), step = TU.turnSpeed * sim.dt;
    inst.aim = wrapAngle(inst.aim + (Math.abs(err) <= step ? err : Math.sign(err) * step));
    if (Math.abs(err) > TU.aimTolerance || st.cool > 0) return;
    const muzzle = TU.radius + 0.2;
    sim.fire(inst.x + Math.cos(inst.aim) * muzzle, inst.y + Math.sin(inst.aim) * muzzle, inst.aim, TU.damage);
    st.cool = 1 / inst.fireRate;
    inst.flash = 1;
  },

  // the range, as a thin dashed ring: enough to plan overlap, not a wall of tint
  drawUnder(ctx, inst, S) {
    ctx.strokeStyle = CONFIG.render.toolField; ctx.lineWidth = Math.max(1, 0.05 * S);
    ctx.setLineDash([0.4 * S, 0.4 * S]);
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  },

  draw(ctx, inst, S) {
    const r = TU.radius * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();       // base
    ctx.save(); ctx.rotate(inst.aim);
    ctx.fillStyle = inst.flash > 0 ? mixHex(CONFIG.render.toolDim, '#ffffff', inst.flash * 0.7) : CONFIG.render.toolDim;
    ctx.fillRect(0, -0.09 * S, (TU.radius + 0.28) * S, 0.18 * S); // barrel
    ctx.restore();
    ctx.fillStyle = CONFIG.render.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, TAU); ctx.fill(); // the mount
  },
});
