// Locked beats vs the sound clustering: how often does one beat play as more
// than one tick?  node experiments/beatsplit.mjs cols rows [seeds]
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
import { clusterTicks } from '../src/audio/tick.js';
await RAPIER.init();
const cols = +process.argv[2] || 5, rows = +process.argv[3] || 1, seeds = +process.argv[4] || 3;
const Q = {...P, cols, rows}, N = cols*rows;
for(let seed = 1; seed <= seeds; seed++){
  const hs = Array.from({length:N}, (_, i) => heightAt(Q, Q.tempo*(1 + (rng(seed*7919 + i*101)()*2 - 1)*Q.tempoSpread/100)));
  const sim = createSim(Q, hs, seed), ev = [];
  for(let s = 1; s <= Q.rate*100; s++){ sim.step(); for(const e of sim.events) if(e.t > 70) ev.push(e); sim.events.length = 0; }
  ev.sort((a, b) => a.t - b.t);
  const beats = []; let b = [ev[0]];
  for(let i = 1; i < ev.length; i++){ if(ev[i].t - ev[i-1].t > 0.05){ beats.push(b); b = []; } b.push(ev[i]); } beats.push(b);
  let split = 0, full = 0; const gapsL = [], gapsR = [], widths = {'-1':[], '1':[]};
  for(const bt of beats){
    const cl = clusterTicks(bt.map(e => ({when:e.t, pan:0})));
    if(cl.length > 1) split++; if(bt.length === N) full++;
    widths[bt[0].side].push((bt[bt.length-1].t - bt[0].t)*1000);
    for(let i = 1; i < bt.length; i++) (bt[0].side > 0 ? gapsR : gapsL).push((bt[i].t - bt[i-1].t)*1000);
  }
  const mx = a => Math.max(...a).toFixed(2), md = a => [...a].sort((x, y) => x - y)[a.length >> 1].toFixed(2);
  const iv = []; for(let i = 1; i < beats.length; i++) iv.push((beats[i][0].t - beats[i-1][0].t)*1000);
  console.log(`${cols}x${rows} seed ${seed}: ${beats.length} beats, ${full} with all ${N}, SPLIT ${split}; width L ${md(widths['-1'])}/${mx(widths['-1'])} R ${md(widths['1'])}/${mx(widths['1'])} ms; max gap L ${mx(gapsL)} R ${mx(gapsR)}; beat interval ${Math.min(...iv).toFixed(1)}–${Math.max(...iv).toFixed(1)} ms`);
}
