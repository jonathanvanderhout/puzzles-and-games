// Sound: a few soft, synthesised one-shots (no audio files). Sine and
// triangle tones at low volume, the same gentle register as Slang. The
// AudioContext is created lazily on the first gesture.
let AC = null;
let muted = localStorage.getItem('spinner-muted') === '1';

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('spinner-muted', m ? '1' : '0'); } catch {}
}

// browsers only allow audio after a gesture: call this from input handlers
export function unlockAudio() {
  if (muted) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
  } catch {}
}

function tone(f0, f1, dur, type = 'sine', vol = 0.1, at = 0) {
  if (muted || !AC || AC.state !== 'running') return;
  const t0 = AC.currentTime + at;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(AC.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

// rate-limit the contact tick so a ball rattling in a corner doesn't buzz
let lastHit = 0;

export const sfx = {
  start: () => tone(660, 660, 0.06, 'sine', 0.035),
  hit(strength) {
    const now = performance.now();
    if (now - lastHit < 60) return;
    lastHit = now;
    tone(240 + strength * 260, 160 + strength * 140, 0.07, 'triangle', 0.02 + strength * 0.07);
  },
  spring: () => tone(520, 820, 0.16, 'sine', 0.08),
  bump: () => { tone(700, 980, 0.1, 'sine', 0.07); tone(1400, 1400, 0.06, 'sine', 0.025, 0.02); },
  hazard: () => tone(300, 140, 0.25, 'triangle', 0.07),
  lost: () => tone(360, 200, 0.32, 'triangle', 0.07),
  win: () => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, f, 0.32, 'sine', 0.09, i * 0.11)),
  // one soft chime per star earned, rising
  stars(n) { for (let i = 0; i < n; i++) tone(1046.5 * Math.pow(1.26, i), 1046.5 * Math.pow(1.26, i), 0.36, 'sine', 0.05, 0.15 + i * 0.16); },
  heart: () => { tone(880, 880, 0.12, 'sine', 0.05); tone(1174.7, 1174.7, 0.2, 'sine', 0.05, 0.08); },
};
