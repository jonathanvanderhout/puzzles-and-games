// The tick → speaker path under controlled frame timing. Real sim, real
// tick.js scheduler, fake audio clock; the frame loop mirrors main.js.
// Reports how unevenly locked beats come out of the speakers.
//   node tools/audiopath.mjs cols rows scenario     scenario: smooth | stalls | cpu
import RAPIER from '@dimforge/rapier2d-compat';
const fake = {t: 0};
class Node { connect(n){ return n; } }
class FakeAC {
  constructor(){ this.sampleRate = 48000; this.state = 'running'; this.destination = new Node(); }
  get currentTime(){ return Math.floor(fake.t*48000/128)*128/48000; }   // advances in render quanta
  createDynamicsCompressor(){ const n = new Node(); for(const k of ['threshold','knee','ratio','attack','release']) n[k] = {value:0}; return n; }
  createGain(){ const n = new Node(); n.gain = {value:1, setTargetAtTime(){}}; return n; }
  createBuffer(c, len){ const d = new Float32Array(len); return {getChannelData: () => d}; }
  createBufferSource(){ const n = new Node(); n.playbackRate = {value:1}; n.start = w => played.push({w, now:this.currentTime}); return n; }
  createStereoPanner(){ const n = new Node(); n.pan = {value:0}; return n; }
  resume(){}
}
globalThis.window = {AudioContext: FakeAC};
const played = [];
const { P } = await import('../src/config/params.js');
const { createSim, rng } = await import('../src/sim/world.js');
const { heightAt } = await import('../src/sim/calibrate.js');
const T = await import('../src/audio/tick.js');
await RAPIER.init();
const cols = +process.argv[2] || 5, rows = +process.argv[3] || 1, scen = process.argv[4] || 'smooth';
const Q = {...P, cols, rows, ...(process.env.BETA ? {dampBeta: +process.env.BETA} : {})}, N = cols*rows;
const hs = Array.from({length:N}, (_, i) => heightAt(Q, Q.tempo*(1 + (rng(7919 + i*101)()*2 - 1)*Q.tempoSpread/100)));
const sim = createSim(Q, hs, 1);
// lock first, silently
while(sim.t < 70){ sim.step(); sim.events.length = 0; sim.stopHits.length = 0; }
T.unlockAudio();
// ms per step; 'cpu': a big rack on a slow machine, ~70% of real time fits the budget (with a little per-step noise)
const STEP_COST = scen === 'cpu' ? 12/(Q.rate/60)/0.7 : 0.002;
let lastWork = 0;
const FRAME_BUDGET_MS = 12, stepDt = 1/Q.rate;
let stopN = 0, acc = 0, effSpeed = 1, now = 0, lastStall = 0, simTicks = [];
const truth = [];          // [simT of each beat's first tick]
for(let f = 0; f < 60*40; f++){
  let dtFrame = Math.max(1/60, (lastWork + 3)/1000);       // a frame lasts as long as its work (+3 ms drawing)
  if(scen === 'cpu') dtFrame = Math.ceil(dtFrame*60 - 1e-9)/60;   // vsync: whole frames
  if(scen === 'stalls' && now - lastStall > 3){ dtFrame += 0.06 + 0.1*((f*7919)%3)/2; lastStall = now; }   // 60/110/160 ms hiccups
  now += dtFrame; fake.t = now;
  const dtReal = Math.min(dtFrame, 0.1);
  acc += dtReal*Q.speed;
  const t0 = sim.t; let steps = 0, behind = false, work = 0;
  while(acc >= stepDt){
    if((steps & 15) === 0 && work > FRAME_BUDGET_MS){ behind = true; break; }
    sim.step(); acc -= stepDt; steps++; work += STEP_COST*(1 + 0.3*Math.sin(steps*1.7 + f));
  }
  if(behind) acc = 0;
  lastWork = work;
  effSpeed += ((sim.t - t0)/dtReal - effSpeed)*0.05;
  const slow = effSpeed < Q.speed*0.9;
  T.syncClock(sim.t + acc, slow ? effSpeed : Q.speed);
  for(const ev of sim.events){ T.queueTick(ev.t, 0); simTicks.push(ev.t); }
  T.pump(N, sim.t);
  stopN += sim.stopHits.length; T.playStopHits(sim.stopHits, N); sim.stopHits.length = 0;
  sim.events.length = 0;
}
// beats in sim time (gap > 50 ms) vs the clusters actually started
simTicks.sort((a, b) => a - b);
const beats = [simTicks[0]]; for(let i = 1; i < simTicks.length; i++) if(simTicks[i] - simTicks[i-1] > 0.05) beats.push(simTicks[i]);
const plays = T.stats.plays.slice(-1e9);
const startAt = plays.map(p => Math.max(p.when, p.at));
const late = plays.filter(p => p.at > p.when + 1e-9).length;
// audio interval vs the sim interval it should reproduce (scaled by the speed actually run)
const iv = []; for(let i = 1; i < startAt.length; i++) iv.push((startAt[i] - startAt[i-1])*1000);
const med = [...iv].sort((a, b) => a - b)[iv.length >> 1];
const dev = iv.map(x => Math.abs(x - med)).sort((a, b) => a - b);
const sizes = {}; for(const p of plays) sizes[p.n] = (sizes[p.n] || 0) + 1;
console.log(`${cols}x${rows} ${scen}: sim beats ${beats.length}, played ${plays.length} (sizes ${JSON.stringify(sizes)}), late ${late}; interval median ${med.toFixed(1)} ms, |dev| p50 ${dev[dev.length>>1].toFixed(2)} p90 ${dev[Math.floor(dev.length*0.9)].toFixed(2)} max ${dev[dev.length-1].toFixed(1)} ms; effSpeed ${effSpeed.toFixed(2)}`);
console.log("  re-anchors", T.stats.anchors);
console.log(`  stop hits ${stopN}, audio voices started ${played.length} over ${(now).toFixed(0)} s (${(played.length/now).toFixed(1)}/s); late starts ${played.filter(p => p.w < p.now + 1e-9 && p.w > 0).length}, far-future starts ${played.filter(p => p.w > p.now + 1).length}`);
