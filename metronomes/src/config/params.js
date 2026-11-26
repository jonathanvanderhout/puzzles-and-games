// Every tunable in one table, same pattern as slang/frontend/src/config/params.js:
// `PARAMS` groups drive the side panel; `P` is the flat table of live values
// the sim and renderer read at use-site (mutated in place by the panel);
// `DEFAULTS` snapshots the starting values.
//
// Units: the sim runs in centimetres, grams and seconds (CGS). That's an
// exact change of units, not a fudge: it keeps the metronome's centimetre
// geometry far above Rapier's contact tolerances. Panel values are shown in
// the units a person would measure (cm, g, degrees, m/s²) and converted where
// they're used.
//
// Defaults started from the two experiments this models (below), then the
// platform parts were lightened and the pivot damping halved (with the kick
// rebalanced for the same ~42° swing) so sync takes ~30 s instead of minutes.
// The papers' values: board 58 g, case 70 g, β 0.5/s, J 230. (Rod mass barely
// matters at a fixed tempo; 1 g keeps the weight's travel spanning 40–208/min.)
//  - Pantaleone, "Synchronization of metronomes", Am. J. Phys. 70 (2002):
//    94 g metronomes on a 58 g board on two empty soda cans, 208 ticks/min
//    (ω = 10.9 rad/s), swing about 45°, base motion scale x0 = 0.088 cm.
//  - Goldsztein et al., "Coupled metronomes on a moving platform with Coulomb
//    friction" (2022): escapement = an angular kick J when |θ| passes the
//    critical angle θc = 14° on the way out; pendulum damping β = 0.5 s⁻¹;
//    rolling friction µ = 6.5e-4.
// The pendulum dimensions below are chosen so that the defaults reproduce
// those numbers (24 g pendulum, 207 ticks/min, x0 ≈ 0.088 cm); see
// src/sim/pendulum.js.
//
// `rebuild: true` = changing it restarts the run (it changes geometry or the
// body layout). Everything else applies live. `desc` is the one-line help
// shown under the control; `log` = the slider moves on a log scale;
// `showIf(P)` hides a control that doesn't apply right now.
//
// The panel shows only the controls that are fun to play with. Everything
// else is fixed in FIXED below (still part of P, still in "Copy params").

