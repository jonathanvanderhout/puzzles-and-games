// The metronome's scale, calibrated the way a real one's is: by running it.
//
// pendulumProps().tpm is the small-angle formula, which is only right for tiny
// swings. A real metronome swings ~40–45°, where a pendulum runs a few percent
// slower, and the kicks and pivot drag shift it a little more. So the number
// printed on the scale has to come from the running pendulum, not the
// textbook formula.
//
// runningTempo() integrates ONE pendulum on a fixed pivot with exactly the
// sim's model: restoring torque m·g·d·sinθ, pivot friction 2βI·ω, the
// escapement kick at ±θc (impulse or energy), same step rate and the same
// "kick after the step that crosses θc" timing, started from the same swing.
// It runs until the swing settles, then times zero crossings (two per cycle,
// like the ticks). A table over the weight's travel is built once per
// parameter set and interpolated both ways.
import { pendulumProps } from './pendulum.js';
import { HEIGHT_MIN } from '../config/params.js';

const DEG = Math.PI/180;
const SETTLE = 20, MEASURE = 10;     // seconds

export function runningTempo(P, s){
  const {I, m, d, tpm: small} = pendulumProps(P, s);
  const g = P.gravity*100, K = m*g*d;
  if(K <= 0) return {tpm:0, amp:0, stalls:true, small};
  const dt = 1/P.rate, thc = P.thetaC*DEG;
  const c = P.pivotFricOn === 'on' ? 2*P.dampBeta*I : 0;
  const kick = P.escOn === 'on';
  let th = P.amp0*DEG, w = 0, prev = th, t = 0;
  let firstZ = -1, lastZ = -1, nZ = 0, amp = 0;
  const N = Math.round((SETTLE + MEASURE)/dt);
  for(let n=0;n<N;n++){
    w += (-K*Math.sin(th) - c*w)/I*dt;       // semi-implicit Euler, like the step
    th += w*dt; t += dt;
    if(kick && Math.abs(prev) < thc && Math.abs(th) >= thc && th*w > 0){
      const dir = Math.sign(th);
      w += P.escapement === 'energy'
        ? dir*(Math.sqrt(w*w + 2*P.kickE*10/I) - Math.abs(w))
        : dir*P.kickJ/I;
    }
    if(t > SETTLE){
      amp = Math.max(amp, Math.abs(th));
      if(prev*th < 0){ if(firstZ < 0) firstZ = t; lastZ = t; nZ++; }
    }
    prev = th;
  }
  // "stalls" = the swing no longer reaches the escapement, so it's running down
  const stalls = kick ? amp < thc : false;
  const tpm = nZ > 2 ? 60*(nZ-1)/(lastZ - firstZ) : small;
  return {tpm, amp: amp/DEG, stalls, small};
}

// ---- the calibrated scale: height ↔ running tempo

const KEYS = ['gravity','bobMass','rodMass','sliderMass','bobDist','rodTop','kickJ','kickE',
              'escapement','thetaC','dampBeta','escOn','pivotFricOn','rate','amp0'];
let cacheKey = '', table = null;

export function scale(P){
  const key = KEYS.map(k => P[k]).join('|');
  if(key !== cacheKey){
    cacheKey = key;
    table = [];
    const hi = P.rodTop - 0.5;
    for(let h = HEIGHT_MIN; h <= hi + 1e-9; h += 0.25) table.push({h, ...runningTempo(P, h)});
  }
  return table;
}

// running tempo at weight height h (interpolated), and whether it stalls there
export function tempoAt(P, h){
  const T = scale(P);
  if(h <= T[0].h) return T[0];
  for(let j=1;j<T.length;j++){
    if(h <= T[j].h){
      const a = T[j-1], b = T[j], f = (h - a.h)/(b.h - a.h);
      return {tpm: a.tpm + (b.tpm - a.tpm)*f, stalls: f < 0.5 ? a.stalls : b.stalls};
    }
  }
  return T[T.length-1];
}

// weight height that runs at `tpm` (tempo falls as the weight rises).
// Returns null if that tempo is outside the scale.
export function heightAt(P, tpm){
  const T = scale(P);
  for(let j=1;j<T.length;j++){
    const a = T[j-1], b = T[j];
    if((a.tpm - tpm)*(b.tpm - tpm) <= 0 && a.tpm !== b.tpm)
      return a.h + (b.h - a.h)*(a.tpm - tpm)/(a.tpm - b.tpm);
  }
  return null;
}
