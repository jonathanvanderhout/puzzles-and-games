// Hunt for "in sync" while some metronome isn't really ticking.
// Uses the display's own sync rule (copied from draw.js trackSync) and checks
// it against the escapement's record: no kick for over a period = not ticking.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, orderParam, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
function scan(label, over, slowOne = null, secs = 120){
  const Q = {...P, ...over}, n = Q.cols*Q.rows;
  const hs = Array.from({length:n}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(7919+i*101)()*2-1)*Q.tempoSpread/100)));
  if(slowOne != null) hs[1] = slowOne;
  const sim = createSim(Q, hs, 1);
  const hist = [], st = {at:null}; let nextH = 0, bad = 0, badMax = 0, firstBad = null, synced = 0;
  const lastKick = new Array(n).fill(0);
  for(let s=1;s<=Q.rate*secs;s++){
    sim.step();
    for(const e of sim.events) lastKick[e.i] = e.t; sim.events.length = 0;
    if(sim.t >= nextH){ hist.push({t:sim.t, r:orderParam(sim.mets).r}); nextH = sim.t + 0.1; }
    if(s % 8) continue;                              // ~ a frame
    // --- the display's rule
    const all = sim.mets.every(m => m.ticking);
    if(!all) st.notAllSince = st.notAllSince ?? sim.t; else st.notAllSince = null;
    const t1 = hist[hist.length-1].t; let rs=0, rn=0; for(let i=hist.length-1;i>=0&&hist[i].t>t1-3;i--){ rs+=hist[i].r; rn++; }
    const r3 = rs/rn;
    if(st.at === null && all && n >= 2 && sim.t > 3 && r3 > 0.95) st.at = sim.t;
    else if(st.at !== null && (r3 < 0.8 || (st.notAllSince != null && sim.t - st.notAllSince > 1.5))) st.at = null;
    // --- ground truth: anyone without a kick for 1.5 periods?
    const truthQuiet = Q.escOn !== 'on' ? n : sim.mets.filter(m => sim.t - lastKick[m.i] > 1.5*2*Math.PI/m.props.omega).length;
    if(st.at !== null){ synced++; if(truthQuiet > 0){ bad++; badMax = Math.max(badMax, truthQuiet); firstBad ??= sim.t; } }
  }
  console.log(`${label.padEnd(28)} frames 'in sync' ${synced}, of which with a really-stopped metronome: ${bad}${bad ? ` (first at ${firstBad.toFixed(1)} s, up to ${badMax})` : ''}`);
}
scan('default', {});
scan('one slowed to stall', {}, 9);
scan('12x12', {cols:12, rows:12}, null, 90);
scan('12x12 light cases', {cols:12, rows:12, caseMass:5, boardMass:5}, null, 90);
scan('weak kick 70', {kickJ:70});
scan('damping 0.5', {dampBeta:0.5});
scan('energy model', {escapement:'energy'});
scan('escapement off', {escOn:'off'});
scan('pure physics', {escOn:'off', pivotFricOn:'off', rollFricOn:'off'});
