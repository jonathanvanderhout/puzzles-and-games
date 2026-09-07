// More ship parts, registered into the same table as the ones in
// components.js — this file is a second helping, not a second system. Two
// kinds of thing live here:
//
//   structure  frame, ballast, skid. The frame and the ballast attach
//              'fused': every fused part in a connected patch becomes ONE
//              rigid body (sim/ship.js), so there is no joint anywhere in a
//              frame hull and no give at all. A body block welds instead,
//              and a welded frame always has a little spring in it.
//   machines   gyro, hover pad, balloon, wing, magnet, jumper. Each runs
//              its own physics every step through partTick(inst, ctx); the
//              ctx (sim/ship.js: partContext) gives them the part's live
//              pose and velocity, a push/turn/impulse, a ray down to the
//              ground and the dropped shapes.
//
// Tunables live in CONFIG.components[id], as everywhere.
import { CONFIG } from '../gameConfig.js';
import { registerComponentType } from './components.js';
import { objPos, objPush } from '../sim/objref.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU; return a; };

// ---- frame -----------------------------------------------------------------
const FR = CONFIG.components.frame;
registerComponentType({
  id: 'frame',
  label: 'Frame',
  description: 'A rigid block. Frames touching each other become one solid piece.',
  howItWorks: 'Where bodies are bolted together and flex a little under load, frames in touching cells are not '
    + 'joined at all — they are literally the same object, so a frame hull cannot bend, rattle or bounce at its '
    + 'seams. Build the spine of a machine out of frames and hang the bodies, wheels and rockets off it.',
  part: { attach: 'fused', density: FR.density },
  shape: 'box',
  geom: { halfWidth: FR.halfSize, halfHeight: FR.halfSize },
  rotatable: false,
  fill: R.shipFused,
  friction: FR.friction,
  restitution: FR.restitution,
  defaults: { density: FR.density },
  settings: [
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: FR.maxDensity, step: 0.1 },
  ],

  draw(ctx, inst, S) {
    // a chamfered plate with a cross brace: no rivet line, because there is
    // no seam here to rivet
    const h = FR.halfSize * S, c = h * 0.34;
    ctx.fillStyle = this.fill;
    ctx.beginPath();
    ctx.moveTo(-h + c, -h); ctx.lineTo(h - c, -h); ctx.lineTo(h, -h + c); ctx.lineTo(h, h - c);
    ctx.lineTo(h - c, h); ctx.lineTo(-h + c, h); ctx.lineTo(-h, h - c); ctx.lineTo(-h, -h + c);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = R.shipFusedDim; ctx.lineWidth = Math.max(1, 0.07 * S);
    ctx.beginPath();
    ctx.moveTo(-h * 0.62, -h * 0.62); ctx.lineTo(h * 0.62, h * 0.62);
    ctx.moveTo(h * 0.62, -h * 0.62); ctx.lineTo(-h * 0.62, h * 0.62);
    ctx.stroke();
  },
});

// ---- ballast ---------------------------------------------------------------
const BA = CONFIG.components.ballast;
registerComponentType({
  id: 'ballast',
  label: 'Ballast',
  description: 'A dead weight. Fuses like a frame.',
  howItWorks: 'Many times heavier than anything else its size. Low down it keeps a machine the right way up and '
    + 'stops a strong wheel flipping it; high up it does the opposite. It fuses with frames and other ballast, '
    + 'so a weighted keel is one solid object.',
  part: { attach: 'fused', density: BA.density },
  shape: 'box',
  geom: { halfWidth: BA.halfSize, halfHeight: BA.halfSize },
  rotatable: false,
  fill: R.shipFusedDim,
  friction: BA.friction,
  restitution: BA.restitution,
  defaults: { density: BA.density },
  settings: [
    { key: 'density', label: 'Density', type: 'number', min: 0.5, max: BA.maxDensity, step: 0.5 },
  ],

  draw(ctx, inst, S) {
    const h = BA.halfSize * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-h, -h, h * 2, h * 2, 0.06 * S); ctx.fill();
    ctx.fillStyle = R.shipFused;                                  // three ingot bars
    for (let i = -1; i <= 1; i++) ctx.fillRect(-h * 0.66, i * h * 0.5 - h * 0.11, h * 1.32, h * 0.22);
  },
});

