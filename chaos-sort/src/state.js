// All mutable game state in one object. Modules import G and read/write
// fields directly; nothing here is derived, it's the live truth.
import { CONFIG } from './gameConfig.js';

export const G = {
  RAPIER: null,
  world: null,
  time: 0,               // simulated seconds since boot
  ticks: 0,
  speed: 1,              // sim steps per real step (the 1× / 2× button)

  objects: [],           // balls: { id, type, body, collider, dead, prev, hp, stillFor }
  components: [],        // pieces: { id, kind, def, inst, body, collider, dragging }; inst.x/y is always a peg (grid.js)
  particles: [],         // transient visual bits
  floats: [],            // floating "+4" coin labels: { x, y, text, color, age }
  selected: null,        // the one selected piece (inspector), or null
  pegSel: null,          // { col, row } an empty peg the player clicked, or null

  board: null,           // pegs + walls (sim/board.js): { pegs: Map "col,row" -> collider, x0, x1, y0, y1, ... }
  vault: null,           // { hearts, max, flash }
  coins: CONFIG.economy.start,
  wave: null,            // (sim/waves.js) { n, phase: 'breather'|'wave', timer, left, goodTimer }
  gameOver: false,       // the vault fell; the sim keeps running, the waves stop
  stats: { through: 0, lost: 0, killed: 0, earned: 0 },   // good guys home, enemies through, enemies destroyed, coins ever earned

  nextObjId: 1,
  nextCompId: 1,

  pointer: {
    sx: 0, sy: 0,        // screen px
    wx: 0, wy: 0,        // world metres
    down: false,
    panning: false,
    drag: null,          // { kind: 'component'|'handle', ref, blocked? }  (see input/pointer.js)
    hover: null,         // { kind: 'component'|'peg', ref | col,row } under the cursor when idle
  },
};
