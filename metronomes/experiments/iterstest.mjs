// Is 2 solver iterations as accurate as 4? Joint error, tempo, sync, cost.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, measuredTpm, orderParam, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
for(const iters of [4, 2, 1]){
  const Q = {...P, iters, cols:12, rows:12};
  const hs = Array.from({length:144}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(7919+i*101)()*2-1)*Q.tempoSpread/100)));
  const sim = createSim(Q, hs, 1);
  let maxErr = 0, sumR = 0, k = 0; const t0 = performance.now();
  for(let s=1;s<=Q.rate*60;s++){
    sim.step();
    if(s % 48 === 0){
      const b = sim.board.translation();
      for(const m of sim.mets){ const p = m.body.translation();   // pivot should sit exactly on its case
        maxErr = Math.max(maxErr, Math.hypot(p.x - (b.x + m.pivotLocal.x), p.y - (b.y + m.pivotLocal.y))); }
      if(sim.t > 40){ sumR += orderParam(sim.mets, Q).r; k++; }
    }
  }
  const ms = (performance.now()-t0)/60;
  const tp = sim.mets.map(measuredTpm); const avg = tp.reduce((a,b)=>a+b)/tp.length;
  console.log(`iters ${iters}: ${ms.toFixed(0)} ms/sim-s, worst pivot drift ${(maxErr*10).toFixed(4)} mm, mean r 40–60 s ${(sumR/k).toFixed(3)}, locked tempo ${avg.toFixed(2)}/min`);
}
