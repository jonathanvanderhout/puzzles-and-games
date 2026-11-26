// Offline cluster sizes over time windows for a 12x12 run (same heights/seed as the page)
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
import { clusterTicks } from '../src/audio/tick.js';
await RAPIER.init();
const Q = {...P, cols:12, rows:12}, N = 144;
const hs = Array.from({length:N}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(7919+i*101)()*2-1)*Q.tempoSpread/100)));
const sim = createSim(Q, hs, 1); const ticks=[];
for(let s=1;s<=Q.rate*90;s++){ sim.step(); for(const e of sim.events) ticks.push({when:e.t, pan:0}); sim.events.length=0; }
ticks.sort((a,b)=>a.when-b.when);
for(const [a,b] of [[45,50],[55,60],[85,90]]) console.log(`${a}-${b}s:`, clusterTicks(ticks.filter(t=>t.when>=a&&t.when<b)).map(c=>c.n).join(' '));
