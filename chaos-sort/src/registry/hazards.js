// More level pieces, registered into the same table as the ones in
// components.js. Where those are mostly static furniture, these move, grab,
// carry, break or destroy. They all act on "objects" — dropped shapes and,
// while playing, the ship's parts alike — through the helpers in
// sim/objref.js, so none of them can tell a wheel from a circle.
//
// The three ways a piece can be physical, all already in the engine:
//   kinematic  the default. Its body is teleported to bodyPose(inst) every
//              step, so animating inst is all a crusher or a moving
//              platform needs. Kinematic bodies have infinite mass: what
//              they pinch gets thrown. For a hazard that is the point.
//   motor      a hinged dynamic body driven by a velocity motor (the saw).
//   free hinge motor.gravity with strength 0: a hinged body that just
//              swings under its own weight (the pendulum).
// A type with solid(inst) can stop being solid without losing its body —
// that is how a pane of glass shatters and comes back.
import { CONFIG } from '../gameConfig.js';
import { registerComponentType } from './components.js';
import { shapeOf } from './shapes.js';
import { CELL, isDiagonal } from '../grid.js';
import { OBJECT_TYPES } from './objects.js';
import { objPos, objVel, objPush } from '../sim/objref.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const radiusOf = (obj) => shapeOf(obj.type.shape).boundingRadius(obj.type.geom);
const colorHex = Object.fromEntries(CONFIG.colors.map((c) => [c.key, c.hex]));

function hexAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// An object's position in a tile's own frame: `along` its facing, `across`
// it (negative = the side the tile faces "up" toward when flat).
function local(inst, p) {
  const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle);
  const dx = p.x - inst.x, dy = p.y - inst.y;
  return { along: dx * fx + dy * fy, across: -dx * fy + dy * fx, fx, fy };
}

// A bar centred in its cell that fills it flat and runs corner to corner on
// a diagonal, so a run of them chains into a slope. These are mechanisms
// rather than structure, which is why they sit at the middle of the cell
// and turn in eight directions, where the block/slab/ramp tileset sits on
// the cell edges and turns in four.
const barGeom = (halfHeight) => (inst) => ({ halfWidth: (isDiagonal(inst.angle) ? CELL * Math.SQRT2 : CELL) / 2, halfHeight });

// ---- conveyor --------------------------------------------------------------
const CV = CONFIG.components.conveyor;
registerComponentType({
  id: 'conveyor',
  label: 'Conveyor',
  description: 'A belt that carries whatever rides on it.',
  howItWorks: 'Anything resting on the belt is dragged toward the speed the belt is running at — not thrown, '
    + 'dragged, so a heavy machine crawls where a loose shape shoots off the end. A negative speed runs it the '
    + 'other way. Turn it on a diagonal for an escalator.',
  shape: 'box',
  geom: { halfWidth: CELL / 2, halfHeight: CV.halfHeight },
  geomOf: barGeom(CV.halfHeight),
  friction: CV.friction,
  restitution: CV.restitution,
  defaults: { speed: CV.speed, phase: 0 },
  settings: [
    { key: 'speed', label: 'Belt speed', type: 'number', min: -CV.maxSpeed, max: CV.maxSpeed, step: 0.5, unit: ' m/s' },
  ],

  tick(inst, sim) {
    inst.phase = (inst.phase + inst.speed * sim.dt) % 1;
    const half = shapeOf('box').boundingRadius(barGeom(CV.halfHeight)(inst));
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj), r = radiusOf(obj);
      const l = local(inst, p);
      if (Math.abs(l.along) > half + r) continue;
      if (l.across > -CV.halfHeight * 0.5 || l.across < -(CV.halfHeight + CV.reach + r)) continue;   // not riding on top
      const v = objVel(obj);
      const slip = inst.speed - (v.x * l.fx + v.y * l.fy);
      const mag = clamp(slip, -3, 3) * CV.grab * sim.dt;
      objPush(obj, l.fx * mag, l.fy * mag);
    }
  },

  draw(ctx, inst, S) {
    const g = barGeom(CV.halfHeight)(inst), w = g.halfWidth * S, h = g.halfHeight * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, h * 0.6); ctx.fill();
    ctx.fillStyle = R.toolDim;                                   // rollers, marching with the belt
    const step = 0.34 * S, off = ((inst.phase % 1) + 1) % 1;
    for (let x = -w + off * step; x < w - step * 0.2; x += step) {
      ctx.beginPath(); ctx.arc(x, 0, h * 0.45, 0, TAU); ctx.fill();
    }
  },
});

