// Headless check of the sim layer: no canvas, no DOM.
import RAPIER from '@dimforge/rapier2d-compat';
import './src/registry/objects.js';
import './src/registry/components.js';
import './src/registry/parts.js';
import './src/registry/hazards.js';
import { COMPONENT_TYPES } from './src/registry/components.js';
import { G } from './src/state.js';
import { initWorld } from './src/sim/world.js';
import { placeComponent, tickComponents, settleComponents, removeComponent } from './src/sim/components.js';
import { tickObjectDrag, tickReap, tickRememberPositions } from './src/sim/objects.js';
import { tickShip, settleShip, startPlay, stopPlay, partPose } from './src/sim/ship.js';
import { tickParticles } from './src/sim/particles.js';
import { followTarget } from './src/sim/ship.js';

const DT = 1 / 60;
await RAPIER.init();
initWorld(RAPIER);

const step = (n = 1) => { for (let i = 0; i < n; i++) {
  tickObjectDrag(DT); tickShip(DT); tickComponents(DT); tickRememberPositions();
  G.world.step(); settleComponents(); settleShip(); tickReap(); tickParticles(DT); G.time += DT; G.ticks++;
} };

const fail = [];
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} ${extra}`); if (!ok) fail.push(name); };

// ---- every registered type places, ticks and survives a play cycle -------
const ids = Object.keys(COMPONENT_TYPES);
console.log(`${ids.length} component types: ${ids.join(', ')}\n`);
let col = -60;
for (const id of ids) {
  try { placeComponent(id, col, -0.5); } catch (e) { check(`place ${id}`, false, String(e)); }
  col += 2;
}
step(60);
check('all types tick in build mode', G.components.length === ids.length);
startPlay(); step(90); stopPlay();
check('all types survive a play cycle', !fail.length);
for (const c of [...G.components]) removeComponent(c);

// ---- a fused hull is one rigid body -------------------------------------
const cell = (cx, cy) => [cx + 0.5, -(cy + 0.5)];
const frames = [];
for (let i = 0; i < 4; i++) frames.push(placeComponent('frame', ...cell(i, 2)));
const body = placeComponent('body', ...cell(1, 3));
const wheels = [placeComponent('wheel', ...cell(0, 1)), placeComponent('wheel', ...cell(3, 1))];
const gyro = placeComponent('gyro', ...cell(2, 3));
startPlay();
const parts = G.ship.parts;
const fusedBodies = new Set(parts.filter((p) => p.attach === 'fused').map((p) => p.body));
check('4 frames share one body', fusedBodies.size === 1, `(bodies: ${fusedBodies.size})`);
check('welds exist for the body block + wheels', G.ship.joints.length >= 3, `(${G.ship.joints.length} joints)`);
check('one connected group', new Set(parts.map((p) => p.group)).size === 1);

const spread = () => {
  const a = partPose(parts.find((p) => p.comp === frames[0])), b = partPose(parts.find((p) => p.comp === frames[3]));
  return Math.hypot(a.x - b.x, a.y - b.y);
};
const d0 = spread();
step(180);
const d1 = spread();
check('fused parts never move relative to each other', Math.abs(d1 - d0) < 1e-6, `(${d0.toFixed(6)} -> ${d1.toFixed(6)})`);
const rest = partPose(parts.find((p) => p.comp === frames[0]));
check('the machine settles on the floor, no NaN', Number.isFinite(rest.y) && rest.y < 0 && rest.y > -5, `(y=${rest.y.toFixed(3)})`);
const t = followTarget();
check('camera has a target on the hull', t && Number.isFinite(t.x), `(${t?.x.toFixed(2)}, ${t?.y.toFixed(2)})`);

// gyro holds the angle: spin the hull and see it come back level
const hull = parts.find((p) => p.attach === 'fused').body;
hull.setAngvel(6, true);
step(240);
const ang = Math.abs(partPose(parts.find((p) => p.comp === gyro)).angle);
check('the gyro brings a spun hull back level', ang < 0.25, `(angle ${ang.toFixed(3)} rad)`);

// deleting a fused part mid-play leaves the rest alive
const before = G.ship.parts.length;
removeComponent(frames[3]);
step(30);
check('a fused part can be deleted mid-run', G.ship.parts.length === before - 1 && Number.isFinite(hull.translation().x));
stopPlay();
check('Stop puts every tile back in its cell', frames[0].inst.x === 0.5 && frames[0].inst.y === -2.5,
  `(${frames[0].inst.x}, ${frames[0].inst.y})`);
for (const c of [...G.components]) removeComponent(c);

// ---- hover pad floats, balloon lifts -------------------------------------
const pad = placeComponent('hover', ...cell(0, 3));
const hframe = placeComponent('frame', ...cell(0, 4));
startPlay(); step(300);
const py = partPose(G.ship.parts.find((p) => p.comp === pad)).y;
check('a hover pad holds itself off the ground', py < -1 && py > -3, `(y=${py.toFixed(2)}, target ${-(pad.inst.height).toFixed(2)})`);
stopPlay();
for (const c of [...G.components]) removeComponent(c);

// a balloon must not cap what a machine can accelerate to: its drag is
// squared, so a steady push settles at sqrt(thrust/drag), not thrust/drag
for (let i = 0; i < 2; i++) placeComponent('body', ...cell(i, 1));
for (let i = 0; i < 2; i++) placeComponent('wheel', ...cell(i, 0));
placeComponent('balloon', ...cell(0, 2));
startPlay();
const car = G.ship.parts.find((p) => p.comp.kind === 'body');
for (let i = 0; i < 600; i++) { car.body.applyImpulse({ x: 40 * DT, y: 0 }, true); step(); }
const top = Math.hypot(car.body.linvel().x, car.body.linvel().y);
check('a balloon does not cap acceleration', top > 8, `(40 N push -> ${top.toFixed(2)} m/s)`);
stopPlay();
for (const c of [...G.components]) removeComponent(c);

const bal = placeComponent('balloon', ...cell(0, 3));
const bframe = placeComponent('frame', ...cell(0, 2));
startPlay();
const y0 = partPose(G.ship.parts[0]).y;
step(180);
const y1 = partPose(G.ship.parts[0]).y;
check('a balloon lifts what it is bolted to', y1 < y0 - 1, `(${y0.toFixed(2)} -> ${y1.toFixed(2)})`);
stopPlay();

stopPlay();
for (const c of [...G.components]) removeComponent(c);

// ---- the level pieces actually do their thing ----------------------------
import { spawnObject, clearObjects } from './src/sim/objects.js';
import { OBJECT_TYPES } from './src/registry/objects.js';
const circle = OBJECT_TYPES[Object.keys(OBJECT_TYPES)[0]];
const drop = (x, y) => spawnObject(circle, x, y);
const only = (kind, cx, cy, tune = {}) => { const c = placeComponent(kind, ...cell(cx, cy)); Object.assign(c.inst, tune); return c; };

only('conveyor', 0, 0); only('conveyor', 1, 0); only('conveyor', 2, 0);
let ball = drop(0.5, -1.2);
step(180);
check('a conveyor carries a shape along it', ball.body.translation().x > 1.5, `(x=${ball.body.translation().x.toFixed(2)})`);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

only('tar', 4, 0, { range: 1.5, damping: 30 });
ball = drop(4.5, -1.2); ball.body.setLinvel({ x: 8, y: 0 }, true);
step(60);
check('tar slows what is inside it', Math.abs(ball.body.linvel().x) < 4, `(vx=${ball.body.linvel().x.toFixed(2)})`);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

const sh = only('shredder', 6, 0);
ball = drop(6.5, -0.5);
step(30);
check('a shredder destroys a loose shape', G.objects.filter((o) => !o.dead).length === 0);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

const glass = only('glass', 8, 2, { breakSpeed: 4 });
ball = drop(8.5, -6); ball.body.setLinvel({ x: 0, y: 12 }, true);
step(60);
check('glass holds together outside a run', glass.inst.broken === 0);
clearObjects(); G.objects = [];
startPlay();
ball = drop(8.5, -6); ball.body.setLinvel({ x: 0, y: 14 }, true);
step(60);
check('glass shatters on a fast hit while playing', glass.inst.broken === 1);
check('a shattered pane lets things through', ball.body.translation().y > -2.5, `(y=${ball.body.translation().y.toFixed(2)})`);
stopPlay();
step(2);
check('Stop puts the pane back', glass.inst.broken === 0);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

const plat = only('platform', 10, 3, { period: 2, dx: 0, dy: -3 });
startPlay();
let uMin = 1, uMax = 0;
for (let i = 0; i < 150; i++) { step(); uMin = Math.min(uMin, plat.inst.u); uMax = Math.max(uMax, plat.inst.u); }
check('a platform runs the whole path', uMin < 0.05 && uMax > 0.95, `(u ${uMin.toFixed(2)}..${uMax.toFixed(2)})`);
stopPlay(); for (const c of [...G.components]) removeComponent(c);

const crush = only('crusher', 12, 3, { dwell: 0 });
let oMax = 0;
for (let i = 0; i < 150; i++) { step(); oMax = Math.max(oMax, crush.inst.offset); }
check('a crusher slams out its full stroke', oMax >= crush.inst.stroke - 0.01, `(reached ${oMax.toFixed(2)} of ${crush.inst.stroke})`);
for (const c of [...G.components]) removeComponent(c);

const cannon = only('cannon', 14, 3, { interval: 0.2, speed: 10 });
step(90);
check('a cannon fires shapes', G.objects.length > 0 && Math.abs(G.objects[0].body.linvel().x) > 1, `(${G.objects.length} shots)`);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

const boost = only('booster', 16, 0);
ball = drop(16.5, -1.0);
step(60);
check('a booster launches what lands on it', ball.body.linvel().y < -2 || ball.body.translation().y < -1.5,
  `(vy=${ball.body.linvel().y.toFixed(2)})`);
for (const c of [...G.components]) removeComponent(c); clearObjects(); G.objects = [];

console.log(fail.length ? `\n${fail.length} FAILED` : '\nall good');
process.exit(fail.length ? 1 : 0);
