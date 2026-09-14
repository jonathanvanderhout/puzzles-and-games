// Piece registry. A piece is anything the player builds on a peg: a bumper,
// a spinner, a mint, a zapper... Every type is one record implementing the
// same contract; the palette, the input layer, the physics sync, the
// economy and the renderer all iterate this table and never special-case a
// type.
//
// Every piece sits ON A PEG: inst.x/y is always the centre of one peg of the
// board (src/grid.js) and inst.angle, for rotatable types, is one of eight
// directions (45° steps). A piece with a `shape` replaces the peg it is
// built on (the peg's collider is switched off); a pure field (no shape)
// leaves the peg in place under it. Things that reach further (a spinner's
// bar, a puffer's cone, a gate's arm) sweep the pegs around them.
//
// Contract:
//   id, label, description
//   family              - 'flow' (moves balls), 'income' (makes coins) or
//                          'defense' (hurts enemies). Palette grouping + colour.
//   cost                 - coins to build one
//   tiers                - in-place upgrades: [{ label, cost, set: { field: value } }].
//                          tiers[0] is how it is built (its cost is ignored:
//                          `cost` is); each later tier costs its own `cost` and
//                          writes its `set` onto the instance. Fields a tier
//                          sets are shown read-only in the inspector.
//   shape, geom          - (physical pieces only) geometry for the collider +
//                          default hit test + default outline. Omit `shape`
//                          for a pure field with no body (the puffer).
//   geomOf(inst)         - optional: geometry that depends on the instance.
//                          The sim rebuilds the collider whenever it changes.
//                          Always read geometry through geomFor(def, inst).
//   bodyPose(inst)       - optional: { x, y, angle } of the physical body when
//                          it is not the instance pose (a kicker's paddle).
//   iconAngle            - optional angle the palette icon is drawn at.
//   handles              - optional grab points shown when selected:
//                          [{ get(inst) -> {x, y}, set(inst, x, y) }] in WORLD
//                          space. Dragging one calls set() with the peg under
//                          the cursor (the portal exit).
//   motor                - optional: the body is dynamic, hinged at the pose
//                          and turned by a velocity motor of finite strength:
//                            { strength, gravity?, damping?, drive(inst, dt) -> rad/s, settle(inst, angle) }
//   friction, restitution- (physical only) collider material
//   materialOf(inst)     - optional per-instance { friction, restitution }
//   rotatable            - can the player turn it? (default true)
//   turns                - how many directions: 8 by default
//   fill, stroke         - flat colours for the default renderer
//   defaults             - per-instance tunables copied onto each instance
//   howItWorks           - a sentence or two for the inspector panel
//   settings             - declarative controls for the inspector:
//                            { key, label, type: 'grade', options: [{ value, label }] }
//                            { key, label, type: 'select', options: [{ value, label }] }
//                          A grade is a NUMBER chosen from a short list of
//                          named steps (grade() below); there are no sliders.
//                          Rotatable types get a Facing control for free.
//   reset(inst)          - optional, called on restart
//   tick(inst, sim)      - optional, called before every physics step.
//                          `sim` = { objects, world, RAPIER, dt, time, burst,
//                          destroy, hurt(obj, dmg) -> killed?, pay(coins, x, y) }.
//                          `objects` is every live ball. Per-ball transient
//                          state (cooldowns) belongs in a module WeakMap, not
//                          on inst: inst is shown in the inspector.
//   hitTest(inst, wx, wy)- optional override; default uses shape/geom
//   draw(ctx, inst, S)   - optional override; local frame (translated + rotated)
//   drawUnder(ctx, inst, S) - optional, drawn beneath everything (fields)
//
// Tunables come from CONFIG.components[id] so rebalancing rarely means
// opening this file.

import { CONFIG } from '../gameConfig.js';
import { hitTestPosed, shapeOf } from './shapes.js';
import { teamHex } from './objects.js';
import { objPos, objPush } from '../sim/objref.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;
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

const FAMILY_FILL = { flow: R.tool, income: R.income, defense: R.danger };
export const FAMILIES = [
  { key: 'flow', label: 'Flow' },
  { key: 'income', label: 'Income' },
  { key: 'defense', label: 'Defense' },
];