// ---- booster pad -----------------------------------------------------------
const BS = CONFIG.components.booster;
const boostHits = new WeakMap();   // inst -> Map(obj id -> time)
registerComponentType({
  id: 'booster',
  label: 'Booster',
  description: 'A pad that launches whatever lands on it, the way it faces.',
  howItWorks: 'A flat plate with a zone in front of its face. Anything that enters the zone gets one hard shove '
    + 'along the facing — the same shove whatever it weighs, so a light shape flies and a heavy machine hops. '
    + 'The same object cannot be launched again until it has left and come back.',
  shape: 'box',
  geom: { halfWidth: BS.halfHeight, halfHeight: CELL / 2 },
  iconAngle: -Math.PI / 2,
  defaults: { angle: 3 * Math.PI / 2, kick: BS.kick, flash: 0 },
  friction: BS.friction,
  restitution: BS.restitution,
  settings: [
    { key: 'kick', label: 'Kick', type: 'number', min: 1, max: BS.maxKick, step: 1, unit: ' N·s' },
  ],

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 4);
    let hits = boostHits.get(inst);
    if (!hits) { hits = new Map(); boostHits.set(inst, hits); }
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj), r = radiusOf(obj), l = local(inst, p);
      if (Math.abs(l.across) > CELL / 2 + r) continue;
      const inZone = l.along - r < BS.halfHeight + BS.reach && l.along + r > 0;
      const last = hits.get(obj.id);
      if (!inZone) { if (last !== undefined) hits.delete(obj.id); continue; }
      if (last !== undefined && sim.time - last < BS.cooldown) continue;
      hits.set(obj.id, sim.time);
      objPush(obj, l.fx * inst.kick, l.fy * inst.kick);
      inst.flash = 1;
      sim.burst(p.x, p.y, this.fill, 5);
    }
  },

  drawUnder(ctx, inst, S) {
    ctx.fillStyle = hexAlpha(R.tool, 0.05 + 0.1 * inst.flash);
    ctx.fillRect(BS.halfHeight * S, -CELL / 2 * S, BS.reach * S, CELL * S);
  },

  draw(ctx, inst, S) {
    const w = BS.halfHeight * S, h = (CELL / 2) * S;
    ctx.fillStyle = inst.flash > 0 ? '#ffffff' : this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, w * 0.5); ctx.fill();
    ctx.strokeStyle = R.toolDim; ctx.lineWidth = Math.max(1.5, 0.07 * S);   // chevrons pointing the way it kicks
    for (let i = 0; i < 2; i++) {
      const x = w + i * 0.22 * S;
      ctx.beginPath(); ctx.moveTo(x, -h * 0.55); ctx.lineTo(x + 0.16 * S, 0); ctx.lineTo(x, h * 0.55); ctx.stroke();
    }
  },
});

// ---- ice -------------------------------------------------------------------
const IC = CONFIG.components.ice;
registerComponentType({
  id: 'ice',
  label: 'Ice',
  description: 'A slab with almost no grip.',
  howItWorks: 'Solid like a plank, but nothing can get a hold on it: wheels spin, shapes keep sliding and a '
    + 'machine that stops steering keeps going. Turn the grip up if you only want it slippery rather than lethal.',
  shape: 'box',
  geom: { halfWidth: CELL / 2, halfHeight: IC.halfHeight },
  geomOf: barGeom(IC.halfHeight),
  merge: true,
  materialOf: (inst) => ({ friction: inst.friction, restitution: IC.restitution }),
  friction: IC.friction,
  restitution: IC.restitution,
  fill: '#bfe4f2',
  defaults: { friction: IC.friction },
  settings: [
    { key: 'friction', label: 'Grip', type: 'number', min: 0, max: IC.maxFriction, step: 0.01 },
  ],

  draw(ctx, inst, S) {
    const g = barGeom(IC.halfHeight)(inst), w = g.halfWidth * S, h = g.halfHeight * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, h * 0.5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';                     // a couple of glints
    ctx.fillRect(-w * 0.6, -h * 0.5, w * 0.5, Math.max(1, 0.04 * S));
    ctx.fillRect(w * 0.1, h * 0.1, w * 0.35, Math.max(1, 0.04 * S));
  },
});

