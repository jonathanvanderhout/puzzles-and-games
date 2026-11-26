// Experiments: one-click setups, each with a line saying what to watch for.
// Every caption here was checked against the sim (tools/presettest.mjs):
//   classic → locks; bolted → never (r ≈ 0.4); 5% → the group never fully
//   agrees (pairs may form); moon → locks at ~85/min; pure → never settles.
// `set` is applied on top of the defaults before the weights are placed;
// `after` is applied once the weights are in place (so "On the Moon" keeps
// the Earth weights and really does run slower).
export const PRESETS = [
  {id:'classic', name:'Classic five', set:{},
   watch:'Five metronomes, started at random. Watch the colours drain into one: they’ll agree in about half a minute.'},
  {id:'bolted', name:'Bolt the board down', set:{platform:'fixed'},
   watch:'The board can’t move, so they can’t feel each other. However long you wait, they never agree.'},
  {id:'different', name:'Too different', set:{tempoSpread:5},
   watch:'Each one’s tempo is up to 5% off. The board pulls on them, but they’re too different: some may pair up, the group can’t all agree.'},
  {id:'big', name:'144 metronomes', set:{cols:12, rows:12},
   watch:'A 12 × 12 rack on one board. Confetti first… then one colour.'},
  {id:'moon', name:'On the Moon', set:{}, after:{gravity:1.62},
   watch:'Moon gravity (1.62 m/s²): every pendulum swings far slower, about 85 a minute, but they still find each other.'},
  {id:'pure', name:'Pure physics', set:{escOn:'off', pivotFricOn:'off', rollFricOn:'off'},
   watch:'No kicks, no friction: just pendulums on a free board. They trade energy back and forth forever, but never settle into step.'},
  {id:'knock', name:'Knock one out', set:{},
   watch:'Wait until they’re in sync, press Pause, drag one weight to the side, then press Play. Watch the others pull it back in.'},
];
