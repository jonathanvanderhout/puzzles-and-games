// Sound: one kind of tick, every metronome the same.
//
// Ticks are scheduled on the audio clock at the moment they happened in sim
// time, so you hear real timing differences.
//
// CLUSTERING. Ticks closer than CHAIN_GAP (7 ms) to the previous one are
// played as ONE tick, not as a pile of copies, up to CHAIN_SPAN (20 ms) per
// cluster. Overlapping copies of the same click a few ms apart comb-filter
// into a phasey smear: that's what made 144 sound odd. The ear hears ticks
// that close as one event anyway. Measured (tools/beatspread.mjs): a locked beat
// is 6–12.5 ms wide with ≤4 ms between ticks (the faster metronomes lead a
// little), so a locked group collapses to exactly one tick per beat, while the
// span cap keeps a scattered rack from chaining into one endless smear. A cluster:
//   - plays at its first tick (the onset is what the ear locks on to)
//   - is panned to its members' average position
//   - is louder the more of the group it holds, √(count/N): scattered ticks
//     are small, a fully locked group lands at full volume
//   - gets FULLER as it gathers more of the group: a little more low wooden
//     body and a slightly longer ring (4 pre-rendered weights of tick). A
//     scattered rack sounds like light rain; as it locks, the rain collapses
//     into one solid tock.
//
// The tick itself is synthesised the way a mechanical one is made: a very
// short noise burst (the escape-wheel tooth striking the pallet) rung through
// resonant filters (the wooden case and the movement), plus a bit of the raw
// strike. Dry and short: a click, not a beep.

export const CHAIN_GAP = 0.007;        // s: a tick this close to the previous one joins its cluster
export const CHAIN_SPAN = 0.020;       // s: …but a cluster never spans more than this
const LOOKAHEAD = 0.08;                // s: schedule this far ahead: room for a slow frame (144 bodies) to deliver a beat's stragglers
const WEIGHTS = [0, 0.35, 0.7, 1];     // the pre-rendered tick fullnesses

let ac = null, master = null, bufs = [];
let pending = [];                      // queued ticks not yet merged: {when, pan}

// [centre Hz, Q, level]: the case/movement resonances the strike rings
const MODES = [[1150, 24, 0.9], [2350, 28, 0.7], [3900, 20, 0.45], [6200, 8, 0.25]];
// extra low body that fills in as a cluster gathers more of the group
const BODY = [[560, 7, 0.55], [300, 5, 0.3]];

export function unlockAudio(){
  if(!ac){
    ac = new (window.AudioContext || window.webkitAudioContext)();
    // gentle compressor: a big locked tock swells instead of clipping
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4;
    comp.attack.value = 0.002; comp.release.value = 0.12;
    master = ac.createGain(); master.gain.value = 0.8;
    master.connect(comp).connect(ac.destination);
    bufs = WEIGHTS.map(w => {
      const d = renderTick(ac.sampleRate, w), b = ac.createBuffer(1, d.length, ac.sampleRate);
      b.getChannelData(0).set(d);
      return b;
    });
  }
  if(ac.state === 'suspended') ac.resume();
}

export const audioReady = () => !!ac && ac.state === 'running';

export function setVolume(v){ if(master) master.gain.setTargetAtTime(v, ac.currentTime, 0.02); }

// ---- pure parts (no Web Audio): shared with the offline renderer tools/mixwav.mjs