export function registerComponentType(def) {
  if (!def.id) throw new Error('component type needs an id');
  const full = {
    rotatable: true,
    family: 'flow',
    cost: 10,
    tiers: [{ label: 'Stock', cost: 0, set: {} }],
    defaults: {},
    stroke: null,
    friction: 0.4,
    restitution: 0.2,
    ...def,
  };
  full.fill ??= FAMILY_FILL[full.family] ?? R.tool;
  // tier 0 is the built state: its values are the defaults
  full.defaults = { ...full.defaults, ...full.tiers[0].set, tier: 0 };
  if (!full.hitTest) {
    if (!full.shape) throw new Error(`component "${full.id}" has no shape and no hitTest`);
    full.hitTest = (inst, wx, wy) => hitTestPosed(full.shape, geomFor(full, inst), bodyPoseOf(full, inst), wx, wy, 0.12);
  }
  COMPONENT_TYPES[full.id] = full;
  return full;
}

export function geomFor(def, inst) {
  return def.geomOf ? def.geomOf(inst) : def.geom;
}
export function bodyPoseOf(def, inst) {
  return def.bodyPose ? def.bodyPose(inst) : inst;
}
export function listComponentTypes() {
  return Object.values(COMPONENT_TYPES);
}

// Fresh instance at a pose. Instances are plain data: the sim layer wraps
// them with bodies/colliders; the registry never holds Rapier handles.
export function createInstance(kind, x, y, angle) {
  const def = COMPONENT_TYPES[kind];
  if (!def) throw new Error(`unknown component "${kind}"`);
  const inst = { ...structuredClone(def.defaults), x, y };
  inst.angle = angle ?? inst.angle ?? 0;
  return inst;
}

// ---- tiers -----------------------------------------------------------------
export const tierOf = (def, inst) => def.tiers[inst.tier ?? 0];
export const nextTier = (def, inst) => def.tiers[(inst.tier ?? 0) + 1] ?? null;
export function applyTier(def, inst, t) {
  inst.tier = t;
  Object.assign(inst, def.tiers[t].set);
}
// the instance fields some tier writes: the inspector shows them, but the
// player does not pick them
export function tieredKeys(def) {
  const s = new Set();
  for (const t of def.tiers) for (const k in t.set) s.add(k);
  return s;
}

// A grade setting: a number picked from a few named steps.
export function grade(key, label, steps, note) {
  return { key, label, type: 'grade', options: steps.map(([l, value]) => ({ label: l, value })), ...(note ? { note } : {}) };
}
export function gradesOf(def) {
  const out = {};
  for (const s of def.settings ?? []) if (s.type === 'grade') out[s.key] = s.options.map((o) => o.value);
  return out;
}

// A tier list from one field's steps: [[label, value, cost], ...]
const tiersOf = (key, steps) => steps.map(([label, value, cost]) => ({ label, cost: cost ?? 0, set: { [key]: value } }));

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------
const affectsOptions = [
  { value: 'all', label: 'Both teams' },
  ...CONFIG.teams.map((t) => ({ value: t.key, label: `${t.plural} only` })),
];
const affects = (inst, obj) => inst.affects === 'all' || obj.type.sortKey === inst.affects;
const affectsSetting = (label = 'Affects') => ({ key: 'affects', label, type: 'select', options: affectsOptions });
const fieldFill = (inst) => (inst.affects === 'all' ? R.toolField : hexAlpha(teamHex[inst.affects] || '#ffffff', 0.09));
// a small dot in the team colour when a piece is set to one team
function teamDot(ctx, inst, S, r = 0.12) {
  if (inst.affects === 'all') return;
  ctx.fillStyle = teamHex[inst.affects] || '#fff';
  ctx.beginPath(); ctx.arc(0, 0, r * S, 0, TAU); ctx.fill();
}
export const EIGHTHS = [-135, -90, -45, 0, 45, 90, 135, 180].map((d) => [`${d}°`, (d / 45) * (Math.PI / 4)]);
const pegHit = (r) => (inst, wx, wy) => Math.hypot(wx - inst.x, wy - inst.y) <= r;

// ===========================================================================
// Flow: pieces that move balls
// ===========================================================================

// ---- bumper ----------------------------------------------------------------
const BU = CONFIG.components.bumper;
const bumperHits = new WeakMap();   // inst -> Map(objId -> time of last kick)
registerComponentType({
  id: 'bumper',
  label: 'Bumper',
  family: 'flow',
  cost: 12,
  description: 'A round pad that kicks whatever touches it.',
  howItWorks: 'Solid and springy. A ball of the team it is set to gets a sharp shove straight away from the centre '
    + 'the moment it touches; the other team just bounces off like it would off a fat peg. Upgrade it to kick harder.',
  shape: 'circle',
  geom: { radius: BU.radius },
  rotatable: false,
  friction: BU.friction,
  restitution: BU.restitution,
  defaults: { affects: 'all', flash: 0 },
  tiers: tiersOf('kick', [['Stock', BU.kick], ['Hard', 8, 15], ['Brutal', 14, 25]]),
  settings: [affectsSetting('Kicks')],
  reset(inst) { bumperHits.delete(inst); inst.flash = 0; },

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 4);
    let hits = bumperHits.get(inst);
    if (!hits) { hits = new Map(); bumperHits.set(inst, hits); }
    for (const obj of sim.objects) {
      if (!affects(inst, obj)) continue;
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
    ctx.fillStyle = R.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, TAU); ctx.fill();
    teamDot(ctx, inst, S, 0.13);
  },
});

