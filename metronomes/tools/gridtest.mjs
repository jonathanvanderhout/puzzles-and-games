// Does a big rack synchronize? node tools/gridtest.mjs [cols] [rows] [secs]
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, orderParam, rng } from '../src/sim/world.js';
await RAPIER.init();
const cols = +(process.argv[2]||12), rows = +(process.argv[3]||12), secs = +(process.argv[4]||360);
for(const platform of ['rolling', 'fixed']){
  const Q = {...P, cols, rows, platform};
  const r = rng(104729), hs = Array.from({length:cols*rows}, ()=> P.heightBase + (r()*2-1)*P.heightSpread);
  const sim = createSim(Q, hs, 1);
  let sum=0, k=0; const out=[];
  for(let s=1;s<=Q.rate*secs;s++){ sim.step(); if(s%24===0){ sum+=orderParam(sim.mets,Q).r; k++; } if(s%(Q.rate*30)===0){ out.push((sum/k).toFixed(2)); sum=0;k=0; } }
  console.log(`${cols}x${rows} ${platform.padEnd(7)} r per 30 s: ${out.join(' ')}`);
}
