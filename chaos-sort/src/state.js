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

  // Where the player is (src/level.js owns the transitions):
  //   'menu'      the work-order board is up; nothing on the grid
  //   'level'     a job: locked level tiles, a bench zone the player builds in, a goal, a budget of parts
  //   'workshop'  the free bench: every tile is the player's, the world floor is on, designs save to one slot
  mode: 'menu',
  level: null,           // the loaded job: { def, zone: { col0, col1, row0, row1 }, bounds, budget } (level.js)
  run: null,             // this run's verdict: { result: 'win'|'fail'|null, time, at } (level.js)
  home: { x: 0, y: -7, zoom: 1 },   // where Home / H puts the camera (a level fits itself here on load)
  floorOn: true,         // the world's own floor is there (the workshop); a level brings its own ground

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
