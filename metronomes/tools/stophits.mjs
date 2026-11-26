// How many end-stop clacks per second, and how weak? node tools/stophits.mjs cols rows dampBeta [kick]
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
const [cols, rows, beta, kick] = [+process.argv[2] || 5, +process.argv[3] || 1, +(process.argv[4] ?? 0), process.argv[5]];
const Q = {...P, cols, rows, dampBeta: beta, ...(kick ? {kickJ: +kick} : {})}, N = cols*rows;
const hs = Array.from({length:N}, (_, i) => heightAt(Q, Q.tempo*(1 + (rng(7919 + i*101)()*2 - 1)*Q.tempoSpread/100)));
const sim = createSim(Q, hs, 1);
for(let sec = 1; sec <= 40; sec++){
  let ticks = 0;
  for(let s = 0; s < Q.rate; s++){ sim.step(); ticks += sim.events.length; sim.events.length = 0; }
  const h = sim.stopHits.splice(0);
  if(sec % 4 === 0 || h.length > 50){
    const weak = h.filter(x => x.strength < 0.05).length;
    const per = {}; for(const x of h) per[x.i] = (per[x.i] || 0) + 1;
    console.log(`t=${sec}s ticks ${ticks} stopHits ${h.length} (weak<0.05: ${weak}) max per metronome ${Math.max(0, ...Object.values(per))}`);
  }
}