// one tick waveform; weight 0 = a single metronome, 1 = a whole locked group
export function renderTick(sr, weight = 0){
  const len = Math.floor(sr*(0.06 + 0.04*weight));
  const out = new Float32Array(len);
  // excitation: ~0.6 ms of noise with a fast decay (fixed seed: same tick every time)
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)*2 - 1;
  const ex = new Float32Array(len);
  for(let n=0;n<len;n++) ex[n] = rnd()*Math.exp(-n/(sr*0.0006));
  // resonators: RBJ constant-peak band-pass biquads; fuller ticks ring longer
  const modes = [...MODES.map(([f, Q, a]) => [f, Q*(1 + 0.5*weight), a]),
                 ...BODY.map(([f, Q, a]) => [f, Q, a*weight])];
  for(const [f, Q, a] of modes){
    if(a === 0) continue;
    const w = 2*Math.PI*f/sr, al = Math.sin(w)/(2*Q), a0 = 1 + al;
    const b0 = al/a0, b2 = -al/a0, a1 = -2*Math.cos(w)/a0, a2 = (1 - al)/a0;
    let x1=0, x2=0, y1=0, y2=0;
    for(let n=0;n<len;n++){
      const x = ex[n], y = b0*x + b2*x2 - a1*y1 - a2*y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      out[n] += a*y;
    }
  }
  // a little of the raw strike for the sharp front edge (high-passed);
  // softened on the fuller ticks so the big one is a tock, not a crack
  let lp = 0;
  const strike = 0.35*(1 - 0.5*weight);
  for(let n=0;n<len;n++){ lp += (ex[n] - lp)*0.2; out[n] += (ex[n] - lp)*strike; }
  // tail fade so the buffer ends at silence; normalise
  let peak = 0;
  for(let n=0;n<len;n++){
    if(n > len*0.7) out[n] *= (len - n)/(len*0.3);
    peak = Math.max(peak, Math.abs(out[n]));
  }
  for(let n=0;n<len;n++) out[n] = out[n]/peak*0.9;
  return out;
}

// Merge time-sorted ticks [{when, pan}] into clusters [{when, last, n, pan}].
export function clusterTicks(ticks){
  const out = [];
  let cur = null;
  for(const t of ticks){
    if(cur && t.when - cur.last <= CHAIN_GAP && t.when - cur.when <= CHAIN_SPAN){
      cur.n++; cur.panSum += t.pan; cur.last = t.when;
    } else { cur = {when:t.when, last:t.when, n:1, panSum:t.pan}; out.push(cur); }
  }
  for(const c of out){ c.pan = c.panSum/c.n; delete c.panSum; }
  return out;
}

// how a cluster of `n` out of `total` metronomes sounds: gain + which tick
export function clusterVoice(n, total){
  const frac = Math.min(1, n/Math.max(1, total));
  const gain = 0.9*Math.sqrt(frac);
  // fullness: a lone tick stays plain; it fills in as the cluster holds more of the group
  const full = n < 2 ? 0 : frac;
  let w = 0;
  for(let i=0;i<WEIGHTS.length;i++) if(Math.abs(WEIGHTS[i] - full) < Math.abs(WEIGHTS[w] - full)) w = i;
  return {gain, weight:w};
}

// ---- live scheduling

// Sim time → audio time. One steady mapping, audio = a + simT/s, re-anchored
// only on a jump (restart, speed change, a stall) and otherwise nudged
// gently (see syncClock). Mapping each frame afresh let frame jitter (a few ms) pull apart
// a beat whose ticks arrived in two different frames.
let clock = null;
// The mapping is anchored at a recent sim time t0 (audio = a + (simT − t0)/s),
// so adjusting the slope s (a CPU-limited run's speed wobbles) bends it about
// now instead of swinging every tick by (simT·Δs), which grew with run time.
export function syncClock(simNow, simPerReal){
  if(!ac) return;
  const target = ac.currentTime + LOOKAHEAD;            // where simNow (the sim time that is "now") lands
  if(!clock){ clock = {a:target, t0:simNow, s:simPerReal}; return; }
  // re-base at simNow (same line, new anchor), then steer it
  clock.a += (simNow - clock.t0)/clock.s; clock.t0 = simNow;
  const err = target - clock.a;      // > 0: behind, the look-ahead is being eaten
  // Re-anchor (one jump) when behind by half the look-ahead: after a stall, or
  // as a run turns CPU-limited. One longer beat, at the moment the picture
  // stalled too, beats seconds of ticks scheduled in the past (late, and
  // started on frame boundaries). Far ahead, or a big speed change: same.
  if(err > LOOKAHEAD/2 || err < -0.25 || Math.abs(simPerReal - clock.s) > 0.25*simPerReal){
    stats.anchors++;
    clock = {a:target, t0:simNow, s:simPerReal};
  }
  else {
    // otherwise steer gently: ≤ 0.5 ms per frame can't pull a beat apart.
    // The slope follows the speed actually achieved (it only moves when a
    // CPU-limited run's speed changes; at full speed it's just P.speed)
    clock.a += Math.max(-0.0005, Math.min(0.0005, err));
    clock.s += (simPerReal - clock.s)*0.1;
  }
}

