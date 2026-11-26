// Does the escapement (kick) cost anything? Step time with it on vs off.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
await RAPIER.init();
for(const [cols, rows] of [[5, 1], [12, 12]]){
  for(const escOn of ['on', 'off', 'on']){
    const Q = {...P, cols, rows, escOn}, N = cols*rows;
    const hs = Array.from({length:N}, (_, i) => heightAt(Q, Q.tempo*(1 + (rng(7919 + i*101)()*2 - 1)*Q.tempoSpread/100)));
    const sim = createSim(Q, hs, 1);
    for(let i = 0; i < 2000; i++){ sim.step(); sim.events.length = 0; }
    const n = cols*rows > 20 ? 3000 : 20000, t0 = performance.now();
    for(let i = 0; i < n; i++){ sim.step(); sim.events.length = 0; }
    const us = (performance.now() - t0)/n*1000;
    console.log(`${cols}x${rows} kick ${escOn}: ${us.toFixed(1)} µs/step → ${(us*8/1000).toFixed(2)} ms per 60fps frame`);
  }
}