// ---- trampoline ------------------------------------------------------------
const TR = CONFIG.components.trampoline;
registerComponentType({
  id: 'trampoline',
  label: 'Trampoline',
  description: 'A slab that gives back more than it took.',
  howItWorks: 'Its bounce is over 1, which means an object leaves faster than it arrived — drop something on it '
    + 'from a height and it comes back higher. Two facing each other never settle. Turn the bounce down below 1 '
    + 'to make it a plain springy floor.',
  shape: 'box',
  geom: { halfWidth: CELL / 2, halfHeight: TR.halfHeight },
  geomOf: barGeom(TR.halfHeight),
  merge: true,
  materialOf: (inst) => ({ friction: TR.friction, restitution: inst.bounce }),
  friction: TR.friction,
  restitution: TR.bounce,
  defaults: { bounce: TR.bounce },
  settings: [
    { key: 'bounce', label: 'Bounce', type: 'number', min: 0, max: TR.maxBounce, step: 0.05, unit: '×' },
  ],

  draw(ctx, inst, S) {
    const g = barGeom(TR.halfHeight)(inst), w = g.halfWidth * S, h = g.halfHeight * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h * 0.7, w * 2, h * 1.4, h * 0.5); ctx.fill();
    ctx.strokeStyle = R.toolDim; ctx.lineWidth = Math.max(1, 0.05 * S);   // springs under the mat
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      const x = (i / 2.4) * w;
      ctx.moveTo(x, h * 0.6); ctx.lineTo(x + h * 0.5, h * 1.6); ctx.lineTo(x - h * 0.5, h * 2.4);
    }
    ctx.stroke();
  },
});

// ---- tar -------------------------------------------------------------------
const TA = CONFIG.components.tar;
registerComponentType({
  id: 'tar',
  label: 'Tar',
  description: 'A sticky patch. Everything inside it slows down.',
  howItWorks: 'Not solid: things fall straight into it and are dragged back with a force proportional to how fast '
    + 'they are going. Heavy machines plough through it; light shapes stop dead. Widen it to make a whole bog.',
  rotatable: false,
  defaults: { range: TA.range, damping: TA.damping },
  settings: [
    { key: 'damping', label: 'Stickiness', type: 'number', min: 0, max: TA.maxDamping, step: 0.5 },
    { key: 'range', label: 'Size', type: 'number', min: 0.5, max: TA.maxRange, step: 0.25, unit: 'm' },
  ],
  hitTest: (inst, wx, wy) => Math.abs(wx - inst.x) <= inst.range && Math.abs(wy - inst.y) <= inst.range,

  tick(inst, sim) {
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj);
      if (Math.abs(p.x - inst.x) > inst.range || Math.abs(p.y - inst.y) > inst.range) continue;
      const v = objVel(obj);
      objPush(obj, -v.x * inst.damping * sim.dt, -v.y * inst.damping * sim.dt);
    }
  },

  drawUnder(ctx, inst, S) {
    const r = inst.range * S;
    ctx.fillStyle = 'rgba(60,48,40,0.75)';
    ctx.beginPath(); ctx.roundRect(-r, -r, r * 2, r * 2, r * 0.35); ctx.fill();
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = '#3c3028';
    ctx.beginPath(); ctx.arc(0, 0, 0.3 * S, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';                     // one lazy bubble
    ctx.beginPath(); ctx.arc(-0.08 * S, -0.06 * S, 0.09 * S, 0, TAU); ctx.fill();
  },
});

