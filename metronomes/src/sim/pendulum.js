// The metronome pendulum, built like a real mechanical one: a rod on a pivot,
// a heavy FIXED bob below the pivot (hidden in the case on a real metronome)
// and a light SLIDING weight above it. The bob makes it hang upright; the
// sliding weight works against it. Pushing the weight up raises the moment of
// inertia AND shrinks the net restoring torque, so the metronome slows down;
// that's the whole tempo scale.
//
// Local frame: origin at the pivot, +y up along the rod, CGS units.
// pendulumParts() is the single description of the shapes: world.js builds
// the Rapier colliders from it, and pendulumProps() integrates the same
// shapes analytically (Rapier computes its own mass properties from the
// colliders; this copy is only for display: the tempo scale and the
// small-angle tempo readout).

export const BOB_R = 0.6;              // bob disk radius
export const ROD_HW = 0.08;            // rod half-width
export const SLIDER_HW = 0.7, SLIDER_HH = 0.45;   // sliding weight half-extents

// brokenAt (the easter egg): the rod snapped this far above the pivot. What's
// left is the bob and the rod up to the break: no sliding weight.
export function pendulumParts(P, s, brokenAt = null){
  const y0 = -P.bobDist, y1 = brokenAt ?? P.rodTop;
  const rodFrac = (y1 - y0)/(P.rodTop - y0);
  return {
    bob:    {m:P.bobMass,    x:0, y:-P.bobDist, r:BOB_R},
    rod:    {m:P.rodMass*rodFrac, x:0, y:(y0+y1)/2, hw:ROD_HW, hh:(y1-y0)/2},
    slider: {m:brokenAt == null ? P.sliderMass : 0, x:0, y:s, hw:SLIDER_HW, hh:SLIDER_HH},
  };
}

// mass properties about the pivot + small-angle frequency
export function pendulumProps(P, s, brokenAt = null){
  const {bob, rod, slider} = pendulumParts(P, s, brokenAt);
  const g = P.gravity*100;
  const parts = [
    {m:bob.m,    y:bob.y,    Ic: bob.m*bob.r*bob.r/2},                                   // solid disk
    {m:rod.m,    y:rod.y,    Ic: rod.m*((2*rod.hw)**2 + (2*rod.hh)**2)/12},             // cuboid
    {m:slider.m, y:slider.y, Ic: slider.m*((2*slider.hw)**2 + (2*slider.hh)**2)/12},
  ];
  let m = 0, my = 0, I = 0;
  for(const p of parts){ m += p.m; my += p.m*p.y; I += p.Ic + p.m*p.y*p.y; }
  const d = -my/m;                         // COM distance BELOW the pivot (>0 = stable)
  const K = m*g*d;                         // restoring torque per radian (small angle)
  const omega = K > 0 ? Math.sqrt(K/I) : 0;
  return {
    m, I, d, omega,
    // metronomes are marked in ticks per minute, and they tick twice per cycle
    tpm: omega*60/Math.PI,
  };
}

// slider height that gives a given tempo (bisection; tempo falls as s rises).
// Used to draw the tempo scale on the rod, the way the real scale is printed.
export function heightForTempo(P, tpm){
  let lo = -P.bobDist, hi = P.rodTop;
  if(pendulumProps(P, lo).tpm < tpm) return null;
  for(let i=0;i<50;i++){
    const mid = (lo+hi)/2;
    if(pendulumProps(P, mid).tpm > tpm) lo = mid; else hi = mid;
  }
  return (lo+hi)/2;
}
