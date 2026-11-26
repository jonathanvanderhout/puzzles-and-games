// Is the centre of mass really still? Long run: CM drift, recoil mean, recoil range.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim } from '../src/sim/world.js';
await RAPIER.init();
for(const over of [{}, {rollFricOn:'off'}, {cols:12, rows:6}]){
  const Q = {...P, ...over}, n = Q.cols*Q.rows;
  const sim = createSim(Q, Array(n).fill(4.2), 1);
  let cmMin = 1e9, cmMax = -1e9, recSum = 0, recN = 0, recMax = 0, bxMin = 1e9, bxMax = -1e9;
  const cms = [];
  for(let s=1;s<=Q.rate*120;s++){
    sim.step();
    if(s % 8) continue;
    const cm = sim.cmX(), rec = sim.recoil(), bx = sim.boardX();
    cmMin = Math.min(cmMin, cm); cmMax = Math.max(cmMax, cm); bxMin = Math.min(bxMin, bx); bxMax = Math.max(bxMax, bx);
    recSum += rec; recN++; recMax = Math.max(recMax, Math.abs(rec));
    if(s % (Q.rate*20) === 0) cms.push((cm*10).toFixed(2));
  }
  console.log(`${JSON.stringify(over)}: CM range ${((cmMax-cmMin)*10).toFixed(2)} mm (every 20 s: ${cms.join(', ')} mm); board range ${((bxMax-bxMin)*10).toFixed(2)} mm; recoil mean ${(recSum/recN*10).toFixed(3)} mm, max ${(recMax*10).toFixed(2)} mm`);
}