// ---- crusher ---------------------------------------------------------------
// A kinematic block on a cycle: out fast, hold, back slow, hold. Kinematic
// means infinite mass — what it catches against the ground is thrown, which
// is exactly what a crusher is for.
const CR = CONFIG.components.crusher;
const crusherState = new WeakMap();   // inst -> { phase, t }
registerComponentType({
  id: 'crusher',
  label: 'Crusher',
  description: 'A block that slams out and draws back, forever.',
  howItWorks: 'Slams along its facing at its strike speed, waits, retracts slowly, waits again. It does not care '
    + 'what is in the way: it has no give at all, so anything caught between the block and something solid is '
    + 'thrown clear hard. Time a run through it, or use it as a piston to launch things.',
  shape: 'box',
  geom: { halfWidth: CR.halfSize, halfHeight: CR.halfSize },
  bodyPose: (inst) => ({ x: inst.x + Math.cos(inst.angle) * inst.offset, y: inst.y + Math.sin(inst.angle) * inst.offset, angle: inst.angle }),
  fill: R.hazard,
  friction: CR.friction,
  restitution: CR.restitution,
  defaults: { stroke: CR.stroke, speed: CR.speed, dwell: CR.dwell, offset: 0 },
  settings: [
    { key: 'stroke', label: 'Reach', type: 'number', min: 0.5, max: CR.maxStroke, step: 0.5, unit: 'm' },
    { key: 'speed', label: 'Strike speed', type: 'number', min: 1, max: CR.maxSpeed, step: 1, unit: ' m/s' },
    { key: 'dwell', label: 'Pause', type: 'number', min: 0, max: 5, step: 0.1, unit: 's' },
  ],

  tick(inst, sim) {
    let st = crusherState.get(inst);
    if (!st) { st = { phase: 'wait', t: 0 }; crusherState.set(inst, st); }
    st.t += sim.dt;
    if (st.phase === 'wait') {
      if (st.t >= inst.dwell) { st.phase = 'out'; st.t = 0; }
    } else if (st.phase === 'out') {
      inst.offset = Math.min(inst.stroke, inst.offset + inst.speed * sim.dt);
      if (inst.offset >= inst.stroke) { st.phase = 'held'; st.t = 0; }
    } else if (st.phase === 'held') {
      if (st.t >= inst.dwell) { st.phase = 'back'; st.t = 0; }
    } else {
      inst.offset = Math.max(0, inst.offset - CR.retract * sim.dt);
      if (inst.offset <= 0) { st.phase = 'wait'; st.t = 0; }
    }
  },

  drawUnder(ctx, inst, S) {
    ctx.fillStyle = hexAlpha(R.hazard, 0.06);                     // the ground it sweeps
    ctx.fillRect(0, -CR.halfSize * S, (inst.stroke + CR.halfSize) * S, CR.halfSize * 2 * S);
  },

  draw(ctx, inst, S) {
    const h = CR.halfSize * S, o = inst.offset * S;
    ctx.fillStyle = R.hazardDim;
    ctx.fillRect(-h * 0.4, -h * 0.35, o + h * 0.4, h * 0.7);      // the ram
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(o - h, -h, h * 2, h * 2, 0.06 * S); ctx.fill();
    ctx.fillStyle = R.hazardDim;                                  // teeth on the striking face
    for (let i = -1; i <= 1; i++) ctx.fillRect(o + h * 0.55, i * h * 0.55 - h * 0.14, h * 0.4, h * 0.28);
  },
});

