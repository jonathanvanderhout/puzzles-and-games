// All mutable game state in one object. Modules import G and read/write
// fields directly; nothing here is derived, it's the live truth.
import { CONFIG } from './gameConfig.js';

export const G = {
  RAPIER: null,
  world: null,
  time: 0,               // simulated seconds since boot
  ticks: 0,

  objects: [],           // { id, type, body, collider, dragging, dead, heldBy, enteredAt }
  components: [],        // { id, kind, def, inst, body, collider, dragging }; inst.x/y is always a grid cell centre (grid.js)
  bins: [],              // built by sim/bins.js from CONFIG.colors
  rings: [],             // { def, asteroids: [{ x, y, type, claimed }], refill }  (sim/rings.js)
  ships: [],             // { id, type, x, y, angle, state, cargo, target, ring, timer } (sim/ships.js)
  enemies: [],           // raiders, same shape, run by sim/enemies.js
  bullets: [],           // { x, y, vx, vy, age, damage } (sim/bullets.js)
  building: null,        // { hp, max, flash, x0, x1, height } (sim/building.js)
  gameOver: false,       // the building is gone; raiders stop, the sim keeps running
  satellite: null,       // { x, y, home: { x, y }, dragging }  (sim/satellite.js)
  particles: [],         // transient visual bits
  selected: null,        // the one selected component (inspector), null when 0 or 2+ (see selection.js)
  selection: [],         // every selected component; box select / shift-click build it
  shipsPaused: false,    // Pause-ships button: the fleet freezes where it is

  nextObjId: 1,
  nextCompId: 1,
  nextShipId: 1,

  sets: CONFIG.economy.startingSets,   // spendable
  setsCleared: 0,                      // lifetime
  incinerated: 0,
  rocksShot: 0,                        // rocks the turrets broke
  componentsLost: 0,                   // tiles broken by rocks
  inventory: Object.fromEntries(
    Object.entries(CONFIG.economy.inventory).map(([k, v]) => [k, v.start]),
  ),

  pointer: {
    sx: 0, sy: 0,        // screen px
    wx: 0, wy: 0,        // world metres
    down: false,
    panning: false,
    drag: null,          // { kind: 'object'|'component'|'handle'|'satellite', ref, group?, blocked? }  (see input/pointer.js)
    hover: null,         // { kind, ref } under the cursor when idle
    box: null,           // { x0, y0, x1, y1, sx, sy, add } world-space marquee while box-selecting
    pendingShift: null,  // { ref, cell } shift went down on a tile; a click until the cursor leaves the cell
  },
};
