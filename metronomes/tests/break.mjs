// The easter egg's physics: break, release, fall, land, and the stub ticks faster.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, measuredTpm } from '../src/sim/world.js';
await RAPIER.init();
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
const sim = createSim(P, Array(5).fill(4.2), 1);
for(let s=0;s<P.rate*5;s++) sim.step();
const before = measuredTpm(sim.mets[2]);
sim.setAngle(2, 1.22); const d = sim.breakAt(2, 2.0);   // as in the app: held at the stop, then snapped
const pv = sim.mets[2].body.translation();
const pc = sim.releasePiece(d, pv.x + 4, pv.y + 9, 0.9, 30, 0);
const bv0 = sim.board.linvel().x;
let landed = null;
for(let s=0;s<P.rate*12;s++){ sim.step(); if(sim.knocks.length && landed == null) landed = {...sim.knocks[0]}; }
const p = pc.body.translation();
console.log(`stub tempo ${before.toFixed(1)} → ${measuredTpm(sim.mets[2]).toFixed(1)}/min (weight gone, shorter rod)`);
console.log(`piece: first impact at t=${landed?.t.toFixed(2)} s (strength ${landed?.strength.toFixed(2)}), rests at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) cm, speed ${Math.hypot(pc.body.linvel().x, pc.body.linvel().y).toFixed(2)} cm/s; knocks ${sim.knocks.length}`);
const after = measuredTpm(sim.mets[2]);
check('the stub ticks faster', after > before, `${before.toFixed(1)} → ${after.toFixed(1)}/min`);
check('the piece lands', landed != null);
check('the board stays finite', isFinite(sim.board.linvel().x));
console.log(`board still finite: v=${sim.board.linvel().x.toFixed(2)} cm/s; others ticking: ${sim.mets.filter(m=>m.ticking).length}/5`);