// ---- moving platform -------------------------------------------------------
const PF = CONFIG.components.platform;
registerComponentType({
  id: 'platform',
  label: 'Platform',
  description: 'A slab that runs between here and a point you set.',
  howItWorks: 'Select it and drag the dim marker to say where it travels to; it slides back and forth between the '
    + 'two, easing at each end. Things standing on it are carried by friction, so a fast platform will slide a '
    + 'machine off the back of it.',
  shape: 'box',
  geom: { halfWidth: PF.halfWidth, halfHeight: PF.halfHeight },
  bodyPose: (inst) => ({ x: inst.x + inst.dx * inst.u, y: inst.y + inst.dy * inst.u, angle: inst.angle }),
  friction: PF.friction,
  restitution: PF.restitution,
  defaults: { dx: PF.end.dx, dy: PF.end.dy, period: PF.period, u: 0 },
  settings: [
    { key: 'period', label: 'Round trip', type: 'number', min: 0.5, max: PF.maxPeriod, step: 0.5, unit: 's' },
  ],
  handles: [
    { get: (inst) => ({ x: inst.x + inst.dx, y: inst.y + inst.dy }), set: (inst, x, y) => { inst.dx = x - inst.x; inst.dy = y - inst.y; } },
  ],

  tick(inst, sim) {
    inst.u = 0.5 - 0.5 * Math.cos((sim.time / Math.max(0.1, inst.period)) * TAU);
  },

  drawUnder(ctx, inst, S) {
    ctx.strokeStyle = R.toolField; ctx.lineWidth = Math.max(1, 0.06 * S);
    ctx.setLineDash([0.25 * S, 0.25 * S]);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(inst.dx * S, inst.dy * S); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = R.toolField;                                  // the far end
    ctx.beginPath(); ctx.roundRect((inst.dx - PF.halfWidth) * S, (inst.dy - PF.halfHeight) * S, PF.halfWidth * 2 * S, PF.halfHeight * 2 * S, 0.06 * S); ctx.fill();
  },

  draw(ctx, inst, S) {
    const w = PF.halfWidth * S, h = PF.halfHeight * S;
    ctx.save(); ctx.translate(inst.dx * inst.u * S, inst.dy * inst.u * S);
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, h * 0.5); ctx.fill();
    ctx.fillStyle = R.toolDim;
    ctx.fillRect(-w * 0.8, h * 0.2, w * 1.6, h * 0.5);
    ctx.restore();
  },
});

// ---- attractor -------------------------------------------------------------
const AT = CONFIG.components.attractor;
registerComponentType({
  id: 'attractor',
  label: 'Attractor',
  description: 'Pulls everything nearby toward it. Negative strength pushes.',
  howItWorks: 'A pull straight toward the middle of its tile, strongest up close and gone at the edge of its '
    + 'range. Unlike a puffer it has no direction at all: it will hold a pile of shapes in a heap, drag a passing '
    + 'machine off its line, or, set negative, keep a bubble of space clear around itself.',
  rotatable: false,
  defaults: { range: AT.range, strength: AT.strength },
  settings: [
    { key: 'strength', label: 'Pull', type: 'number', min: -120, max: 120, step: 5, unit: ' N' },
    { key: 'range', label: 'Range', type: 'number', min: 0.5, max: AT.maxRange, step: 0.5, unit: 'm' },
  ],
  hitTest: (inst, wx, wy) => Math.hypot(wx - inst.x, wy - inst.y) <= AT.hitRadius,

  tick(inst, sim) {
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj);
      const dx = inst.x - p.x, dy = inst.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3 || dist > inst.range) continue;
      const mag = inst.strength * (1 - dist / inst.range) * sim.dt;
      objPush(obj, (dx / dist) * mag, (dy / dist) * mag);
    }
  },

  drawUnder(ctx, inst, S) {
    ctx.fillStyle = R.toolField;
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.fill();
  },

  draw(ctx, inst, S) {
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.2 * S, 0, TAU); ctx.fill();
    ctx.strokeStyle = R.toolDim; ctx.lineWidth = Math.max(1, 0.05 * S);
    // arrows in (or out, when it repels)
    for (let i = 0; i < 4; i++) {
      ctx.save(); ctx.rotate((i * TAU) / 4);
      const near = 0.28 * S, far = 0.46 * S, tip = inst.strength >= 0 ? near : far, tail = inst.strength >= 0 ? far : near;
      ctx.beginPath(); ctx.moveTo(tail, 0); ctx.lineTo(tip, 0);
      ctx.moveTo(tip, 0); ctx.lineTo(tip + (tail > tip ? 0.07 * S : -0.07 * S), -0.06 * S);
      ctx.moveTo(tip, 0); ctx.lineTo(tip + (tail > tip ? 0.07 * S : -0.07 * S), 0.06 * S);
      ctx.stroke(); ctx.restore();
    }
  },
});