// ---- puffer ----------------------------------------------------------------
const PUF = CONFIG.components.puffer;
registerComponentType({
  id: 'puffer',
  label: 'Puffer',
  family: 'flow',
  cost: 12,
  description: 'Blows nearby balls the way it faces.',
  howItWorks: 'Sits on its peg and pushes anything inside its cone away from the nozzle, hardest up close and fading '
    + 'to nothing at the edge of its range. Set it to one team to sort: blow the enemies toward the spikes and let the '
    + 'good guys fall straight through. Upgrade it to blow harder.',
  // no shape: it occupies no physical space, the peg stays under it
  defaults: { range: PUF.range, coneHalfAngle: PUF.coneHalfAngle, affects: 'all' },
  tiers: tiersOf('strength', [['Stock', PUF.strength], ['Strong', 60, 15], ['Gale', 100, 25]]),
  settings: [
    affectsSetting(),
    grade('range', 'Range', [['Short', 2], ['Stock', PUF.range], ['Long', 4.5]], 'pegs'),
    grade('coneHalfAngle', 'Cone', [['Narrow', Math.PI / 12], ['Stock', PUF.coneHalfAngle], ['Wide', Math.PI / 3]]),
  ],
  hitTest: pegHit(PUF.hitRadius),

  tick(inst, sim) {
    const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle);
    const cosLimit = Math.cos(inst.coneHalfAngle);
    for (const obj of sim.objects) {
      if (!affects(inst, obj)) continue;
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
    ctx.fillStyle = fieldFill(inst);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r, -inst.coneHalfAngle, inst.coneHalfAngle); ctx.closePath(); ctx.fill();
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = R.toolDim;
    ctx.beginPath();
    ctx.moveTo(0.12 * S, -0.13 * S); ctx.lineTo(0.48 * S, -0.2 * S); ctx.lineTo(0.48 * S, 0.2 * S); ctx.lineTo(0.12 * S, 0.13 * S);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.28 * S, 0, TAU); ctx.fill();
    teamDot(ctx, inst, S, 0.13);
  },
});

