// gameConfig.js — the one file to open when you want to change how the game
// plays. Every number the simulation, spawner, bins, economy, camera and
// renderer read lives here. Nothing in here is code; it's all data.
//
// Things that are *definitions* rather than tunables (what shapes exist,
// what an object type or component type IS) live in src/registry/*.js —
// but their tunable numbers still get pulled from this file so you rarely
// have to open the registries just to rebalance.

export const CONFIG = {
  // ---- units / time ------------------------------------------------------
  pixelsPerMeter: 50,              // base zoom: 1 physics metre == this many CSS px at zoom 1
  physics: {
    gravity: 20,                   // m/s², +y is DOWN (screen-space convention)
    dt: 1 / 60,                    // fixed simulation step (seconds)
    maxStepsPerFrame: 4,           // catch-up cap after a hitch; sim never pauses, it just slows
  },

  // ---- world ------------------------------------------------------------
  world: {
    floorY: 0,                     // y of the floor's top surface
    floorHalfWidth: 60,            // floor is wide but finite: no side walls (v0), things can roll off
    floorThickness: 1,
    floorFriction: 0.7,
    floorRestitution: 0.05,
    despawnBelowFloor: 30,         // objects that fall this far past the floor are reaped
  },

  // ---- camera -----------------------------------------------------------
  camera: {
    start: { x: 0, y: -6 },        // world point at the centre of the screen on boot
    zoom: { min: 0.35, max: 2.5, wheelFactor: 1.1 },
    panButton: 2,                  // mouse button that pans (2 = right)
  },

  // ---- colours: the master list. Drives object types AND bins. Add a
  //      third entry and you get a third circle type, a third bin, and
  //      three-of-a-kind sets, with no other change. ---------------------
  colors: [
    { key: 'red',  label: 'Red',  hex: '#e5484d' },
    { key: 'blue', label: 'Blue', hex: '#3e8ef7' },
  ],

  // ---- sortable objects -------------------------------------------------
  // Shared physical defaults for the per-colour circle types generated in
  // registry/objects.js. Identical across colours by design (v0).
  objectDefaults: {
    shape: 'circle',
    geom: { radius: 0.32 },
    density: 1,
    friction: 0.5,
    restitution: 0.25,
    linearDamping: 0.05,
    spawnWeight: 1,
  },

  // ---- spawner ----------------------------------------------------------
  spawn: {
    x: 0, y: -14,                  // "top of the world"
    jitterX: 1.2,                  // random horizontal scatter around x
    interval: 3,                   // seconds between drops
    initialDelay: 1,
    pick: 'random',                // 'random' (weighted) | 'roundRobin'
  },

  // ---- bins -------------------------------------------------------------
  // One bin per colour, centred as a row on binsCenterX. Bins are real
  // geometry (two walls on the floor); objects inside stay physical.
  bins: {
    centerX: 0,
    spacing: 5,                    // centre-to-centre
    width: 2.4,                    // inner width, wall to wall
    wallHeight: 1.6,
    wallThickness: 0.16,
    catchDepth: 0.35,              // object centre must be this far below the rim to count as "in"
    wallFriction: 0.4,
  },

  // ---- economy ----------------------------------------------------------
  economy: {
    startingSets: 0,
    // Per component type: how many you own for free at boot, and what one
    // more costs in spendable sets. The puffer is earned, not given.
    inventory: {
      plank:  { start: 3, cost: 1 },
      wedge:  { start: 1, cost: 1 },
      puffer: { start: 0, cost: 2 },
    },
  },

  // ---- component tunables (the registry reads these) ---------------------
  components: {
    puffer: {
      range: 3.0,                  // metres the puff reaches
      coneHalfAngle: Math.PI / 6,  // half-width of the cone
      strength: 32,                // force (N) at point blank, falls off quadratically
      hitRadius: 0.4,
    },
    plank: {
      halfWidth: 0.9,
      halfHeight: 0.08,
      friction: 0.4,
      restitution: 0.2,
    },
    wedge: {
      size: 0.8,                   // leg length of the right-triangle deflector
      friction: 0.3,
      restitution: 0.3,
    },
  },

  // ---- input ------------------------------------------------------------
  input: {
    grabPadding: 0.15,             // extra metres of forgiveness when picking up objects
    grabSweepPadding: 0.3,         // extra forgiveness along the path a fast object took this frame
    dragStiffness: 28,             // dragged object velocity = (cursor - pos) * this, per second
    dragMaxSpeed: 45,
    dragAngularDamping: 30,        // a held object stops rolling almost immediately
    throwScale: 1,                 // multiplier on release velocity
    rotateStep: Math.PI / 24,      // radians per wheel notch when rotating a component
    keyRotateStep: Math.PI / 12,   // Q / E
  },

  // ---- effects ----------------------------------------------------------
  effects: {
    incinerateParticles: 10,
    clearParticles: 8,
    particleLife: 0.5,
  },

  // ---- render -----------------------------------------------------------
  // Three roles, three tones. World structure (floor, bins, spawner) is one
  // dark ink; every player component is one bone tone; saturated colour is
  // reserved for sortable objects, so colour always means "sort me".
  render: {
    background: '#1c1e24',
    grid: { size: 2, dot: 1.5, color: 'rgba(255,255,255,0.10)' },
    ink: '#2e313a',                  // floor, bin walls, spawner
    inkEdge: 'rgba(255,255,255,0.08)',
    tool: '#e8e2d1',                 // components
    toolDim: '#b3ad9c',              // component detail (nozzle, etc.)
    toolField: 'rgba(232,226,209,0.06)',
    ember: '#ff8c42',                // incineration
    text: 'rgba(255,255,255,0.7)',
    hover: 'rgba(255,255,255,0.28)',
    selected: 'rgba(255,255,255,0.9)',
  },
};

// Controls strip shown bottom-centre: [keys, action]. Copy lives here so
// wording changes don't touch code.
export const HINT_LINES = [
  ['drag', 'move'],
  ['right-drag', 'pan'],
  ['wheel', 'zoom · rotate over a piece'],
  ['Q / E', 'rotate'],
  ['del', 'return piece'],
];
