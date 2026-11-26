// Do the experiments do what their captions will say? Mean r over the last 30 s of 120 s.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, orderParam, measuredTpm, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
function run(label, set, after = {}, secs = 120){
  const res = [];
  for(const seed of [1, 2]){
    const Q = {...P, ...set}, n = Q.cols*Q.rows;
    const hs = Array.from({length:n}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(seed*7919+i*101)()*2-1)*Q.tempoSpread/100)));
    Object.assign(Q, after);
    const sim = createSim(Q, hs, seed); let sum = 0, k = 0, lock = null;
    for(let s=1;s<=Q.rate*secs;s++){ sim.step(); if(s%48===0){ const r = orderParam(sim.mets).r; if(sim.t > secs-30){ sum += r; k++; } } }
    res.push(`r ${(sum/k).toFixed(2)}, ${measuredTpm(sim.mets[0]).toFixed(0)}/min`);
  }
  console.log(label.padEnd(16), res.join(' | '));
}
// run('classic', {});
// run('bolted', {platform:'fixed'});
run('different 3%', {tempoSpread:3}); run('different 5%', {tempoSpread:5});
// run('moon', {}, {gravity:1.62});
// run('pure', {escOn:'off', pivotFricOn:'off', rollFricOn:'off'});