// ---- skid ------------------------------------------------------------------
const SK = CONFIG.components.skid;
registerComponentType({
  id: 'skid',
  label: 'Skid',
  description: 'A slippery runner. Slides where a wheel would grip.',
  howItWorks: 'A low, nearly frictionless bar that welds to the parts beside it. Put a pair under a machine and '
    + 'it becomes a sled: rockets and thrusters can push it along the ground with almost nothing holding it back. '
    + 'Turn the grip up and it becomes a brake instead.',
  part: { attach: 'rigid', density: SK.density },
  shape: 'box',
  geom: { halfWidth: SK.halfWidth, halfHeight: SK.halfHeight },
  friction: SK.friction,
  restitution: SK.restitution,
  defaults: { density: SK.density, friction: SK.friction },
  settings: [
    { key: 'friction', label: 'Grip', type: 'number', min: 0, max: SK.maxFriction, step: 0.01 },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 8, step: 0.1 },
  ],

  draw(ctx, inst, S) {
    const w = SK.halfWidth * S, h = SK.halfHeight * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath();
    ctx.moveTo(-w, -h); ctx.lineTo(w, -h); ctx.lineTo(w, h * 0.2);   // turned-up nose at each end
    ctx.quadraticCurveTo(w * 0.5, h, 0, h); ctx.lineTo(-w * 0.4, h);
    ctx.quadraticCurveTo(-w * 0.9, h, -w, h * 0.2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = R.shipDim;
    ctx.fillRect(-w * 0.8, -h, w * 1.6, Math.max(1, 0.05 * S));
  },
});

// ---- gyro ------------------------------------------------------------------
// A reaction wheel: it applies the torque a spun-up flywheel would, toward
// the angle the tile was facing when Play started. Hold its key to let go.
const GY = CONFIG.components.gyro;
registerComponentType({
  id: 'gyro',
  label: 'Gyro',
  description: 'Holds the machine at the angle you built it at.',
  howItWorks: 'Every step it works out how far the machine has rolled away from the facing you gave this tile and '
    + 'pushes back with up to its strength, bleeding off spin as it goes. It cannot lift anything — all it has is '
    + 'torque — so a gyro steadies a hopping, flipping or tumbling machine and does nothing for one that is simply '
    + 'too heavy. Hold its key to release it when you WANT to roll; set it to damping only to slow tumbling '
    + 'without insisting on an angle.',
  part: { attach: 'rigid', density: GY.density },
  shape: 'circle',
  geom: { radius: GY.radius },
  friction: 0.4,
  restitution: 0,
  defaults: { torque: GY.torque, damping: GY.damping, mode: 'hold', density: GY.density, effort: 0 },
  controls: [{ id: 'release', label: 'Release', key: 'KeyG' }],
  settings: [
    { key: 'mode', label: 'Mode', type: 'select', options: [
      { value: 'hold', label: 'Hold the angle' },
      { value: 'damp', label: 'Damp spin only' },
      { value: 'off', label: 'Off' }] },
    { key: 'torque', label: 'Strength', type: 'number', min: 1, max: GY.maxTorque, step: 1, unit: ' N·m' },
    { key: 'damping', label: 'Damping', type: 'number', min: 0, max: GY.maxDamping, step: 1 },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 8, step: 0.1 },
  ],

  partTick(inst, ctx) {
    inst.effort = 0;
    if (inst.mode === 'off' || ctx.held(inst.keys.release)) return;
    let want = -inst.damping * ctx.spin();
    if (inst.mode === 'hold') {
      const err = wrapAngle(ctx.build.angle - ctx.pose.angle);     // the facing it was built at is "level"
      want += inst.torque * clamp(err / GY.band, -1, 1);
    }
    const torque = clamp(want, -inst.torque, inst.torque);
    ctx.turn(torque);
    inst.effort = Math.abs(torque) / inst.torque;
  },

  draw(ctx, inst, S) {
    const r = GY.radius * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = inst.effort > 0.05 ? R.shipHot : R.shipDim;   // the ring lights up when it is fighting
    ctx.lineWidth = Math.max(1.5, 0.09 * S);
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, TAU); ctx.stroke();
    ctx.fillStyle = R.shipDim;
    ctx.fillRect(-r * 0.9, -0.035 * S, r * 1.8, 0.07 * S);          // the axis it holds
  },
});

