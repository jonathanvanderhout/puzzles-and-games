// All mutable game state in one object. Modules import G and read/write
// fields directly; nothing here is derived, it's the live truth.

export const G = {
  RAPIER: null,
  world: null,
  time: 0,               // simulated seconds since boot
  ticks: 0,

  objects: [],           // dropped shapes: { id, type, body, collider, dragging, dead, prev }
  components: [],        // every tile: { id, kind, def, inst, body, collider, dragging }; inst.x/y is always a grid cell centre (grid.js)
  particles: [],         // transient visual bits
  selected: null,        // the one selected component (inspector), null when 0 or 2+ (see selection.js)
  selection: [],         // every selected component; box select / shift-click build it

  playing: false,        // Play: ship parts are a live vehicle (sim/ship.js); Stop: they are tiles again
  playTime: 0,           // seconds since Play was pressed
  goalReached: false,    // a ship part touched a goal tile this run
  ship: null,            // live assembly while playing (sim/ship.js owns it)
  camFollow: false,      // the camera is riding the vehicle (camera.js); a pan or Home turns it off

  nextObjId: 1,
  nextCompId: 1,

  pointer: {
    sx: 0, sy: 0,        // screen px
    wx: 0, wy: 0,        // world metres
    down: false,
    panning: false,
    drag: null,          // { kind: 'object'|'component'|'handle', ref, group?, blocked? }  (see input/pointer.js)
    hover: null,         // { kind, ref } under the cursor when idle
    box: null,           // { x0, y0, x1, y1, sx, sy, add } world-space marquee while box-selecting
    pendingShift: null,  // { ref, cell } shift went down on a tile; a click until the cursor leaves the cell
  },
};
