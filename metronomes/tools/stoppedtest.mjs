// "Ticking" = the last half-swing got past the kick angle. Check it against
// the escapement's own record: did a tick fire during that half-swing?
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim } from '../src/sim/world.js';
await RAPIER.init();
const Q = {...P, cols:12, rows:12, caseMass:5};
const sim = createSim(Q, Array(144).fill(4.2), 1);
const tickedThisHalf = new Array(144).fill(false), lastTurn = sim.mets.map(m => m.lastTurn);
let checks = 0, agree = 0, stalls = 0;
for(let s=1;s<=Q.rate*40;s++){
  sim.step();
  for(const e of sim.events) tickedThisHalf[e.i] = true;
  sim.events.length = 0;
  sim.mets.forEach((m, i) => {
    if(m.lastTurn !== lastTurn[i]){                 // a turnaround just happened
      lastTurn[i] = m.lastTurn;
      if(sim.t > 1){ checks++; if(m.ticking === tickedThisHalf[i]) agree++; if(!tickedThisHalf[i]) stalls++; }
      tickedThisHalf[i] = false;
    }
  });
}
console.log(`${checks} half-swings checked, ${stalls} without a kick; flag matched the escapement ${agree}/${checks} (${(100*agree/checks).toFixed(2)}%)`);