// ---- hover pad -------------------------------------------------------------
// Casts a ray the way it faces and pushes back like a stiff spring, so the
// machine floats at a set height over whatever is under it.
const HO = CONFIG.components.hover;
registerComponentType({
  id: 'hover',
  label: 'Hover pad',
  description: 'Holds the machine at a set height above the ground.',
  howItWorks: 'Looks the way it faces (down, unless you turn it) for the first thing that is not part of the '
    + 'machine, and pushes away from it like a spring: harder the closer it gets, and damped so it settles '
    + 'instead of pogoing. It finds planks and level pieces as readily as the ground, so a pad will ride over '
    + 'anything you build. Past its height it finds nothing and does nothing.',
  part: { attach: 'rigid', density: HO.density },
  shape: 'box',
  geom: { halfWidth: HO.halfWidth, halfHeight: HO.halfHeight },
  iconAngle: Math.PI / 2,
  defaults: { angle: Math.PI / 2, height: HO.height, stiffness: HO.stiffness, damping: HO.damping, density: HO.density, load: 0 },
  friction: 0.3,
  restitution: 0,
  settings: [
    { key: 'height', label: 'Ride height', type: 'number', min: 0.3, max: HO.maxHeight, step: 0.1, unit: 'm' },
    { key: 'stiffness', label: 'Stiffness', type: 'number', min: 50, max: HO.maxStiffness, step: 50, unit: ' N/m' },
    { key: 'damping', label: 'Damping', type: 'number', min: 0, max: 400, step: 5 },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 8, step: 0.1 },
  ],

  partTick(inst, ctx) {
    const fx = Math.cos(ctx.pose.angle), fy = Math.sin(ctx.pose.angle);
    const d = ctx.ray(fx, fy, inst.height);
    if (d === null) { inst.load = 0; return; }
    const v = ctx.vel();
    const closing = v.x * fx + v.y * fy;                            // + = falling toward the ground
    // spring on how far it is compressed, damper on how fast it is closing:
    // pushing away while it is already moving away is what makes a pogo
    const force = clamp(inst.stiffness * (inst.height - d) + inst.damping * closing, 0, HO.maxForce);
    ctx.push(-fx * force, -fy * force);
    inst.load = force / HO.maxForce;
  },

  draw(ctx, inst, S) {
    // local +x is the way it looks: the emitter face is on that side
    const w = HO.halfWidth * S, h = HO.halfHeight * S;
    if (inst.load > 0.01) {                                        // the cushion, brighter under load
      ctx.fillStyle = `rgba(143,184,232,${0.1 + 0.35 * inst.load})`;
      ctx.beginPath();
      ctx.moveTo(h, -w); ctx.lineTo(h + 0.55 * S, -w * 0.6); ctx.lineTo(h + 0.55 * S, w * 0.6); ctx.lineTo(h, w);
      ctx.closePath(); ctx.fill();
    }
    ctx.save(); ctx.rotate(Math.PI / 2);                            // the pad lies across its facing
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-w, -h, w * 2, h * 2, 0.06 * S); ctx.fill();
    ctx.fillStyle = R.shipDim;
    ctx.fillRect(-w * 0.85, h * 0.1, w * 1.7, h * 0.55);
    ctx.restore();
  },
});

// ---- balloon ---------------------------------------------------------------
const BL = CONFIG.components.balloon;
registerComponentType({
  id: 'balloon',
  label: 'Balloon',
  description: 'Pulls straight up, always, from wherever you bolt it.',
  howItWorks: 'Lift is a force on the balloon itself, not on the machine as a whole, so whatever hangs below it '
    + 'swings underneath like a pendulum and rights itself. It is nearly weightless. Its drag grows with the '
    + 'square of speed, so it costs almost nothing while you are getting going and settles a fast machine into a '
    + 'float rather than stopping it dead.',
  part: { attach: 'rigid', density: BL.density },
  shape: 'circle',
  geom: { radius: BL.radius },
  rotatable: false,
  friction: 0.2,
  restitution: 0.3,
  defaults: { lift: BL.lift, drag: BL.drag, density: BL.density },
  settings: [
    { key: 'lift', label: 'Lift', type: 'number', min: 0, max: BL.maxLift, step: 5, unit: ' N' },
    { key: 'drag', label: 'Air drag', type: 'number', min: 0, max: BL.maxDrag, step: 0.05 },
    { key: 'density', label: 'Density', type: 'number', min: 0.05, max: 4, step: 0.05 },
  ],

  partTick(inst, ctx) {
    const v = ctx.vel();
    const speed = Math.hypot(v.x, v.y);
    const k = inst.drag * speed;                                    // squared drag: k·v·|v|
    ctx.push(-v.x * k, -inst.lift - v.y * k);                       // -y is up
  },

  draw(ctx, inst, S) {
    const r = BL.radius * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.12, r * 0.88, r, 0, 0, TAU); ctx.fill();
    ctx.beginPath();                                                // the knot
    ctx.moveTo(-r * 0.2, r * 0.8); ctx.lineTo(r * 0.2, r * 0.8); ctx.lineTo(0, r); ctx.closePath(); ctx.fill();
    ctx.fillStyle = R.shipDim;
    ctx.beginPath(); ctx.ellipse(-r * 0.3, -r * 0.35, r * 0.22, r * 0.3, -0.5, 0, TAU); ctx.fill();
  },
});