// ---- spinner ---------------------------------------------------------------
const SPN = CONFIG.components.spinner;
const barGeom = (halfHeight) => (inst) => ({ halfWidth: inst.length / 2, halfHeight });
registerComponentType({
  id: 'spinner',
  label: 'Spinner',
  family: 'flow',
  cost: 18,
  description: 'A bar that turns on its own.',
  howItWorks: 'Rotates steadily about its peg and never stops. Balls that land on it get carried round and flung off; '
    + 'a jam stalls it until it clears. Its length is how far it sweeps into the pegs around it. Upgrade it to spin faster.',
  shape: 'box',
  geom: { halfWidth: SPN.length / 2, halfHeight: SPN.halfHeight },
  geomOf: barGeom(SPN.halfHeight),
  rotatable: false,
  defaults: { length: SPN.length, dir: 'cw' },
  tiers: tiersOf('spin', [['Stock', SPN.spin], ['Fast', Math.PI * 2, 15], ['Whirl', Math.PI * 3.2, 25]]),
  settings: [
    { key: 'dir', label: 'Turns', type: 'select', options: [{ value: 'cw', label: 'Clockwise' }, { value: 'ccw', label: 'Anticlockwise' }] },
    grade('length', 'Length', [['Short', 1], ['Stock', SPN.length], ['Long', 3]], 'pegs'),
  ],
  friction: SPN.friction,
  restitution: SPN.restitution,
  motor: {
    strength: SPN.motorStrength,
    drive: (inst) => inst.spin * (inst.dir === 'ccw' ? -1 : 1),
    settle(inst, angle) { inst.angle = wrapAngle(angle); },
  },
  reset(inst) { inst.angle = 0; },

  draw(ctx, inst, S) {
    shapeOf('box').path(ctx, barGeom(SPN.halfHeight)(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.fillStyle = R.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, SPN.halfHeight * 1.6 * S, 0, TAU); ctx.fill();
  },
});

// ---- gate ------------------------------------------------------------------
// One arm hanging from the peg. It swings between two positions: the dim
// mark is where it rests, the coloured mark is where it goes when its
// trigger team holds a strict majority of what is inside its trigger area
// (a sector about the pivot, default: the half-circle above it).
//   gate mode   - latches: once open it stays open until no trigger-team
//                 ball is left in the area.
//   paddle mode - swings out and straight back, then waits out a cooldown.
const GT = CONFIG.components.gate;
const gateState = new WeakMap();   // inst -> { active, phase, coolUntil, set }
const gateStateOf = (inst) => {
  let st = gateState.get(inst);
  if (!st) { st = { active: false, phase: 'idle', coolUntil: -1, set: inst.flap }; gateState.set(inst, st); }
  return st;
};
const gateGeom = (inst) => ({ halfWidth: inst.length / 2, halfHeight: GT.halfHeight, cx: inst.length / 2 });
const swingFor = (inst, active) => (active ? inst.open : inst.rest);
const gatePose = (inst) => ({ x: inst.x, y: inst.y, angle: inst.angle + inst.flap, length: inst.length });
const relAngle = (inst, x, y) => wrapAngle(Math.atan2(y - inst.y, x - inst.x) - inst.angle);
const MARK_OUT = 0.4;
registerComponentType({
  id: 'gate',
  label: 'Gate',
  family: 'flow',
  cost: 20,
  description: 'A hinged arm that swings aside when a team comes near.',
  howItWorks: 'Hangs from its peg and swings between the two marks. It rests at the dim mark; when the team it watches for '
    + 'is the majority of what is inside its trigger area, it swings to the other mark. As a gate it stays there until '
    + 'the area has cleared; as a paddle it swings straight back and then has to reset. Anything that jams it stalls it. '
    + 'Upgrade it to swing faster.',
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
    drive(inst, dt) {
      const err = wrapAngle(gateStateOf(inst).set - inst.flap), vmax = inst.swingSpeed * GT.motorCatchup;
      return Math.max(-vmax, Math.min(vmax, err / dt));
    },
    settle(inst, angle) { inst.flap = wrapAngle(angle - inst.angle); },
  },
  defaults: { angle: Math.PI / 2, flap: GT.rest, length: GT.length, rest: GT.rest, open: GT.open,
    affects: 'enemy', range: GT.range, arc: GT.arc, arcDir: GT.arcDir, mode: 'gate', cooldown: GT.cooldown, ready: 1 },
  tiers: tiersOf('swingSpeed', [['Stock', GT.swingSpeed], ['Quick', Math.PI * 4, 12], ['Snap', Math.PI * 6, 20]]),
  settings: [
    affectsSetting('Watches for'),
    { key: 'mode', label: 'Acts as', type: 'select', options: [{ value: 'gate', label: 'Gate · holds until clear' }, { value: 'paddle', label: 'Paddle · swings and returns' }] },
    grade('rest', 'Rest position', EIGHTHS),
    grade('open', 'Open position', EIGHTHS),
    grade('range', 'Trigger range', [['Short', 1.5], ['Stock', GT.range], ['Long', 5]], 'pegs'),
    grade('arc', 'Trigger arc', [['Quarter', Math.PI / 2], ['Half', Math.PI], ['All round', Math.PI * 2]]),
    grade('arcDir', 'Trigger side', EIGHTHS),
    grade('length', 'Length', [['Short', 1], ['Stock', GT.length], ['Long', 2]], 'pegs'),
  ],
  hitTest(inst, wx, wy) {
    if (Math.hypot(wx - inst.x, wy - inst.y) <= GT.pivotRadius + 0.12) return true;
    return hitTestPosed('box', gateGeom(inst), gatePose(inst), wx, wy, 0.12);
  },
  reset(inst) { gateState.delete(inst); inst.flap = inst.rest; inst.ready = 1; },

  tick(inst, sim) {
    const st = gateStateOf(inst);
    let mine = 0, others = 0;
    const half = inst.arc / 2;
    for (const obj of sim.objects) {
      const t = objPos(obj);
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > inst.range) continue;
      if (half < Math.PI) {
        let a = relAngle(inst, t.x, t.y) - Math.PI - inst.arcDir;
        while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU;
        if (Math.abs(a) > half) continue;
      }
      if (affects(inst, obj)) mine++; else others++;
    }
    const trigger = mine > 0 && mine > others;
    const atTarget = (a) => Math.abs(wrapAngle(swingFor(inst, a) - st.set)) < 1e-4;
    if (inst.mode === 'gate') {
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
    const step = inst.swingSpeed * sim.dt;
    const diff = wrapAngle(swingFor(inst, st.active) - st.set);
    st.set = wrapAngle(st.set + (Math.abs(diff) <= step ? diff : Math.sign(diff) * step));
  },

  drawUnder(ctx, inst, S) {
    const half = Math.min(Math.PI, inst.arc / 2), r = inst.range * S, c = Math.PI + inst.arcDir;
    ctx.fillStyle = fieldFill(inst);
    ctx.globalAlpha = 0.35 + 0.65 * inst.ready;
    ctx.beginPath();
    if (half >= Math.PI) ctx.arc(0, 0, r, 0, TAU);
    else { ctx.moveTo(0, 0); ctx.arc(0, 0, r, c - half, c + half); ctx.closePath(); }
    ctx.fill();
    ctx.globalAlpha = 1;
  },

  draw(ctx, inst, S) {
    const r = (inst.length + MARK_OUT) * S;
    for (const [a, hex] of [[inst.open, teamHex[inst.affects] || R.tool], [inst.rest, R.toolDim]]) {
      ctx.fillStyle = hex;
      ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 0.07 * S, 0, TAU); ctx.fill();
    }
    ctx.save(); ctx.rotate(inst.flap);
    shapeOf('box').path(ctx, gateGeom(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.restore();
    ctx.fillStyle = R.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, GT.pivotRadius * S, 0, TAU); ctx.fill();
  },
});

