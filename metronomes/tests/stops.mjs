// End stops: with pivot damping 0 the swing grows; it must never pass 70°.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, DEG, STOP } from '../src/sim/world.js';
await RAPIER.init();
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
for(const over of [{}, {dampBeta:0}, {dampBeta:0, kickJ:400}, {dampBeta:0, cols:12, rows:12, caseMass:5}]){
  const Q = {...P, ...over}, n = Q.cols*Q.rows;
  const sim = createSim(Q, Array(n).fill(4.2), 1);
  let maxTh = 0, hits = 0;
  for(let s=0;s<Q.rate*40;s++){ sim.step(); for(const m of sim.mets) maxTh = Math.max(maxTh, Math.abs(m.th)); hits += sim.stopHits.length; sim.stopHits.length = 0; }
  check(`${JSON.stringify(over)}: never past the stop, stays finite`, maxTh <= STOP + 0.5*DEG && isFinite(sim.board.translation().x),
        `widest ${(maxTh/DEG).toFixed(1)}°`);
  console.log(`  widest swing ${(maxTh/DEG).toFixed(1)}° (stop ${(STOP/DEG).toFixed(0)}°), stop hits ${hits}, finite ${isFinite(sim.board.translation().x)}`);
}