// ---- wing ------------------------------------------------------------------
// A flat plate: it resists moving sideways far more than it resists moving
// edge-on. That one rule gives gliding, and (because the force lands at the
// wing, not the centre of the machine) it also weathervanes a fast machine
// straight.
const WG = CONFIG.components.wing;
registerComponentType({
  id: 'wing',
  label: 'Wing',
  description: 'A flat plate. Cuts through the air one way, bites it the other.',
  howItWorks: 'The faster it moves across its own face, the harder it pushes back — with the square of the speed, '
    + 'like a real plate in air. Edge-on it costs almost nothing. Mounted at the back it keeps a fast machine '
    + 'pointing where it is going; tilted, it turns speed into lift and lets one glide.',
  part: { attach: 'rigid', density: WG.density },
  shape: 'box',
  geom: { halfWidth: WG.halfWidth, halfHeight: WG.halfHeight },
  friction: 0.3,
  restitution: 0.1,
  defaults: { lift: WG.lift, drag: WG.drag, density: WG.density },
  settings: [
    { key: 'lift', label: 'Bite', type: 'number', min: 0, max: WG.maxLift, step: 0.1 },
    { key: 'drag', label: 'Edge drag', type: 'number', min: 0, max: 4, step: 0.05 },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 4, step: 0.1 },
  ],

  partTick(inst, ctx) {
    const a = ctx.pose.angle, fx = Math.cos(a), fy = Math.sin(a);
    const v = ctx.vel();
    const along = v.x * fx + v.y * fy;                              // edge-on
    const across = -v.x * fy + v.y * fx;                            // face-on
    const fAlong = -Math.sign(along) * inst.drag * along * along;
    const fAcross = -Math.sign(across) * inst.lift * across * across;
    ctx.push(fAlong * fx - fAcross * fy, fAlong * fy + fAcross * fx);
  },

  draw(ctx, inst, S) {
    const w = WG.halfWidth * S, h = WG.halfHeight * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath();                                                // a tapered aerofoil, thick at +x
    ctx.moveTo(w, -h * 0.4); ctx.quadraticCurveTo(w * 0.2, -h * 1.6, -w, -h * 0.5);
    ctx.lineTo(-w, h * 0.5); ctx.quadraticCurveTo(w * 0.2, h * 1.2, w, h * 0.4);
    ctx.closePath(); ctx.fill();
  },
});