// ---- kicker ----------------------------------------------------------------
const KK = CONFIG.components.kicker;
const kickerState = new WeakMap();   // inst -> { phase: 'ready'|'out'|'back'|'cool', t }
const kickerGeom = (inst) => ({ halfWidth: KK.thickness / 2, halfHeight: inst.length / 2 });
registerComponentType({
  id: 'kicker',
  label: 'Kicker',
  family: 'flow',
  cost: 22,
  description: 'A paddle that snaps out and hits what comes in front of it.',
  howItWorks: 'The paddle is solid. When the edge of a ball it is set to hit crosses into the zone in front of the face, '
    + 'the paddle drives forward and knocks it away, along with anything else in the way, then draws back and resets. '
    + 'Upgrade it to strike harder.',
  shape: 'box',
  geom: { halfWidth: KK.thickness / 2, halfHeight: KK.length / 2 },
  geomOf: kickerGeom,
  bodyPose: (inst) => ({ x: inst.x + Math.cos(inst.angle) * inst.offset, y: inst.y + Math.sin(inst.angle) * inst.offset, angle: inst.angle }),
  friction: KK.friction,
  restitution: KK.restitution,
  defaults: { affects: 'all', stroke: KK.stroke, triggerDepth: KK.triggerDepth, cooldown: KK.cooldown, length: KK.length, offset: KK.rest, ready: 1 },
  tiers: tiersOf('speed', [['Stock', KK.speed], ['Hard', 24, 15], ['Cannon', 34, 25]]),
  settings: [
    affectsSetting('Fires at'),
    grade('triggerDepth', 'Trigger zone', [['Close', 0.3], ['Stock', KK.triggerDepth], ['Far', 1.2]], 'pegs'),
    grade('cooldown', 'Reset', [['Quick', 0.3], ['Stock', KK.cooldown], ['Slow', 2.5]], 's'),
    grade('length', 'Paddle', [['Short', 0.6], ['Stock', KK.length], ['Long', 1.6]], 'pegs'),
  ],
  hitTest(inst, wx, wy) {
    if (Math.hypot(wx - inst.x, wy - inst.y) <= KK.hitRadius) return true;
    return hitTestPosed('box', kickerGeom(inst), this.bodyPose(inst), wx, wy, 0.12);
  },
  reset(inst) { kickerState.delete(inst); inst.offset = KK.rest; inst.ready = 1; },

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
    const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle);
    const face = rest + KK.thickness / 2;
    for (const obj of sim.objects) {
      if (!affects(inst, obj)) continue;
      const t = objPos(obj);
      const dx = t.x - inst.x, dy = t.y - inst.y;
      const along = dx * fx + dy * fy - face;
      const lateral = -dx * fy + dy * fx;
      const r = shapeOf(obj.type.shape).boundingRadius(obj.type.geom);
      if (along - r > inst.triggerDepth || along + r < 0) continue;
      if (Math.abs(lateral) > inst.length / 2 + r) continue;
      st.phase = 'out'; st.t = 0;
      sim.burst(inst.x + fx * face, inst.y + fy * face, this.fill, 4);
      break;
    }
  },

  drawUnder(ctx, inst, S) {
    const x0 = (KK.rest + KK.thickness / 2) * S, d = inst.triggerDepth * S, h = inst.length / 2 * S;
    ctx.fillStyle = fieldFill(inst);
    ctx.globalAlpha = 0.35 + 0.65 * inst.ready;
    ctx.fillRect(x0, -h, d, h * 2);
    ctx.fillStyle = inst.affects === 'all' ? R.toolDim : (teamHex[inst.affects] || '#fff');
    ctx.globalAlpha = 0.25 + 0.5 * inst.ready;
    ctx.fillRect(x0 + d - 1, -h, 2, h * 2);
    ctx.globalAlpha = 1;
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = R.toolDim;
    ctx.fillRect(0, -0.06 * S, inst.offset * S, 0.12 * S);
    ctx.save(); ctx.translate(inst.offset * S, 0);
    shapeOf('box').path(ctx, kickerGeom(inst), S);
    ctx.fillStyle = this.fill; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, 0.26 * S, 0, TAU); ctx.fill();
    teamDot(ctx, inst, S);
  },
});