// sim time → audio time on the current mapping (null before the clock starts)
const audioAt = simT => clock ? clock.a + (simT - clock.t0)/clock.s : null;

// queue the tick that happened at sim time simT (pan −1..1); pump() after a batch
export function queueTick(simT, pan){
  if(!ac || !clock) return;
  pending.push({when: audioAt(simT), pan});
}

// Merge and schedule what's queued. simNow = how far the sim has stepped: every
// tick before it is already queued, so a cluster is closed (nothing more can
// join it) once that point, on the audio clock, is past the cluster's chain
// gap or its span. Closed clusters go out at once, ~LOOKAHEAD early, so the
// audio thread starts them at exactly their time. (Holding every cluster until
// it was nearly due, as this once did, let frame timing decide when each beat
// was started: up to a frame late, a different amount every beat. That wobble
// was audible exactly when it should be steadiest, in a locked group.)
export function pump(total, simNow){
  if(!ac || !pending.length) return;
  pending.sort((a, b) => a.when - b.when);
  const horizon = audioAt(simNow) ?? Infinity;
  const soon = ac.currentTime + 0.008;
  const keep = [];
  for(const c of clusterTicks(pending)){
    const open = horizon <= c.last + CHAIN_GAP && horizon <= c.when + CHAIN_SPAN && c.when >= soon;
    if(open) keep.push(...pending.filter(t => t.when >= c.when && t.when <= c.last));
    else play(c, total);
  }
  pending = keep;
}

export function clearTicks(){ pending = []; clock = null; }

// recent cluster sizes, for tests and debugging (window.__tickStats)
export const stats = {sizes: [], plays: [], anchors: 0};
if(typeof window !== 'undefined') window.__tickStats = stats;

function play(c, total){
  stats.sizes.push(c.n); if(stats.sizes.length > 400) stats.sizes.shift();
  const {gain, weight} = clusterVoice(c.n, total);
  stats.plays.push({when:c.when, at:ac.currentTime, n:c.n, w:weight}); if(stats.plays.length > 400) stats.plays.shift();
  const src = ac.createBufferSource(); src.buffer = bufs[weight];
  const g = ac.createGain(); g.gain.value = gain;
  src.connect(g);
  if(ac.createStereoPanner){
    const p = ac.createStereoPanner(); p.pan.value = c.pan;
    g.connect(p).connect(master);
  } else g.connect(master);
  src.start(Math.max(c.when, ac.currentTime));
}

// ---- the easter egg's sounds

// The snap: a sharp crack, a smaller splinter-crack just after it, the steel
// rod's brief metallic ring, and a woody knock from the case. Pure function,
// like renderTick, so it can be rendered offline.
export function renderSnap(sr){
  const len = Math.floor(sr*0.45), out = new Float32Array(len);
  let seed = 98765;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)*2 - 1;
  const crack = (at, dur, amp) => {
    const n0 = Math.floor(at*sr);
    let lp = 0;
    for(let n=0; n0+n<len && n < sr*dur*8; n++){
      const w = rnd(); lp += (w - lp)*0.5;
      out[n0+n] += (w - lp)*amp*Math.exp(-n/(sr*dur));      // high-passed: bright, dry
    }
  };
  crack(0, 0.0025, 1.0);
  crack(0.011, 0.0018, 0.55);
  crack(0.024, 0.0012, 0.3);
  // ringing modes: [Hz, decay s, level]: steel (high, longer) + wood (low, short)
  for(const [f, dec, a] of [[2930, 0.10, 0.22], [4610, 0.07, 0.16], [7180, 0.04, 0.10], [880, 0.03, 0.35], [410, 0.04, 0.25]]){
    for(let n=0;n<len;n++){ const t = n/sr; out[n] += a*Math.sin(2*Math.PI*f*t + f*0.001)*Math.exp(-t/dec); }
  }
  let peak = 0; for(const v of out) peak = Math.max(peak, Math.abs(v));
  for(let n=0;n<len;n++) out[n] = out[n]/peak*0.95*(n > len*0.8 ? (len - n)/(len*0.2) : 1);
  return out;
}