// ---- magnet ----------------------------------------------------------------
const MG = CONFIG.components.magnet;
registerComponentType({
  id: 'magnet',
  label: 'Magnet',
  description: 'Drags loose shapes toward it (or shoves them away).',
  howItWorks: 'Pulls every dropped shape within range toward itself, hardest up close, and takes the equal and '
    + 'opposite push itself — so a magnet aimed at a heavy pile will drag the machine as much as the pile. Set it '
    + 'to a negative strength to make it a repeller, and choose whether it runs all the time or only while its '
    + 'key is held.',
  part: { attach: 'rigid', density: MG.density },
  shape: 'circle',
  geom: { radius: MG.radius },
  rotatable: false,
  friction: 0.4,
  restitution: 0.1,
  defaults: { range: MG.range, strength: MG.strength, when: 'key', density: MG.density, on: 0 },
  controls: [{ id: 'pull', label: 'Pull', key: MG.key }],
  settings: [
    { key: 'when', label: 'Runs', type: 'select', options: [{ value: 'key', label: 'While its key is held' }, { value: 'always', label: 'Always' }] },
    { key: 'strength', label: 'Strength', type: 'number', min: -MG.maxStrength, max: MG.maxStrength, step: 5, unit: ' N' },
    { key: 'range', label: 'Range', type: 'number', min: 0.5, max: MG.maxRange, step: 0.5, unit: 'm' },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 8, step: 0.1 },
  ],

  partTick(inst, ctx) {
    inst.on = inst.when === 'always' || ctx.held(inst.keys.pull) ? 1 : 0;
    if (!inst.on || !inst.strength) return;
    for (const obj of ctx.objects) {
      if (obj.dead || obj.dragging) continue;
      const t = objPos(obj);
      const dx = ctx.pose.x - t.x, dy = ctx.pose.y - t.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3 || dist > inst.range) continue;
      const mag = inst.strength * (1 - dist / inst.range) * ctx.dt;
      objPush(obj, (dx / dist) * mag, (dy / dist) * mag);
      ctx.push((-dx / dist) * inst.strength * (1 - dist / inst.range), (-dy / dist) * inst.strength * (1 - dist / inst.range));
    }
  },

  drawUnder(ctx, inst, S) {
    if (!inst.on) return;
    ctx.fillStyle = 'rgba(143,184,232,0.07)';
    ctx.beginPath(); ctx.arc(0, 0, inst.range * S, 0, TAU); ctx.fill();
  },

  draw(ctx, inst, S) {
    const r = MG.radius * S;
    ctx.fillStyle = inst.on ? R.shipHot : this.fill;
    ctx.lineWidth = r * 0.55;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.7, Math.PI * 0.15, Math.PI * 0.85, true); ctx.stroke();   // a horseshoe
    ctx.fillRect(-r * 0.98, r * 0.1, r * 0.55, r * 0.6);
    ctx.fillRect(r * 0.43, r * 0.1, r * 0.55, r * 0.6);
  },
});

// ---- jumper ----------------------------------------------------------------
const JU = CONFIG.components.jumper;
const jumperReady = new WeakMap();   // inst -> time it can fire again
registerComponentType({
  id: 'jumper',
  label: 'Jumper',
  description: 'One hard shove on a key press, then a wait.',
  howItWorks: 'Not a thruster: a single instant kick along the way it faces, then it has to recharge. Point it '
    + 'down and it hops the machine over an obstacle; point it sideways and it dodges. The push lands at the '
    + 'jumper itself, so one on a corner will spin the machine as well as move it.',
  part: { attach: 'rigid', density: JU.density },
  shape: 'box',
  geom: { halfWidth: JU.halfSize, halfHeight: JU.halfSize },
  iconAngle: Math.PI / 2,
  defaults: { angle: Math.PI / 2, impulse: JU.impulse, cooldown: JU.cooldown, density: JU.density, charge: 1 },
  friction: 0.5,
  restitution: 0,
  controls: [{ id: 'fire', label: 'Jump', key: JU.key }],
  settings: [
    { key: 'impulse', label: 'Kick', type: 'number', min: 5, max: JU.maxImpulse, step: 5, unit: ' N·s' },
    { key: 'cooldown', label: 'Recharge', type: 'number', min: 0.1, max: 6, step: 0.1, unit: 's' },
    { key: 'density', label: 'Density', type: 'number', min: 0.1, max: 8, step: 0.1 },
  ],

  partTick(inst, ctx) {
    const ready = jumperReady.get(inst) ?? 0;
    inst.charge = ctx.time >= ready ? 1 : clamp(1 - (ready - ctx.time) / inst.cooldown, 0, 1);
    if (inst.charge < 1 || !ctx.held(inst.keys.fire)) return;
    jumperReady.set(inst, ctx.time + inst.cooldown);
    const a = ctx.pose.angle;
    ctx.impulse(Math.cos(a) * inst.impulse, Math.sin(a) * inst.impulse);
    ctx.burst(ctx.pose.x, ctx.pose.y, R.shipHot, 6);
    inst.charge = 0;
  },

  draw(ctx, inst, S) {
    const h = JU.halfSize * S;
    ctx.fillStyle = this.fill;
    ctx.beginPath(); ctx.roundRect(-h, -h, h * 2, h * 2, 0.08 * S); ctx.fill();
    ctx.fillStyle = inst.charge >= 1 ? R.shipHot : R.shipDim;       // a compressed spring, lit when charged
    const n = 4, step = (h * 1.5) / n;
    ctx.lineWidth = Math.max(1.5, 0.07 * S); ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = -h * 0.75 + i * step, y = (i % 2 ? -1 : 1) * h * 0.45 * (0.4 + 0.6 * inst.charge);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  },
});