// ---- magnet ----------------------------------------------------------------
const MG = CONFIG.components.magnet;
registerComponentType({
  id: 'magnet',
  label: 'Magnet',
  family: 'flow',
  cost: 18,
  description: 'Pulls one team toward it. Or pushes.',
  howItWorks: 'A pull straight toward its peg, strongest up close and gone at the edge of its range, on the team it is set '
    + 'to. It has no direction at all: it drags passing balls off their line, holds a slow one against the pegs, or, set '
    + 'to push, keeps a bubble of space clear. Upgrade it for a stronger pull.',
  rotatable: false,
  defaults: { range: MG.range, affects: 'enemy', mode: 'pull' },
  tiers: tiersOf('strength', [['Stock', MG.strength], ['Strong', 60, 15], ['Fierce', 100, 25]]),
  settings: [
    affectsSetting(),
    { key: 'mode', label: 'Mode', type: 'select', options: [{ value: 'pull', label: 'Pull' }, { value: 'push', label: 'Push' }] },
    grade('range', 'Range', [['Short', 2], ['Stock', MG.range], ['Long', 5]], 'pegs'),
  ],
  hitTest: pegHit(MG.hitRadius),

  tick(inst, sim) {
    const sign = inst.mode === 'push' ? -1 : 1;
    for (const obj of sim.objects) {
      if (!affects(inst, obj)) continue;
      const p = objPos(obj);
      const dx = inst.x - p.x, dy = inst.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3 || dist > inst.range) continue;
      const mag = sign * inst.strength * (1 - dist / inst.range) * sim.dt;
      objPush(obj, (dx / dist) * mag, (dy / dist) * mag);
    }
  },

  drawUnder(ctx, inst, S) {
    ctx.fillStyle = fieldFill(inst);
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.fill();
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.2 * S, 0, TAU); ctx.fill();
    ctx.strokeStyle = R.toolDim; ctx.lineWidth = Math.max(1, 0.05 * S);
    const pull = inst.mode !== 'push';
    for (let i = 0; i < 4; i++) {
      ctx.save(); ctx.rotate((i * TAU) / 4);
      const near = 0.28 * S, far = 0.46 * S, tip = pull ? near : far, tail = pull ? far : near;
      const b = tail > tip ? 0.07 * S : -0.07 * S;
      ctx.beginPath(); ctx.moveTo(tail, 0); ctx.lineTo(tip, 0);
      ctx.moveTo(tip, 0); ctx.lineTo(tip + b, -0.06 * S); ctx.moveTo(tip, 0); ctx.lineTo(tip + b, 0.06 * S);
      ctx.stroke(); ctx.restore();
    }
    teamDot(ctx, inst, S, 0.09);
  },
});