// ---- cannon ----------------------------------------------------------------
const CN = CONFIG.components.cannon;
const cannonClock = new WeakMap();   // inst -> time of the next shot
registerComponentType({
  id: 'cannon',
  label: 'Cannon',
  description: 'Fires a shape along its facing every few seconds.',
  howItWorks: 'Like a dropper, but the shape leaves at speed in the direction the barrel points, so it arrives '
    + 'somewhere else entirely. Aim it across a course to make a hazard, or into a funnel to feed one.',
  rotatable: true,
  defaults: { color: CONFIG.colors[0].key, interval: CN.interval, speed: CN.speed, active: 'on', flash: 0 },
  settings: [
    { key: 'color', label: 'Colour', type: 'select', options: CONFIG.colors.map((c) => ({ value: c.key, label: c.label })) },
    { key: 'active', label: 'Running', type: 'select', options: [{ value: 'on', label: 'Always' }, { value: 'play', label: 'Only while playing' }, { value: 'off', label: 'Off' }] },
    { key: 'speed', label: 'Muzzle speed', type: 'number', min: 1, max: CN.maxSpeed, step: 1, unit: ' m/s' },
    { key: 'interval', label: 'Interval', type: 'number', min: 0.2, max: CN.maxInterval, step: 0.1, unit: 's' },
  ],
  hitTest: (inst, wx, wy) => Math.abs(wx - inst.x) <= CELL / 2 && Math.abs(wy - inst.y) <= CELL / 2,

  tick(inst, sim) {
    inst.flash = Math.max(0, inst.flash - sim.dt * 5);
    if (inst.active === 'off' || (inst.active === 'play' && !sim.playing)) { cannonClock.set(inst, sim.time + inst.interval); return; }
    let next = cannonClock.get(inst);
    if (next === undefined) { next = sim.time + inst.interval; cannonClock.set(inst, next); }
    if (sim.time < next) return;
    cannonClock.set(inst, sim.time + inst.interval);
    const type = OBJECT_TYPES[`${inst.color}Circle`];
    if (!type) return;
    const fx = Math.cos(inst.angle), fy = Math.sin(inst.angle), out = CN.length + type.geom.radius + 0.05;
    sim.spawn(type, inst.x + fx * out, inst.y + fy * out, fx * inst.speed, fy * inst.speed);
    sim.burst(inst.x + fx * out, inst.y + fy * out, colorHex[inst.color] || '#fff', 5);
    inst.flash = 1;
  },

  draw(ctx, inst, S) {
    const l = CN.length * S;
    ctx.fillStyle = R.toolDim;
    ctx.fillRect(0, -0.17 * S, l, 0.34 * S);                      // barrel
    ctx.fillStyle = inst.flash > 0 ? '#ffffff' : this.fill;
    ctx.beginPath(); ctx.arc(0, 0, 0.3 * S, 0, TAU); ctx.fill();  // breech
    ctx.fillStyle = colorHex[inst.color] || '#fff';
    ctx.beginPath(); ctx.arc(0, 0, 0.13 * S, 0, TAU); ctx.fill();
  },
});

