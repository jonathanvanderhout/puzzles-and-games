// Default 5 on cans, weights set from the calibrated scale at 208: what do they run at once locked?
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, measuredTpm, orderParam } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
for(const platform of ['fixed', 'rolling']){
  const h = heightAt(P, 208), sim = createSim({...P, platform}, Array(5).fill(h), 1);
  for(let i=0;i<P.rate*90;i++) sim.step();
  console.log(`${platform}: r=${orderParam(sim.mets,P).r.toFixed(2)} measured ${sim.mets.map(m=>measuredTpm(m).toFixed(1)).join(', ')}/min`);
}
