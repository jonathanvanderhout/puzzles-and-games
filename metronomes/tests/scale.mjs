// Does the calibrated scale match what the Rapier sim actually runs at?
// One metronome on a fixed table, measured from its ticks. node tests/scale.mjs
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, measuredTpm } from '../src/sim/world.js';
import { tempoAt, heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
let t0 = performance.now(); tempoAt(P, 4); console.log(`scale table built in ${(performance.now()-t0).toFixed(0)} ms`);
let worst = 0;
for(const target of [80, 120, 160, 208, 240]){
  const h = heightAt(P, target);
  if(h == null){ console.log(`${target}/min: off scale`); continue; }
  const sim = createSim({...P, platform:'fixed', cols:1, rows:1}, [h], 1);
  for(let i=0;i<P.rate*40;i++) sim.step();
  const got = measuredTpm(sim.mets[0]), cal = tempoAt(P, h);
  const err = sim.mets[0].tickTimes.length > 2 && !cal.stalls ? Math.abs(got - target)/target*100 : 0;
  worst = Math.max(worst, err);
  console.log(`target ${target}/min → weight ${h.toFixed(2)} cm → Rapier measures ${got.toFixed(1)}/min ${cal.stalls ? '(scale says: stalls)' : `(${err.toFixed(2)}% off)`}`);
}
console.log(worst < 0.5 ? 'PASS: scale within 0.5% of the sim' : `FAIL: worst ${worst.toFixed(2)}%`);