// ---- portal ----------------------------------------------------------------
const PO = CONFIG.components.portal;
const portalLock = new Map();   // body handle -> time until which it ignores portals
registerComponentType({
  id: 'portal',
  label: 'Portal',
  family: 'flow',
  cost: 35,
  description: 'Two rings. In one, out the other.',
  howItWorks: 'A ball of the team it is set to that enters the bright ring reappears at the dim ring, still moving the '
    + 'same way. Select the portal and drag the dim ring onto whichever peg you want the exit on. Upgrade it to fling '
    + 'balls out faster.',
  rotatable: false,
  defaults: { dx: PO.exit.dx, dy: PO.exit.dy, affects: 'all' },
  tiers: tiersOf('boost', [['Same speed', PO.boost], ['Faster', 1.5, 15], ['Double', 2, 25]]),
  settings: [affectsSetting()],
  hitTest: pegHit(PO.radius),
  handles: [
    { get: (inst) => ({ x: inst.x + inst.dx, y: inst.y + inst.dy }), set: (inst, x, y) => { inst.dx = x - inst.x; inst.dy = y - inst.y; } },
  ],

  tick(inst, sim) {
    for (const obj of sim.objects) {
      if (!affects(inst, obj)) continue;
      const t = objPos(obj);
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > PO.radius) continue;
      const until = portalLock.get(obj.body.handle);
      if (until !== undefined && sim.time < until) continue;
      portalLock.set(obj.body.handle, sim.time + PO.cooldown);
      const ex = inst.x + inst.dx, ey = inst.y + inst.dy;
      const v = obj.body.linvel();
      obj.body.setTranslation({ x: ex, y: ey }, true);
      obj.body.setLinvel({ x: v.x * inst.boost, y: v.y * inst.boost }, true);
      obj.prev.x = ex; obj.prev.y = ey;
      sim.burst(inst.x, inst.y, this.fill, 4);
      sim.burst(ex, ey, this.fill, 4);
    }
    if (portalLock.size > 256) for (const [h, t] of portalLock) if (sim.time > t) portalLock.delete(h);
  },

  drawUnder(ctx, inst, S) {
    ctx.strokeStyle = R.toolField; ctx.lineWidth = Math.max(1, 0.06 * S);
    ctx.setLineDash([0.25 * S, 0.25 * S]);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(inst.dx * S, inst.dy * S); ctx.stroke();
    ctx.setLineDash([]);
  },

  draw(ctx, inst, S) {
    const r = PO.radius * S, w = Math.max(2, 0.1 * S);
    ctx.lineWidth = w;
    ctx.strokeStyle = inst.affects === 'all' ? this.fill : teamHex[inst.affects];
    ctx.beginPath(); ctx.arc(0, 0, r - w / 2, 0, TAU); ctx.stroke();
    ctx.strokeStyle = R.toolDim;
    ctx.beginPath(); ctx.arc(inst.dx * S, inst.dy * S, r - w / 2, 0, TAU); ctx.stroke();
  },
});

// ===========================================================================
// Income: pieces that make coins
// ===========================================================================

// ---- mint ------------------------------------------------------------------
const MN = CONFIG.components.mint;
const mintHits = new WeakMap();   // inst -> Map(objId -> time of last payout)
registerComponentType({
  id: 'mint',
  label: 'Mint',
  family: 'income',
  cost: 30,
  description: 'Pays out every time a good guy touches it.',
  howItWorks: 'A fat, springy peg that coins a good guy on contact — the same ball again only after a moment, so a ball '
    + 'rattling against it pays a few times, not fifty. Enemies just bounce off. Put it where the good guys pile up '
    + 'and upgrade it for a bigger payout.',
  shape: 'circle',
  geom: { radius: MN.radius },
  rotatable: false,
  friction: MN.friction,
  restitution: MN.restitution,
  defaults: { flash: 0 },
  tiers: tiersOf('payout', [['Stock', MN.payout], ['Silver', 4, 30], ['Gold', 7, 45]]),
  reset(inst) { mintHits.delete(inst); inst.flash = 0; },

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 4);
    let hits = mintHits.get(inst);
    if (!hits) { hits = new Map(); mintHits.set(inst, hits); }
    for (const obj of sim.objects) {
      if (obj.type.hostile) continue;
      const t = objPos(obj);
      const dist = Math.hypot(t.x - inst.x, t.y - inst.y);
      if (dist > MN.radius + shapeOf(obj.type.shape).boundingRadius(obj.type.geom) + 0.05) continue;
      const last = hits.get(obj.id);
      if (last !== undefined && sim.time - last < MN.cooldown) continue;
      hits.set(obj.id, sim.time);
      sim.pay(inst.payout, inst.x, inst.y - 0.5);
      inst.flash = 1;
    }
    if (hits.size > 64) for (const [id, t] of hits) if (sim.time - t > 3) hits.delete(id);
  },

  draw(ctx, inst, S) {
    const r = MN.radius * S;
    ctx.fillStyle = inst.flash > 0 ? mixHex(this.fill, '#ffffff', inst.flash * 0.6) : this.fill;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.fillStyle = R.coin;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, TAU); ctx.fill();
  },
});

// ===========================================================================
// Defense: pieces that hurt enemies
// ===========================================================================

