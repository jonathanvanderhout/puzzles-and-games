// cost of one sim second vs metronome count: node tools/bench.mjs
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim } from '../src/sim/world.js';
await RAPIER.init();
for(const n of [5, 24, 48, 96, 144]){
  const sim = createSim({...P, cols:Math.min(n,12), rows:Math.ceil(n/12)}, Array(Math.min(n,12)*Math.ceil(n/12)).fill(4.6), 1);
  for(let i=0;i<200;i++) sim.step();
  const t0 = performance.now(); for(let i=0;i<P.rate;i++) sim.step();
  console.log(`${String(n).padStart(3)} metronomes: ${(performance.now()-t0).toFixed(0)} ms per sim-second @${P.rate}Hz`);
}