// ---- glass -----------------------------------------------------------------
// Solid until something hits it fast enough, then not solid at all. It keeps
// its body and just switches the collider off (def.solid), and puts itself
// back together when you stop the run.
const GL = CONFIG.components.glass;
registerComponentType({
  id: 'glass',
  label: 'Glass',
  description: 'A pane that holds — until something hits it hard.',
  howItWorks: 'Behaves like a plank at low speed: you can rest on it, roll over it, lean on it. Anything crossing '
    + 'it faster than its breaking speed goes straight through and the pane is gone for the rest of the run. '
    + 'Press Stop and it is whole again.',
  shape: 'box',
  geom: { halfWidth: CELL / 2, halfHeight: GL.halfHeight },
  geomOf: barGeom(GL.halfHeight),
  solid: (inst) => !inst.broken,
  friction: GL.friction,
  restitution: GL.restitution,
  fill: '#a9d8e8',
  defaults: { breakSpeed: GL.breakSpeed, broken: 0 },
  settings: [
    { key: 'breakSpeed', label: 'Breaks at', type: 'number', min: 1, max: GL.maxBreakSpeed, step: 0.5, unit: ' m/s' },
  ],

  tick(inst, sim) {
    if (!sim.playing) { inst.broken = 0; return; }               // Stop puts the pane back
    if (inst.broken) return;
    const g = barGeom(GL.halfHeight)(inst);
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj), r = radiusOf(obj), l = local(inst, p);
      // a hair wider than touching: something fast enough to break it also
      // travels a fair way between two steps
      if (Math.abs(l.along) > g.halfWidth + r || Math.abs(l.across) > GL.halfHeight + r + 0.25) continue;
      const v = objVel(obj);
      if (Math.hypot(v.x, v.y) < inst.breakSpeed) continue;
      inst.broken = 1;
      sim.burst(p.x, p.y, this.fill, 10);
      break;
    }
  },

  draw(ctx, inst, S) {
    const g = barGeom(GL.halfHeight)(inst), w = g.halfWidth * S, h = g.halfHeight * S;
    if (inst.broken) {                                            // shards left in the frame
      ctx.fillStyle = hexAlpha(this.fill, 0.25);
      ctx.beginPath(); ctx.moveTo(-w, -h); ctx.lineTo(-w * 0.55, -h); ctx.lineTo(-w * 0.75, h); ctx.lineTo(-w, h); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(w, -h); ctx.lineTo(w * 0.6, -h); ctx.lineTo(w * 0.8, h); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      return;
    }
    ctx.fillStyle = hexAlpha(this.fill, 0.5);
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, h * 0.4); ctx.fill();
    ctx.fillStyle = hexAlpha('#ffffff', 0.35);
    ctx.fillRect(-w * 0.7, -h * 0.4, w * 0.9, Math.max(1, 0.035 * S));
  },
});

