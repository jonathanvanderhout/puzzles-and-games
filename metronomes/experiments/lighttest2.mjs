import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim } from '../src/sim/world.js';
await RAPIER.init();
function stable(over, secs = 10){
  const Q = {...P, cols:12, rows:12, ...over};
  const sim = createSim(Q, Array(144).fill(4.2), 1);
  let maxErr = 0; const t0 = performance.now();
  for(let s=1;s<=Q.rate*secs;s++){
    sim.step();
    const a = sim.mets[0].body.angvel();
    if(!isFinite(a) || Math.abs(a) > 1000) return `BLOWS UP at ${sim.t.toFixed(2)} s`;
    if(s % 48 === 0){ const b = sim.board.translation();
      for(const m of sim.mets){ const p = m.body.translation(); maxErr = Math.max(maxErr, Math.hypot(p.x-(b.x+m.pivotLocal.x), p.y-(b.y+m.pivotLocal.y))); } }
  }
  return `stable, pivot drift ${(maxErr*10).toFixed(3)} mm, ${((performance.now()-t0)/secs).toFixed(0)} ms/sim-s`;
}
for(const [lab, o] of [['iters 4', {}], ['iters 8', {iters:8}], ['iters 16', {iters:16}], ['rate 960', {rate:960}], ['rate 960 iters 8', {rate:960, iters:8}]])
  console.log(`case 5g, board 5g, ${lab}: ${stable({caseMass:5, boardMass:5, ...o})}`);
