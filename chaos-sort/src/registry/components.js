// Component registry. A component is anything the player places and moves
// around the world, live. Every type — active (puffer) or passive (plank,
// wedge) — is one record implementing the same contract; the palette, the
// input layer, the physics sync and the renderer all iterate this table and
// never special-case a type.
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
//   handles              - optional grab points shown when the component is
//                          selected: [{ get(inst) -> {x, y}, set(inst, x, y) }]
//                          in WORLD space. Dragging one calls set() every frame.
//   friction, restitution- (physical only) collider material
//   rotatable            - can the player rotate it? (default true)
//   fill, stroke         - flat colours for the default renderer
//   defaults             - per-instance tunables copied onto each instance
//                          (inst.x, inst.y, inst.angle are always present)
//   howItWorks           - a sentence or two for the inspector panel
//   settings             - declarative controls for the inspector, one per
//                          editable instance field:
//                            { key, label, type: 'number', min, max, step, scale?, unit? }
//                            { key, label, type: 'select', options: [{ value, label }] }
//                          `scale` maps inst value -> UI value (e.g. rad->deg).
//                          Rotatable types get an angle control for free.
//   tick(inst, sim)      - optional, called before every physics step.
//                          `sim` = { objects, world, RAPIER, dt }. This is
//                          the whole "affect the simulation" hook.
//   hitTest(inst, wx, wy)- optional override; default uses shape/geom
//   draw(ctx, inst, S)   - optional override; drawn in the instance's
//                          local frame (already translated + rotated)
//   drawUnder(ctx, inst, S) - optional, drawn beneath everything (fields)
//   icon(ctx, S)         - optional palette icon; default calls draw()
//
// Tunables come from CONFIG.components[id] so rebalancing rarely means
// opening this file.

import { CONFIG } from '../gameConfig.js';
import { hitTestPosed } from './shapes.js';

const TAU = Math.PI * 2;
export const COMPONENT_TYPES = {};

function hexAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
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
    full.hitTest = (inst, wx, wy) => hitTestPosed(full.shape, geomFor(full, inst), inst, wx, wy, 0.12);
  }
  COMPONENT_TYPES[full.id] = full;
  return full;
}

// Geometry for one instance: static def.geom or per-instance def.geomOf.
export function geomFor(def, inst) {
  return def.geomOf ? def.geomOf(inst) : def.geom;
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

const PL = CONFIG.components.plank;
const clampLen = (l) => Math.max(PL.minLength, Math.min(PL.maxLength, l));
// End `sign` (±1) of a plank in world space.
function plankEnd(inst, sign) {
  return { x: inst.x + Math.cos(inst.angle) * inst.length / 2 * sign, y: inst.y + Math.sin(inst.angle) * inst.length / 2 * sign };
}
// Move end `sign` to (x, y), keeping the other end where it is.
function setPlankEnd(inst, sign, x, y) {
  const other = plankEnd(inst, -sign);
  const dx = x - other.x, dy = y - other.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return;
  const len = clampLen(d);
  const ux = dx / d, uy = dy / d;
  inst.length = len;
  inst.angle = Math.atan2(uy * sign, ux * sign);
  inst.x = other.x + ux * len / 2; inst.y = other.y + uy * len / 2;
}
registerComponentType({
  id: 'plank',
  label: 'Plank',
  description: 'A flat bar. Tilt it to build ramps.',
  howItWorks: 'Solid on both faces. Objects roll along it and drop off the low end, so its angle decides where they go. '
    + 'Select it and drag either end to stretch or re-aim it.',
  shape: 'box',
  geom: { halfWidth: PL.length / 2, halfHeight: PL.halfHeight },
  geomOf: (inst) => ({ halfWidth: inst.length / 2, halfHeight: PL.halfHeight }),
  defaults: { length: PL.length },
  settings: [
    { key: 'length', label: 'Length', type: 'number', min: PL.minLength, max: PL.maxLength, step: 0.1, unit: 'm' },
  ],
  handles: [
    { get: (inst) => plankEnd(inst, -1), set: (inst, x, y) => setPlankEnd(inst, -1, x, y) },
    { get: (inst) => plankEnd(inst, 1), set: (inst, x, y) => setPlankEnd(inst, 1, x, y) },
  ],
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
