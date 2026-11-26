// 1) board = centre of mass + recoil: the CM should be smooth (no swing-rate wiggle)
// 2) status flags vs ground truth on a rack where some metronomes stop
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, DEG } from '../src/sim/world.js';
await RAPIER.init();
{
  const sim = createSim(P, Array(5).fill(4.2), 1);
  let maxBoardStep = 0, maxCmStep = 0, pb = null, pc = null, wig = 0;
  for(let s=1;s<=P.rate*60;s++){
    sim.step();
    if(s % 8 === 0){                       // every ~17 ms, like a frame
      const b = sim.boardX(), c = sim.cmX();
      if(pb != null && sim.t > 5){ maxBoardStep = Math.max(maxBoardStep, Math.abs(b-pb)); maxCmStep = Math.max(maxCmStep, Math.abs(c-pc)); }
      pb = b; pc = c; if(sim.t > 5) wig = Math.max(wig, Math.abs(sim.recoil()));
    }
  }
  console.log(`per-frame movement: board up to ${(maxBoardStep*10).toFixed(3)} mm, centre of mass up to ${(maxCmStep*10).toFixed(4)} mm; recoil amplitude ${(wig*10).toFixed(2)} mm`);
}
{
  const Q = {...P, cols:12, rows:12, caseMass:5};
  const sim = createSim(Q, Array(144).fill(4.2), 1);
  for(let s=1;s<=Q.rate*(+process.argv[2]||40);s++) sim.step();
  // ground truth over the next 2 s: did it tick? did it swing?
  const ticked = new Set(), maxTh = new Array(144).fill(0);
  for(let s=1;s<=Q.rate*2;s++){ sim.step(); for(const e of sim.events) ticked.add(e.i); sim.events.length=0; sim.mets.forEach((m,i)=>maxTh[i]=Math.max(maxTh[i],Math.abs(m.th))); }
  let tickAgree = 0, oldMetricWrong = 0;
  sim.mets.forEach((m,i)=>{ if(m.ticking === ticked.has(i)) tickAgree++; if((m.amp >= Q.thetaC*DEG) !== ticked.has(i)) oldMetricWrong++; });
  const nTick = sim.mets.filter(m=>m.ticking).length, nSwing = sim.mets.filter(m=>m.swinging).length;
  console.log(`12x12, 5 g cases at ${(+process.argv[2]||40)+2} s: ticking ${nTick}, swinging ${nSwing}, actually ticked in next 2 s: ${ticked.size}; flag agrees ${tickAgree}/144`);
}
