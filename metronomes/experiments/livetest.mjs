// Live-edit drift + pure-Rapier mode: node experiments/livetest.mjs
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, DEG } from '../src/sim/world.js';
await RAPIER.init();
// fiddle with knobs while running (heights + masses), no rolling friction
for(const steady of [false, true]){
  const Q = {...P, rollFricOn:'off'}; const hs = Array(5).fill(Q.heightBase);
  const sim = createSim(Q, hs, 1);
  for(let s=0;s<Q.rate*20;s++){
    sim.step();
    if(s % 30 === 0 && s < Q.rate*10){         // 10 s of dragging sliders
      const i = (s/30) % 5; sim.setHeight(i, 3 + 4*Math.random());
      Q.boardMass = 10 + 60*Math.random(); sim.apply('boardMass');
      if(steady) sim.steady();
    }
  }
  console.log(`edits, steady=${steady}: board drift speed after ${sim.board.linvel().x.toFixed(2)} cm/s, moved ${(sim.boardX()).toFixed(1)} cm`);
}
// pure Rapier: no kick, no pivot friction, no rolling friction → swing should hold
const Q = {...P, escOn:'off', pivotFricOn:'off', rollFricOn:'off'};
const sim = createSim(Q, Array(5).fill(Q.heightBase), 2);
const amps = [];
for(let s=1;s<=Q.rate*60;s++){ sim.step(); if(s%(Q.rate*15)===0) amps.push(sim.mets.map(m=>(m.amp/DEG).toFixed(1)).join('/')); }
console.log('pure Rapier swings every 15 s:', amps.join('  |  '), ' ticks:', sim.events.length);