let snapBuf = null;
function voiceAt(buf, when, pan, gain, rate = 1){
  const src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
  const g = ac.createGain(); g.gain.value = gain;
  src.connect(g);
  if(ac.createStereoPanner){ const p = ac.createStereoPanner(); p.pan.value = pan; g.connect(p).connect(master); }
  else g.connect(master);
  src.start(Math.max(when, ac.currentTime));
}

// right now (it happens under your hand, while paused)
export function playSnap(pan = 0){
  if(!ac) return;
  if(!snapBuf){
    const d = renderSnap(ac.sampleRate);
    snapBuf = ac.createBuffer(1, d.length, ac.sampleRate); snapBuf.getChannelData(0).set(d);
  }
  voiceAt(snapBuf, ac.currentTime + 0.005, pan, 1.0);
}

// a faint creak while the rod is strained: a tiny, randomly pitched click
export function playCreak(strain){
  if(!ac || !bufs.length) return;
  voiceAt(bufs[0], ac.currentTime + 0.005, 0, 0.05 + 0.12*strain, 0.35 + Math.random()*0.25);
}

// the broken piece landing (sim time, so it lines up with what you see)
export function playKnock(simT, pan, strength){
  if(!ac || !bufs.length) return;
  const when = audioAt(simT) ?? ac.currentTime + 0.02;
  voiceAt(bufs[3], when, pan, 0.25 + 0.75*strength, 0.62 + 0.1*Math.random());
}

// End-stop clacks, merged the way ticks are: hits that land together are ONE
// clack, louder the more of the group it holds, √(n/total), as hard as the
// hardest hit. (One voice per hit was ~500 a second on a big rack at zero
// pivot damping: the compressor crushed the whole mix and the ticks vanished.)
export function playStopHits(hits, total){
  if(!ac || !bufs.length || !hits.length) return;
  const sorted = [...hits].sort((a, b) => a.t - b.t);
  let i = 0;
  while(i < sorted.length){
    let j = i, hard = 0;
    while(j < sorted.length && sorted[j].t - sorted[i].t <= CHAIN_SPAN){ hard = Math.max(hard, sorted[j].strength); j++; }
    const n = j - i, frac = Math.min(1, n/Math.max(1, total));
    const when = audioAt(sorted[i].t) ?? ac.currentTime + 0.02;
    voiceAt(bufs[3], when, 0, (0.25 + 0.19*hard)*Math.sqrt(frac), 0.62 + 0.1*Math.random());
    i = j;
  }
}

// the board crashing onto the table: a heavy, low wooden thud and a short
// rattle of everything on it settling
export function playCrash(simT, strength){
  if(!ac || !bufs.length) return;
  const when = audioAt(simT) ?? ac.currentTime + 0.02;
  voiceAt(bufs[3], when, 0, 0.9 + 0.6*strength, 0.32);
  voiceAt(bufs[3], when + 0.004, -0.3, 0.6*strength, 0.45);
  for(let j = 0; j < 5; j++)
    voiceAt(bufs[1], when + 0.05 + j*0.035 + Math.random()*0.02, Math.random()*1.2 - 0.6, 0.25*strength*(1 - j/5), 0.7 + Math.random()*0.5);
}
