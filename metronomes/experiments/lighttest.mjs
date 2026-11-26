// Big racks with very light cases/board: does the sim stay finite? node experiments/lighttest.mjs
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, DEG } from '../src/sim/world.js';
await RAPIER.init();
function run(label, over, secs = 20, live){
  const Q = {...P, ...over}, n = Q.cols*Q.rows;
  let sim;
  try {
    sim = createSim(Q, Array(n).fill(4.2), 1);
    for(let s=1;s<=Q.rate*secs;s++){
      if(live && s === Q.rate*2){ Object.assign(Q, live); for(const k in live) sim.apply(k); sim.steady(); }
      sim.step();
      const v = sim.board.linvel().x, a = sim.mets[0].body.angvel();
      if(!isFinite(v) || !isFinite(a) || Math.abs(a) > 1000){
        console.log(`${label}: BLEW UP at t=${sim.t.toFixed(2)}s (board v=${v}, ω=${a})`); return; }
    }
    const amps = sim.mets.map(m => m.amp/DEG); 
    console.log(`${label}: ok, board v ${sim.board.linvel().x.toFixed(2)} cm/s, swing ${Math.min(...amps).toFixed(0)}–${Math.max(...amps).toFixed(0)}°`);
  } catch(e){ console.log(`${label}: THREW ${e}`); }
}
run('12x12 default', {cols:12, rows:12});
run('12x12 case 5g', {cols:12, rows:12, caseMass:5});
run('12x12 case 5g board 5g', {cols:12, rows:12, caseMass:5, boardMass:5});
run('12x6 case 5g', {cols:12, rows:6, caseMass:5});
run('5x1 case 5g board 5g', {cols:5, rows:1, caseMass:5, boardMass:5});
run('12x12 live case→5g', {cols:12, rows:12}, 20, {caseMass:5});
