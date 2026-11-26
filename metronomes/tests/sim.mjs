// Headless physics checks (no DOM): node tests/sim.mjs
//  1. one metronome on a fixed table: measured tempo vs the small-angle
//     formula (large swings run a few % slow, as real pendulums do), and the
//     steady swing the escapement settles to
//  2. the default 5-metronome setup on rolling cans vs on a fixed board:
//     the cans should pull them into step (r → ~1), the fixed board shouldn't
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, measuredTpm, orderParam, DEG, rng } from '../src/sim/world.js';
await RAPIER.init();

console.log('1) single metronome, fixed table');
for(const esc of ['impulse', 'energy']) for(const s of [2, 4.6, 8, 10]){
  const Q = {...P, platform:'fixed', cols:1, rows:1, escapement:esc};
  const sim = createSim(Q, [s], 1);
  for(let i=0;i<Q.rate*30;i++) sim.step();
  const m = sim.mets[0];
  console.log(`  ${esc.padEnd(7)} weight ${String(s).padEnd(3)}cm  formula ${m.props.tpm.toFixed(1)}/min  measured ${measuredTpm(m).toFixed(1)}/min  swing ${(m.amp/DEG).toFixed(1)}°`);
}

console.log('2) default setup, mean r over the last 60 s of 240 s');
let ok = true;
for(const plat of ['rolling', 'fixed']){
  const rs = [];
  for(const seed of [1, 2, 3]){
    const r = rng(seed*104729), hs = Array.from({length:P.cols*P.rows}, ()=> P.heightBase + (r()*2-1)*P.heightSpread);
    const Q = {...P, platform:plat}; const sim = createSim(Q, hs, seed);
    let sum = 0, k = 0;
    for(let s=1;s<=Q.rate*240;s++){ sim.step(); if(sim.t > 180 && s%48===0){ sum += orderParam(sim.mets,Q).r; k++; } }
    rs.push(sum/k);
  }
  console.log(`  ${plat.padEnd(8)} ${rs.map(r=>r.toFixed(2)).join('  ')}`);
  if(plat==='rolling' && Math.min(...rs) < 0.9) ok = false;
  if(plat==='fixed' && Math.max(...rs) > 0.9) ok = false;
}
console.log(ok ? 'PASS: cans synchronize, fixed board does not' : 'FAIL');
process.exit(ok ? 0 : 1);
