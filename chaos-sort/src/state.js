// All mutable game state in one object. Modules import G and read/write
// fields directly; nothing here is derived, it's the live truth.
import { CONFIG } from './gameConfig.js';

export const G = {
  RAPIER: null,
  world: null,
  time: 0,               // simulated seconds since boot
  ticks: 0,

  objects: [],           // { id, type, body, collider, dragging, dead, heldBy, enteredAt }
  components: [],        // { id, kind, def, inst, body, collider, dragging }
  bins: [],              // built by sim/bins.js from CONFIG.colors
  rings: [],             // { def, asteroids: [{ x, y, type, claimed }], refill }  (sim/rings.js)
  ships: [],             // { id, type, x, y, angle, state, cargo, target, ring, timer } (sim/ships.js)
  satellite: null,       // { x, y, home: { x, y }, dragging }  (sim/satellite.js)
  particles: [],         // transient visual bits
  selected: null,        // component shown in the inspector panel

  nextObjId: 1,
  nextCompId: 1,
  nextShipId: 1,

  sets: CONFIG.economy.startingSets,   // spendable
  setsCleared: 0,                      // lifetime
  incinerated: 0,
  inventory: Object.fromEntries(
    Object.entries(CONFIG.economy.inventory).map(([k, v]) => [k, v.start]),
  ),

  pointer: {
    sx: 0, sy: 0,        // screen px
    wx: 0, wy: 0,        // world metres
    down: false,
    panning: false,
    drag: null,          // { kind: 'object'|'component'|'satellite', ref }
    hover: null,         // { kind, ref } under the cursor when idle
  },
};