export const PARAMS = {
  Metronomes: [
    {k:'cols',       label:'Per row',             v:5,    min:1,   max:12,  step:1,    rebuild:true,
      desc:'How many metronomes stand side by side on the board.'},
    {k:'rows',       label:'Rows',                v:1,    min:1,   max:12,  step:1,    rebuild:true,
      desc:'Stack more rows on shelves of a rigid rack. 12 × 12 = 144 metronomes.'},
    {k:'tempo',      label:'Tempo',               v:208,  min:60,  max:280, step:1,    unit:'/min',
      desc:'Slides every weight to run at this tempo (ticks per minute), keeping their differences. Calibrated on a fixed table, like a real metronome\u2019s scale.'},
    {k:'tempoSpread',label:'How different',       v:0.2,  min:0,   max:5,   step:0.1,  unit:'%',
      desc:'Random tempo differences between metronomes. Above ~1.5% they often can’t agree on a beat.'},
    {k:'startMode',  label:'Start',               v:'random', type:'select', rebuild:true, options:[
      ['random',      'Random'],
      ['alternating', 'Opposed'],
      ['same',        'Together'],
    ], desc:'Where each pendulum starts: anywhere in its swing, alternating sides, or all nearly in step.'},
  ],
  Board: [
    {k:'platform',   label:'Board',               v:'rolling', type:'select', rebuild:true, options:[
      ['rolling', 'On rolling cans'],
      ['fixed',   'Fixed to table'],
    ], desc:'On cans the board can jiggle sideways, and that jiggle is the only thing linking the metronomes. Once locked they run ~2% faster than the scale, because the board recoils with them. Fixed: no link, no sync.'},
    {k:'boardMass',  label:'Board mass',          v:25,   min:5,   max:5000,step:1,    unit:'g', log:true,
      desc:'A heavier board barely moves, so the metronomes hear each other less.'},
    {k:'caseMass',   label:'Case mass',           v:18,   min:5,   max:500, step:1,    unit:'g',
      desc:'Each metronome’s box. It rides with the board, so it adds to what the pendulums must shove.'},
    {k:'rollResist', label:'Rolling friction µ',  v:6.5e-4, min:1e-5, max:0.02, step:0.00001, log:true,
      desc:'How hard the cans resist rolling. Enough of it pins the board, and the metronomes lose their link.'},
  ],
  Pendulum: [
    {k:'bobMass',    label:'Fixed bob',           v:20,   min:1,   max:80,  step:0.5,  unit:'g',
      desc:'The heavy weight below the pivot (inside the case on a real one). It’s what makes it swing.'},
    {k:'sliderMass', label:'Sliding weight',      v:3,    min:0,   max:20,  step:0.1,  unit:'g',
      desc:'The weight you slide up the rod. Heavier = each notch of height changes the tempo more.'},
    {k:'rodMass',    label:'Rod',                 v:1,    min:0,   max:10,  step:0.1,  unit:'g',
      desc:'The rod sits mostly above the pivot, so it fights the bob: lighter = faster tempo, stronger shove.'},
  ],
  // Rapier models none of these three, so they're added as published physical
  // models (see src/sim/world.js). Each can be switched off: with all three
  // off it's pure Rapier: free, undamped pendulums on a frictionless board.
  'Added forces': [
    {k:'escOn',       label:'Escapement kick',  v:'on', type:'select', options:[['on','On'],['off','Off']],
      desc:'The spring-driven push each tick. Off: nothing replaces the energy friction takes.'},
    {k:'pivotFricOn', label:'Pivot friction',   v:'on', type:'select', options:[['on','On'],['off','Off']],
      desc:'Drag in the pendulum’s bearing. Turn all three off for pure, frictionless Rapier.'},
    {k:'rollFricOn',  label:'Rolling friction', v:'on', type:'select', options:[['on','On'],['off','Off']],
      desc:'Resistance of the cans rolling on the table.'},
  ],
  Escapement: [
    // impulse = the measured model, and it syncs on Pantaleone's timescale;
    // at a fixed J the slowest settings (weight high up) can't stay running.
    // energy = the same energy at every tempo, so the whole scale keeps going.
    {k:'escapement', label:'Kick',                v:'impulse', type:'select', options:[
      ['impulse', 'Fixed impulse'],
      ['energy',  'Fixed energy'],
    ], desc:'Impulse is the model fitted to real metronomes; slow tempos can stall. Energy keeps every tempo going.'},
    {k:'kickJ',      label:'Kick strength',       v:115,  min:0,   max:1000,step:5,    unit:'g·cm²/s',
      showIf:P => P.escapement === 'impulse',
      desc:'Angular impulse per tick. More kick = wider swing.'},
    {k:'kickE',      label:'Kick energy',         v:95,   min:0,   max:1000,step:5,    unit:'µJ',
      showIf:P => P.escapement === 'energy',
      desc:'Energy added per tick, the same at every tempo. More = wider swing.'},
    {k:'thetaC',     label:'Kick angle',          v:14,   min:2,   max:40,  step:0.5,  unit:'°',
      desc:'The swing must pass this angle to get a kick. Below it the metronome runs down and stops.'},
    {k:'dampBeta',   label:'Pivot damping',       v:0.25, min:0,   max:3,   step:0.01, unit:'1/s',
      desc:'How fast a swing dies without kicks. Some is needed to sync; a lot means they stop.'},
  ],
  Simulation: [
    {k:'speed',      label:'Speed',               v:1,    min:0.1, max:10,  step:0.1,  unit:'×',
      desc:'Fast-forward. Ticks go quiet above 3×.'},
    {k:'gravity',    label:'Gravity',             v:9.81, min:0.5, max:30,  step:0.01, unit:'m/s²',
      desc:'Earth is 9.81, the Moon 1.62. Weaker gravity = slower tempo.'},
    {k:'volume',     label:'Volume',              v:0.8,  min:0,   max:1.5, step:0.01,
      desc:'Tick loudness.'},
  ],
};

// Not on the panel: geometry, can details and solver settings. Values as
// tuned earlier (see the notes above); edit here if you need them.
export const FIXED = {
  spacing: 16,        // cm between metronomes in a row (clears a 46° swing)
  shelfGap: 18,       // cm between shelves
  shelfMass: 30,      // g per shelf, posts included
  amp0: 35,           // ° start swing
  canMass: 13,        // g, empty 12 oz can
  canRadius: 3.3,     // cm
  canShape: 'shell',  // empty can ≈ thin shell (I = mR²)
  bobDist: 2.0,       // cm, bob below pivot
  rodTop: 11,         // cm, rod above pivot
  rate: 480,          // Hz physics step (tempo identical to 960 Hz, swing within 0.2°)
  iters: 4,           // Rapier solver iterations
  maxSoundSpeed: 3,   // × above which ticks mute
  heightBase: 4.2,    // cm, tests' default weight height (runs at ≈208/min)
  heightSpread: 0.03, // cm, tests' default spread
};

export const P = {...FIXED};
for(const g of Object.values(PARAMS)) for(const p of g) P[p.k] = p.v;
export const DEFAULTS = {...P};

// panel bounds for the per-metronome weight-height sliders
export const HEIGHT_MIN = 0.5, HEIGHT_MAX = 10.5, HEIGHT_STEP = 0.05;