// ---- zapper ----------------------------------------------------------------
const ZP = CONFIG.components.zapper;
registerComponentType({
  id: 'zapper',
  label: 'Zapper',
  family: 'defense',
  cost: 40,
  description: 'Wears down every enemy inside its ring.',
  howItWorks: 'Not solid: the peg stays under it. Every enemy inside its ring takes steady damage for as long as it is '
    + 'there, so it is at its best over a spot where enemies dawdle — under a magnet, say, or in a bumper pocket. Good '
    + 'guys are not touched. Upgrade it for a wider ring and faster zapping.',
  rotatable: false,
  defaults: { zapping: 0 },
  tiers: [
    { label: 'Stock', cost: 0, set: { dps: ZP.dps, range: ZP.range } },
    { label: 'Hot', cost: 30, set: { dps: 2.4, range: 2.6 } },
    { label: 'Lethal', cost: 45, set: { dps: 4, range: 3 } },
  ],
  hitTest: pegHit(ZP.hitRadius),
  reset(inst) { inst.zapping = 0; },

  tick(inst, sim) {
    let n = 0;
    for (const obj of sim.objects) {
      if (!obj.type.hostile) continue;
      const t = objPos(obj);
      if (Math.hypot(t.x - inst.x, t.y - inst.y) > inst.range) continue;
      n++;
      sim.hurt(obj, inst.dps * sim.dt);
    }
    inst.zapping = n;     // visual: the core lights while it is working
  },

  drawUnder(ctx, inst, S) {
    ctx.fillStyle = hexAlpha(this.fill, 0.07);
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.fill();
    ctx.strokeStyle = hexAlpha(this.fill, 0.25); ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.22 * S, 0, TAU); ctx.fill();
    ctx.strokeStyle = R.toolDim; ctx.lineWidth = Math.max(1, 0.05 * S);
    for (let i = 0; i < 3; i++) {    // three prongs
      ctx.save(); ctx.rotate((i * TAU) / 3 - Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0.22 * S, 0); ctx.lineTo(0.42 * S, 0); ctx.stroke();
      ctx.restore();
    }
    if (inst.zapping) {                // a live core while it is working
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(0, 0, 0.09 * S, 0, TAU); ctx.fill();
    }
  },
});

// ---- spike -----------------------------------------------------------------
const SK = CONFIG.components.spike;
const spikeHits = new WeakMap();   // inst -> Map(objId -> time of last hit)
registerComponentType({
  id: 'spike',
  label: 'Spike',
  family: 'defense',
  cost: 25,
  description: 'A spiked peg. Enemies that touch it get hurt.',
  howItWorks: 'Solid and grabby: balls tend to stop on it rather than bounce. An enemy is hurt every time it touches, '
    + 'so one that rolls along a row of spikes is in trouble. Good guys are not hurt. Upgrade it to hit harder.',
  shape: 'circle',
  geom: { radius: SK.radius },
  rotatable: false,
  friction: SK.friction,
  restitution: SK.restitution,
  defaults: { flash: 0 },
  tiers: tiersOf('damage', [['Stock', SK.damage], ['Sharp', 2, 20], ['Vicious', 3, 30]]),
  reset(inst) { spikeHits.delete(inst); inst.flash = 0; },

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 4);
    let hits = spikeHits.get(inst);
    if (!hits) { hits = new Map(); spikeHits.set(inst, hits); }
    for (const obj of sim.objects) {
      if (!obj.type.hostile) continue;
      const t = objPos(obj);
      const dist = Math.hypot(t.x - inst.x, t.y - inst.y);
      if (dist > SK.radius + shapeOf(obj.type.shape).boundingRadius(obj.type.geom) + 0.08) continue;
      const last = hits.get(obj.id);
      if (last !== undefined && sim.time - last < SK.cooldown) continue;
      hits.set(obj.id, sim.time);
      sim.hurt(obj, inst.damage);
      inst.flash = 1;
    }
    if (hits.size > 64) for (const [id, t] of hits) if (sim.time - t > 2) hits.delete(id);
  },

  draw(ctx, inst, S) {
    const r = SK.radius * S;
    ctx.fillStyle = inst.flash > 0 ? mixHex(this.fill, '#ffffff', inst.flash * 0.6) : this.fill;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {      // an eight-point star
      const a = (i / 8) * TAU, b = a + TAU / 16;
      ctx.lineTo(Math.cos(a) * r * 1.35, Math.sin(a) * r * 1.35);
      ctx.lineTo(Math.cos(b) * r * 0.75, Math.sin(b) * r * 0.75);
    }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = R.toolDim;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.4, 0, TAU); ctx.fill();
  },
});