// ---- shredder --------------------------------------------------------------
const SD = CONFIG.components.shredder;
registerComponentType({
  id: 'shredder',
  label: 'Shredder',
  description: 'Eats any loose shape that falls into it.',
  howItWorks: 'Not solid, and it has no interest in the machine — it only destroys dropped shapes. Put one under '
    + 'a course to clear away the shapes that pile up, or at the bottom of a pit so a mistake costs you the load '
    + 'you were carrying.',
  rotatable: false,
  fill: R.hazard,
  defaults: { bite: 0 },
  hitTest: (inst, wx, wy) => Math.hypot(wx - inst.x, wy - inst.y) <= SD.radius,

  tick(inst, sim) {
    inst.bite = Math.max(0, inst.bite - sim.dt * 3);
    for (const obj of sim.objects) {
      if (obj.dragging || obj.part) continue;                     // the ship is not food
      const p = objPos(obj);
      if (Math.hypot(p.x - inst.x, p.y - inst.y) > SD.radius) continue;
      sim.destroy(obj);
      inst.bite = 1;
    }
  },

  draw(ctx, inst, S) {
    const r = SD.radius * S;
    ctx.fillStyle = R.hazardDim;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.fillStyle = inst.bite > 0 ? '#ffffff' : this.fill;        // a ring of teeth, flashing on a bite
    for (let i = 0; i < SD.teeth; i++) {
      const a = (i / SD.teeth) * TAU + inst.bite;
      ctx.save(); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(r * 0.45, -r * 0.16); ctx.lineTo(r * 0.95, 0); ctx.lineTo(r * 0.45, r * 0.16);
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
  },
});

// ---- saw -------------------------------------------------------------------
const SW = CONFIG.components.saw;
registerComponentType({
  id: 'saw',
  label: 'Saw',
  description: 'A blade that spins in place and throws what it catches.',
  howItWorks: 'A motor-driven disc. Its rim grips and flings anything that touches it in the direction it is '
    + 'turning, so it is a wall you cannot climb and a launcher if you come at it right. It stalls rather than '
    + 'explodes when something jams it.',
  shape: 'circle',
  geom: { radius: SW.radius },
  rotatable: false,
  fill: R.hazard,
  friction: SW.friction,
  restitution: SW.restitution,
  defaults: { spin: SW.spin, kick: SW.kick },
  settings: [
    { key: 'spin', label: 'Spin', type: 'number', min: -SW.maxSpin * 180 / Math.PI, max: SW.maxSpin * 180 / Math.PI, step: 15, scale: 180 / Math.PI, unit: '°/s' },
    { key: 'kick', label: 'Throw', type: 'number', min: 0, max: 20, step: 0.5 },
  ],
  motor: {
    strength: SW.motorStrength,
    drive: (inst) => inst.spin,
    settle(inst, angle) { inst.angle = angle; },
  },

  tick(inst, sim) {
    if (!inst.kick) return;
    for (const obj of sim.objects) {
      if (obj.dragging) continue;
      const p = objPos(obj), r = radiusOf(obj);
      const dx = p.x - inst.x, dy = p.y - inst.y, dist = Math.hypot(dx, dy);
      if (dist > SW.radius + r + 0.04 || dist < 1e-3) continue;
      const dir = Math.sign(inst.spin) || 1;                      // tangential, the way the blade turns
      objPush(obj, -dy / dist * inst.kick * dir, dx / dist * inst.kick * dir);
    }
  },

  draw(ctx, inst, S) {
    const r = SW.radius * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {                                 // toothed disc
      const a = (i / 8) * TAU;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.lineTo(Math.cos(a + 0.22) * r * 0.78, Math.sin(a + 0.22) * r * 0.78);
    }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = R.hazardDim;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.22, 0, TAU); ctx.fill();
  },
});

// ---- pendulum --------------------------------------------------------------
// A free hinge: no motor at all, gravity on, so the weight swings and keeps
// swinging. Give it a shove with a machine and it answers.
const PD = CONFIG.components.pendulum;
registerComponentType({
  id: 'pendulum',
  label: 'Pendulum',
  description: 'A weight on an arm, swinging under its own weight.',
  howItWorks: 'Hangs from the middle of its tile and is driven by nothing but gravity and whatever hits it. Push '
    + 'it and it swings back; hit it hard enough and it goes right over the top. A long one is slow and heavy, a '
    + 'short one snaps back fast.',
  shape: 'circle',
  geom: { radius: PD.ballRadius, cx: PD.length },
  geomOf: (inst) => ({ radius: PD.ballRadius, cx: inst.length }),
  fill: R.hazard,
  friction: PD.friction,
  restitution: PD.restitution,
  defaults: { angle: Math.PI / 2, length: PD.length, damping: PD.damping },
  settings: [
    { key: 'length', label: 'Arm length', type: 'number', min: PD.minLength, max: PD.maxLength, step: 0.1, unit: 'm' },
  ],
  // strength 0 = no motor: the arm just swings. gravity = it has weight.
  motor: {
    strength: 0,
    gravity: true,
    damping: PD.damping,
    drive: () => 0,
    settle(inst, angle) { inst.angle = angle; },
  },

  draw(ctx, inst, S) {
    const l = inst.length * S, r = PD.ballRadius * S;
    ctx.fillStyle = R.hazardDim;
    ctx.fillRect(0, -PD.halfHeight * S, l, PD.halfHeight * 2 * S);      // the arm
    ctx.beginPath(); ctx.arc(0, 0, 0.16 * S, 0, TAU); ctx.fill();       // the pivot
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(l, 0, r, 0, TAU); ctx.fill();              // the weight
    ctx.fillStyle = R.hazardDim;
    ctx.beginPath(); ctx.arc(l - r * 0.3, -r * 0.3, r * 0.22, 0, TAU); ctx.fill();
  },
});
