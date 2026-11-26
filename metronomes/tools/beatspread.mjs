// Width (ms) of each beat once locked: node tools/beatspread.mjs cols rows
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
const cols=+process.argv[2], rows=+process.argv[3], Q={...P, cols, rows}, N=cols*rows;
const hs = Array.from({length:N}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(7919+i*101)()*2-1)*Q.tempoSpread/100)));
const sim = createSim(Q, hs, 1); const t=[];
for(let s=1;s<=Q.rate*90;s++){ sim.step(); for(const e of sim.events) if(e.t>70) t.push(e.t); sim.events.length=0; }
t.sort((a,b)=>a-b);
// split into beats at gaps > 50 ms
const beats=[]; let b=[t[0]]; for(let i=1;i<t.length;i++){ if(t[i]-t[i-1]>0.05){ beats.push(b); b=[]; } b.push(t[i]); } beats.push(b);
const w = beats.map(b=>(b[b.length-1]-b[0])*1000).sort((a,b)=>a-b);
const gaps=[]; for(const b of beats) for(let i=1;i<b.length;i++) gaps.push((b[i]-b[i-1])*1000); gaps.sort((a,b)=>a-b);
console.log(`${cols}x${rows}: ${beats.length} beats, ticks/beat ${(t.length/beats.length).toFixed(1)}, beat width ms median ${w[w.length>>1].toFixed(1)} max ${w[w.length-1].toFixed(1)}; gap within beat median ${gaps[gaps.length>>1].toFixed(2)} max ${gaps[gaps.length-1].toFixed(2)} ms`);
