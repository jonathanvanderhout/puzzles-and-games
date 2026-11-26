// How much tempo difference still locks? node tools/spreadtest.mjs
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, orderParam, rng } from '../src/sim/world.js';
import { heightForTempo } from '../src/sim/pendulum.js';
await RAPIER.init();
for(const spread of [0.5, 1, 1.5, 2, 3, 4]){
  const res = [];
  for(const seed of [1,2,3]){
    const hs = Array.from({length:5}, (_,i)=> heightForTempo(P, P.tempo*(1 + (rng(seed*7919+i*101)()*2-1)*spread/100)));
    const sim = createSim(P, hs, seed); let sum=0,k=0;
    for(let s=1;s<=P.rate*150;s++){ sim.step(); if(sim.t>90 && s%24===0){ sum+=orderParam(sim.mets,P).r; k++; } }
    res.push((sum/k).toFixed(2));
  }
  console.log(`spread ±${spread}%: mean r (90–150 s) ${res.join(' ')}`);
}
