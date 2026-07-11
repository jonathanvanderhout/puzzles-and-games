// Sound — a lazy AudioContext created on the first launch gesture, a small
// oscillator "tone" helper, a filtered-noise wind puff, and the `sfx` table of
// named one-shots the game triggers. `muted` is module-private; the mute button
// in main.js flips it through toggleMute().
//
// Every sound schedules against a *target* — {ctx, dest, now()} — normally the
// live AudioContext playing "right now". Video export (game/videoExport.js)
// swaps in an OfflineAudioContext whose now() is the replay's tick clock, so
// the exact same synthesis code renders each sound at tick/60 seconds into the
// exported soundtrack: sample-accurate sync with the tick-timed video frames,
// by construction.

let AC = null, muted = false;
let override = null;   // export-time target; null = play live

export function setSfxTarget(t){ override = t; }

function target(){
  if(override) return override;
  AC = AC || new (window.AudioContext || window.webkitAudioContext)();
  if(AC.state === 'suspended') AC.resume();
  return {ctx: AC, dest: AC.destination, now: () => AC.currentTime};
}

// muted silences the room but never the export tape
const silent = () => muted && !override;

// The mute button owns this; returns the new muted state so the caller can
// relabel itself.
export function toggleMute(){ muted = !muted; return muted; }

// `at` delays the tone on the target's own timeline (used by the win jingle —
// scheduled, not setTimeout'd, so it renders correctly offline too)
function tone(f0, f1, dur, type='sine', vol=0.13, at=0){
  if(silent()) return;
  try{
    const {ctx, dest, now} = target();
    const t0 = now() + at;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1,1), t0+dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0+dur);
    o.connect(g).connect(dest);
    o.start(t0); o.stop(t0+dur);
  }catch(e){/* audio unavailable */}
}
// filtered-noise wind puff — oscillators can't do wind, so this plays a slice
// of noise through a sweeping filter that swells up and dies away. Tuned in the
// sound designer (art2.html); PUFF_PARAMS is that exported config.
const PUFF_PARAMS = {
  duration:    1.1,
  attack:      0.4,
  noiseType:   'pink',
  filterType:  'bandpass',
  cutoffStart: 600,
  cutoffEnd:   1100,
  resonance:   8,
  volume:      0.5,
};

// Reusable Web Audio wind/puff player. Pass in a shared AudioContext and one of
// the exported JSON sound objects (see PUFF_PARAMS above).
function playPuff(ctx, params, destination, startAt) {
  const dur = Math.max(0.05, params.duration);

  // --- build the noise buffer ---
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buffer.getChannelData(0);

  if (params.noiseType === "pink") {
    // Paul Kellett pink-noise approximation
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    for (let i = 0; i < len; i++) out[i] = Math.random() * 2 - 1;
  }

  // --- wire up the nodes: source -> filter -> gain -> output ---
  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = params.filterType;
  filter.Q.value = params.resonance;

  const gain = ctx.createGain();

  const now = startAt !== undefined ? startAt : ctx.currentTime;

  // filter cutoff sweep (equal start/end = static, different = whoosh)
  filter.frequency.setValueAtTime(Math.max(20, params.cutoffStart), now);
  filter.frequency.linearRampToValueAtTime(Math.max(20, params.cutoffEnd), now + dur);

  // amplitude envelope: swell in over "attack", then fade out
  const attack = Math.min(params.attack, dur * 0.6);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(params.volume, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(destination || ctx.destination);

  src.start(now);
  src.stop(now + dur + 0.05);

  // return the nodes in case the caller wants to route or cancel them
  return { source: src, filter, gain };
}
export const sfx = {
  launch(){ tone(220, 540, 0.18, 'triangle'); },
  attach(){ tone(500, 330, 0.10, 'sine'); },
  light(){ tone(660, 990, 0.22, 'sine', 0.15); },
  ground(){ tone(240, 170, 0.12, 'sine', 0.08); },
  slip(){ tone(430, 180, 0.14, 'triangle', 0.1); },
  puff(){
    if(silent()) return;
    try{
      const {ctx, dest, now} = target();
      playPuff(ctx, PUFF_PARAMS, dest, now());
    }catch(e){/* audio unavailable */}
  },
  dud(){ tone(140, 80, 0.08, 'square', 0.03); },
  warp(){ tone(300, 900, 0.14, 'sine', 0.1); },
  win(){ [523,659,784,1047].forEach((f,i)=>tone(f, f, 0.28, 'sine', 0.15, i*0.11)); },
  coin(){ tone(880, 1320, 0.12, 'triangle', 0.12); },       // bright pick-up ping
  // unlock gate dissolving: a soft two-note downward chime over a mellow pink
  // puff — friendly "the way is open", not a violent blast
  shatter(){
    if(silent()) return;
    tone(740, 370, 0.22, 'sine', 0.11);
    tone(494, 247, 0.3, 'sine', 0.08, 0.06);
    try{
      const {ctx, dest, now} = target();
      playPuff(ctx, {duration: 0.5, attack: 0.03, noiseType: 'pink',
                     filterType: 'lowpass', cutoffStart: 1100, cutoffEnd: 180,
                     resonance: 1, volume: 0.22}, dest, now());
    }catch(e){/* audio unavailable */}
  },
};
