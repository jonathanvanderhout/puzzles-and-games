// Render a real run's ticks to stereo WAVs, old way (every tick) vs clustered:
//   node tools/mixwav.mjs [cols] [rows] [secs]   → test-output/*.wav
import RAPIER from '@dimforge/rapier2d-compat';
import { writeFileSync } from 'fs';
import { OUT } from '../tests/out.mjs';
import { P } from '../src/config/params.js';
import { createSim, orderParam, rng } from '../src/sim/world.js';
import { heightAt } from '../src/sim/calibrate.js';
import { renderTick, clusterTicks, clusterVoice } from '../src/audio/tick.js';
await RAPIER.init();
const cols = +(process.argv[2]||12), rows = +(process.argv[3]||12), secs = +(process.argv[4]||90);
const Q = {...P, cols, rows}, N = cols*rows, sr = 44100;
const hs = Array.from({length:N}, (_,i)=> heightAt(Q, Q.tempo*(1 + (rng(7919+i*101)()*2-1)*Q.tempoSpread/100)));
const sim = createSim(Q, hs, 1);
const ticks = [], rs = [];
for(let s=1;s<=Q.rate*secs;s++){
  sim.step();
  for(const e of sim.events){ const c = sim.mets[e.i].c; ticks.push({when:e.t, pan: cols>1 ? (c/(cols-1))*1.4-0.7 : 0}); }
  sim.events.length = 0;
  if(s % (Q.rate*10) === 0) rs.push(orderParam(sim.mets, Q).r.toFixed(2));
}
console.log(`${cols}x${rows}, ${secs}s: in-step r every 10 s: ${rs.join(' ')}`);
const weights = [0, 0.35, 0.7, 1].map(w => renderTick(sr, w));
function mix(voices){        // voices: [{when, pan, gain, buf}]
  const L = new Float32Array(Math.ceil(sr*(secs+0.2))), R = new Float32Array(L.length);
  for(const v of voices){
    const i0 = Math.round(v.when*sr), gl = v.gain*Math.cos((v.pan+1)*Math.PI/4), gr = v.gain*Math.sin((v.pan+1)*Math.PI/4);
    for(let k=0;k<v.buf.length && i0+k<L.length;k++){ L[i0+k] += v.buf[k]*gl; R[i0+k] += v.buf[k]*gr; }
  }
  return [L, R];
}
function write(name, [L, R], master){
  let peak = 0; for(let i=0;i<L.length;i++) peak = Math.max(peak, Math.abs(L[i]*master), Math.abs(R[i]*master));
  const b = Buffer.alloc(44 + L.length*4);
  b.write('RIFF',0); b.writeUInt32LE(36+L.length*4,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20); b.writeUInt16LE(2,22); b.writeUInt32LE(sr,24); b.writeUInt32LE(sr*4,28);
  b.writeUInt16LE(4,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(L.length*4,40);
  const sat = x => Math.tanh(x*master);                       // stand-in for the browser's compressor
  for(let i=0;i<L.length;i++){ b.writeInt16LE(Math.round(sat(L[i])*32767), 44+i*4); b.writeInt16LE(Math.round(sat(R[i])*32767), 46+i*4); }
  writeFileSync(`${OUT}/${name}.wav`, b);
  console.log(`  ${OUT}/${name}.wav  voices ${name.includes('old') ? ticks.length : '—'}  peak before limiting ${peak.toFixed(2)}`);
}
// old: every tick its own voice at 0.9/√N
write(`${cols}x${rows}-old`, mix(ticks.map(t => ({...t, gain:0.9/Math.sqrt(N), buf:weights[0]}))), 0.8);
// new: clustered
const cl = clusterTicks(ticks);
write(`${cols}x${rows}-clustered`, mix(cl.map(c => { const v = clusterVoice(c.n, N); return {when:c.when, pan:c.pan, gain:v.gain, buf:weights[v.weight]}; })), 0.8);
const early = cl.filter(c => c.when < 15), late = cl.filter(c => c.when > secs-15);
const avg = a => (a.reduce((s,c)=>s+c.n,0)/a.length).toFixed(1);
console.log(`  clusters: first 15 s ${early.length} (avg ${avg(early)} ticks each) → last 15 s ${late.length} (avg ${avg(late)} each); ${ticks.length} ticks → ${cl.length} sounds`);
