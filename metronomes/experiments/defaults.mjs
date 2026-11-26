// Pick snappier defaults: lock time + any stopped metronomes, per case mass.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, orderParam, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
function lock(over, cols, rows, seed, secs=120){
  const Q = {...P, tempoSpread:0.2, ...over, cols, rows}, n = cols*rows;
  const hs = Array.from({length:n}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(seed*7919+i*101)()*2-1)*Q.tempoSpread/100)));
  const sim = createSim(Q, hs, seed); let sum=0,k=0,lockT=null, minTick = n;
  for(let s=1;s<=Q.rate*secs;s++){ sim.step();
    if(s%24===0){ sum+=orderParam(sim.mets).r; k++; if(sim.t>5) minTick = Math.min(minTick, sim.mets.filter(m=>m.ticking).length); }
    if(s%(Q.rate*2)===0){ const r=sum/k; sum=0;k=0; if(r>0.95){ if(lockT===null) lockT=sim.t; } else lockT=null; } }
  return `${lockT===null?' --':String(Math.round(lockT)).padStart(3)}s${minTick<n?` (min ticking ${minTick}/${n})`:''}`;
}
for(const cm of [25, 18, 15, 12]){
  const r5 = [1,2,3].map(s=>lock({caseMass:cm},5,1,s)).join(' ');
  console.log(`case ${cm} g: 5x1 ${r5} | 12x12 ${lock({caseMass:cm},12,12,1,90)}`);
}
