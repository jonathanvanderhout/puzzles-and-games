// gameConfig.js — the one file to open when you want to change how the game
// plays. Every number the simulation, grid, ship parts, level pieces,
// camera and renderer read lives here. Nothing in here is code; it's all
// data.
//
// Things that are *definitions* rather than tunables (what shapes exist,
// what a component IS) live in src/registry/*.js — but their tunable
// numbers still get pulled from this file so you rarely have to open the
// registries just to rebalance.

export const CONFIG = {
  // ---- units / time ------------------------------------------------------
  pixelsPerMeter: 50,              // base zoom: 1 physics metre == this many CSS px at zoom 1
  physics: {
    gravity: 20,                   // m/s², +y is DOWN (screen-space convention)
    dt: 1 / 60,                    // fixed simulation step (seconds)
    maxStepsPerFrame: 4,           // catch-up cap after a hitch; sim never pauses, it just slows
    // Collision layers (bit masks). Rapier skips a pair unless BOTH sides
    // accept the other. `object` is anything dynamic (ship parts in play,
    // dropped shapes): it hits everything. Level pieces (`component`) and
    // the fixed world (`world`: the floor) each only accept objects, so a
    // swinging gate passes through planks and the floor instead of jamming.
    layers: { object: 0x0001, component: 0x0002, world: 0x0004 },
  },

  // ---- world ------------------------------------------------------------
  world: {
    floorY: 0,                     // y of the floor's top surface
    floorHalfWidth: 80,            // = grid.halfCols × grid.cell: the ground is exactly the grid's width; things roll off the ends
    floorThickness: 1,
    floorFriction: 0.8,
    floorRestitution: 0.05,
    despawnBelowFloor: 30,         // dropped shapes that fall this far past the floor are reaped
  },

  // ---- build grid -------------------------------------------------------
  // Every component is a tile in this grid: one per cell, centred, facing
  // one of eight directions. The grid stands on the floor, centred on x = 0.
  // Tiles cannot be placed outside it or on top of each other.
  grid: {
    cell: 1,                       // metres per cell
    halfCols: 80,                  // columns each side of x = 0
    rows: 50,                      // rows up from the floor
  },

  // ---- backdrop ---------------------------------------------------------
  // The ground is a flat pad on top of a big round planet, drawn only: its
  // top is tangent to the floor at x = 0 and it curves away under the ends.
  planet: {
    radius: 2000,
  },

  // ---- camera -----------------------------------------------------------
  camera: {
    start: { x: 0, y: -7 },        // world point at the centre of the screen on boot
    zoom: { min: 0.05, max: 2.5, wheelFactor: 1.1 },
    homeZoom: 1,                   // the Home button / H key restores start + homeZoom
    panButton: 2,                  // mouse button that pans (2 = right)
    // While playing, the camera rides the vehicle (src/camera.js). If the
    // build is in several disconnected pieces it follows the biggest one.
    // Panning, or Home, hands control back to the player for the rest of
    // the run.
    follow: {
      enabled: true,
      smooth: 5,                   // how hard the camera is pulled to the target, per second (higher = tighter)
      lead: 0.25,                  // seconds of the vehicle's velocity to look ahead by
      maxLead: 6,                  // metres, cap on that lookahead
    },
  },

  // ---- colours: the master list. Drives the dropped shape types (and the
  //      colour filters on level pieces). Add an entry and you get a new
  //      shape colour with no other change. ------------------------------
  colors: [
    { key: 'red',  label: 'Red',  hex: '#e5484d' },
    { key: 'blue', label: 'Blue', hex: '#3e8ef7' },
  ],

  // ---- dropped shapes ---------------------------------------------------
  // Shared physical defaults for the per-colour circle types generated in
  // registry/objects.js. A Dropper tile releases these.
  objectDefaults: {
    shape: 'circle',
    geom: { radius: 0.32 },
    density: 1,
    friction: 0.5,
    restitution: 0.25,
    linearDamping: 0.05,
  },

  // ---- ship -------------------------------------------------------------
  // How tiles become a vehicle when you press Play (sim/ship.js). Parts are
  // dynamic bodies; bodies touching edge to edge are welded, a wheel hinges
  // onto the nearest neighbouring body.
  ship: {
    weldNeighbours: 4,             // 4 = edge neighbours weld; 8 = corners too
    partFriction: 0.6,
    partRestitution: 0.1,
    playKey: 'Space',              // toggles Play / Stop (also the toolbar button)
  },

  // ---- component tunables (the registry reads these) ---------------------
  components: {
    // -- ship parts --
    body: {
      halfSize: 0.48,              // a hair under half a cell so welded bodies do not fight at the corners
      density: 1,                  // default, adjustable per body (heavier low blocks keep a vehicle upright)
      maxDensity: 8,
    },
    wheel: {
      radius: 0.46,
      density: 1.5,                // default, adjustable per wheel
      maxDensity: 8,
      friction: 1.2,               // grippy; default, adjustable per wheel (0 = ice)
      maxFriction: 3,
      bounce: 0.1,                 // restitution; default, adjustable per wheel
      // rad/s the motor winds the wheel up to (× radius ≈ 7 m/s); default,
      // adjustable. NOT a top speed: past it the motor just stops pushing
      // (sim/ship.js motorTorque), so anything else can spin the wheel faster.
      speed: 15,
      maxSpeed: 80,
      // Max motor torque, N·m. Two wheels under two bodies weigh ~77 N, so
      // ~38 N·m across both wheels lifts the nose: 8 each drives, 20 each
      // wheelies. Default, adjustable per wheel.
      torque: 8,
      maxTorque: 60,
      keys: { right: 'ArrowRight', left: 'ArrowLeft' },   // default bindings; each wheel can be rebound
    },
    // -- structural parts --
    // The frame is the no-flex block: fused parts share ONE rigid body, so a
    // frame hull has no joints to spring at all (sim/ship.js). Bodies weld
    // with fixed joints instead and keep a little give.
    frame: {
      halfSize: 0.5,               // fills its cell exactly: fused parts never fight, they are one body
      density: 1.2,
      maxDensity: 8,
      friction: 0.5,
      restitution: 0,              // dead: a frame does not bounce off anything
    },
    ballast: {
      halfSize: 0.44,
      density: 7,                  // a lump of lead to put low in a build; fused like the frame
      maxDensity: 24,
      friction: 0.7,
      restitution: 0,
    },
    skid: {
      halfWidth: 0.5,
      halfHeight: 0.18,
      density: 0.9,
      friction: 0.04,              // a runner: slides where a wheel would grip
      maxFriction: 1,
      restitution: 0.05,
    },

    rocket: {
      halfLength: 0.42,            // along the thrust axis
      halfWidth: 0.24,
      density: 0.8,
      thrust: 40,                  // N while firing; default, adjustable. The default car weighs ~77 N.
      maxThrust: 300,
      key: 'ArrowUp',              // default binding; each rocket can be rebound
      exhaustColor: '#ffb347',
    },

    // -- parts that run their own physics (def.partTick) --
    // A reaction wheel. It spins nothing visible; it just applies the torque
    // a spun-up flywheel would, toward the angle it was built facing.
    gyro: {
      radius: 0.42,
      density: 1.6,
      torque: 70,                  // N·m available to hold the angle; default, adjustable
      maxTorque: 600,
      damping: 14,                 // N·m per rad/s of spin it bleeds off
      maxDamping: 120,
      band: 0.6,                   // rad of error at which it is already at full torque
    },
    hover: {
      halfWidth: 0.46,
      halfHeight: 0.22,
      density: 1,
      height: 1.6,                 // ride height it holds above whatever is below it
      maxHeight: 8,
      stiffness: 700,              // N per metre of compression
      maxStiffness: 4000,
      damping: 90,                 // N per m/s of closing speed (stops the pogo)
      maxForce: 900,               // hard cap on the push, N
    },
    balloon: {
      radius: 0.46,
      density: 0.12,               // light, and it pulls UP from wherever it is bolted
      lift: 70,                    // N of buoyancy; default, adjustable
      maxLift: 400,
      // N per (m/s)², like the wing. Linear drag would cap a machine's top
      // speed at thrust/drag flat out, however hard you push; squared drag
      // is nearly free while you get going and only bites when you are fast.
      drag: 0.35,
      maxDrag: 4,
    },
    wing: {
      halfWidth: 0.5,
      halfHeight: 0.1,
      density: 0.6,
      lift: 3.2,                   // N per (m/s)² across the wing: it resists sideways travel
      maxLift: 20,
      drag: 0.35,                  // N per (m/s)² along it
    },
    magnet: {
      radius: 0.4,
      density: 1.2,
      range: 4,                    // metres
      maxRange: 12,
      strength: 30,                // N at point blank, falling off with distance
      maxStrength: 200,
      key: 'KeyF',
    },
    jumper: {
      halfSize: 0.46,
      density: 1.4,
      impulse: 45,                 // N·s in one pop, along its facing
      maxImpulse: 250,
      cooldown: 1.2,
      key: 'KeyJ',
    },

    // -- level pieces --
    goal: {
      radius: 0.3,                 // drawn flag base
    },
    dropper: {
      interval: 2,                 // seconds between shapes; default, adjustable
      maxInterval: 10,
    },
    puffer: {
      range: 3.0,                  // metres the puff reaches
      coneHalfAngle: Math.PI / 6,  // half-width of the cone
      strength: 32,                // force (N) at point blank, falls off quadratically
      hitRadius: 0.4,
    },
    // -- the level tileset: block, slab, ramp. All three fill (part of) one
    //    cell exactly and turn in quarter steps, so anything built out of
    //    them lines up with the grid and with each other, whichever way
    //    round it is.
    block: {
      friction: 0.6,
      restitution: 0.1,
    },
    slab: {
      thickness: 0.5,              // how far it stands off the cell edge it sits on; 0.5 = a half-height step
      minThickness: 0.1,
      maxThickness: 0.9,
      friction: 0.6,
      restitution: 0.1,
    },
    ramp: {
      friction: 0.55,
      restitution: 0.08,
    },
    gate: {
      length: 1.5,                 // default arm length from the pivot (metres; the pivot sits at the tile centre)
      minLength: 1,
      maxLength: 4,
      halfHeight: 0.08,
      pivotRadius: 0.16,           // drawn pivot
      rest: -Math.PI / 4,          // default rest position, from straight down (rad; + = clockwise); positions snap to 45°
      open: Math.PI / 4,           // default open position (where the arm goes when triggered)
      swingSpeed: Math.PI * 2.4,   // rad/s
      maxSwingSpeed: Math.PI * 6,
      range: 5,                    // default trigger range, metres from the pivot
      maxRange: 12,
      arc: Math.PI * 2,            // default trigger arc (2π = all round)
      arcDir: 0,                   // default arc direction, from straight up (rad; + = clockwise)
      cooldown: 0.8,               // paddle mode: seconds after a swing before it can fire again
      // The arm is a real hinged body turned by a motor, not a kinematic
      // wall, so a pinched object stalls it instead of being launched.
      motorStrength: 100,
      motorCatchup: 2,
      friction: 0.25,
      restitution: 0.1,
    },
    kicker: {
      length: 1.0,                 // paddle length (across the facing direction); one tile wide by default
      thickness: 0.16,             // paddle thickness
      rest: 0.45,                  // paddle face distance from the base at rest
      stroke: 1.0,                 // how far the paddle travels on a strike
      speed: 16,                   // m/s of the strike; objects leave at about this speed
      maxSpeed: 30,
      retractTime: 0.25,           // seconds to return after a strike
      cooldown: 1.0,               // seconds after returning before it can fire again
      triggerDepth: 0.6,           // zone in front of the face; an object's EDGE entering it fires
      hitRadius: 0.35,             // grab radius of the base
      friction: 0.3,
      restitution: 0.4,
    },
    bumper: {
      radius: 0.45,
      kick: 4,                     // impulse (N·s) given outward on contact
      cooldown: 0.25,              // seconds before the same object can be kicked again
      spread: 0.12,                // radians of random error on the kick direction
      friction: 0.2,
      restitution: 0.6,
    },
    spinner: {
      length: 2,                   // default; it sweeps the neighbouring tiles as it turns
      minLength: 1,
      maxLength: 5,
      halfHeight: 0.08,
      spin: Math.PI,               // rad/s, default; negative = clockwise
      maxSpin: Math.PI * 3,
      motorStrength: 100,          // hinged + motor-driven like the gate: holds its spin, stalls on a jam
      friction: 0.7,
      restitution: 0.2,
    },
    // -- moving, sticky and hazardous ground --
    conveyor: {
      halfHeight: 0.16,
      speed: 4,                    // m/s the belt runs at; default, adjustable (negative runs it backwards)
      maxSpeed: 24,
      reach: 0.45,                 // how far above the belt an object is still carried
      grab: 30,                    // N per m/s of slip: how hard it drags something to belt speed
      friction: 0.9,
      restitution: 0.05,
    },
    booster: {
      halfHeight: 0.2,
      kick: 9,                     // impulse (N·s) along its facing
      maxKick: 40,
      reach: 0.55,
      cooldown: 0.2,
      friction: 0.4,
      restitution: 0.1,
    },
    ice: {
      halfHeight: 0.12,
      friction: 0.02,              // default, adjustable: 0 is a skating rink
      maxFriction: 0.6,
      restitution: 0.02,
    },
    trampoline: {
      halfHeight: 0.14,
      bounce: 1.25,                // restitution over 1 gives back MORE than it took; default, adjustable
      maxBounce: 2,
      friction: 0.5,
    },
    tar: {
      range: 0.75,                 // half-size of the sticky square, metres
      maxRange: 3,
      damping: 7,                  // per second of velocity bled off inside it
      maxDamping: 40,
    },
    crusher: {
      halfSize: 0.45,
      stroke: 2,                   // metres it slams along its facing
      maxStroke: 8,
      speed: 9,                    // m/s of the slam
      maxSpeed: 30,
      retract: 2.5,                // m/s coming back
      dwell: 0.5,                  // seconds held out, and again at rest
      friction: 0.5,
      restitution: 0.1,
    },
    platform: {
      halfWidth: 0.5,
      halfHeight: 0.16,
      period: 5,                   // seconds for a full there-and-back
      maxPeriod: 30,
      end: { dx: 0, dy: -4 },      // default far end, relative to the tile
      friction: 0.8,
      restitution: 0.02,
    },
    attractor: {
      range: 4,
      maxRange: 12,
      strength: 30,                // N at point blank; negative pushes instead of pulls
      hitRadius: 0.4,
    },
    cannon: {
      interval: 2.5,
      maxInterval: 15,
      speed: 14,                   // m/s the shape leaves at
      maxSpeed: 40,
      length: 0.55,                // drawn barrel
    },
    glass: {
      halfHeight: 0.1,
      breakSpeed: 7,               // m/s of impact that shatters it
      maxBreakSpeed: 30,
      friction: 0.2,
      restitution: 0.1,
    },
    shredder: {
      radius: 0.42,
      teeth: 7,
    },
    saw: {
      radius: 0.5,
      spin: 9,                     // rad/s
      maxSpin: 30,
      kick: 4,                     // impulse given to whatever the rim catches
      motorStrength: 200,
      friction: 0.9,
      restitution: 0.3,
    },
    pendulum: {
      length: 2.4,                 // pivot to the middle of the weight
      minLength: 1,
      maxLength: 6,
      halfHeight: 0.09,            // the rod
      ballRadius: 0.34,
      damping: 0.04,               // a real pendulum barely loses anything
      maxDamping: 2,
      friction: 0.4,
      restitution: 0.35,
    },

    portal: {
      radius: 0.5,                 // entrance and exit rings
      exit: { dx: 4, dy: -2 },     // default exit offset from the entrance, in whole tiles (metres when cell = 1)
      cooldown: 0.4,               // seconds an object ignores every portal after a jump
      boost: 1,                    // default speed multiplier on exit
    },
  },

  // ---- levels (jobs) ----------------------------------------------------
  // See src/levels/levels.js for the jobs themselves and src/level.js for
  // how one is run.
  levels: {
    unlockAll: false,              // true: every job on the board is open from the start
    homeMaxZoom: 1.2,              // a small level is framed no closer than this
    viewInsets: { left: 330, right: 230, top: 0, bottom: 90 },   // screen px under the UI, left out of the framing
    fallLimit: 15,                 // metres past the map's floor line (or over its top) at which a run is lost
    timeLimit: 180,                // seconds a run may take before it is called
    resultsDelay: 0.7,             // seconds after the verdict before the slip comes up (let the win land)
  },

  // ---- input ------------------------------------------------------------
  input: {
    grabPadding: 0.15,             // extra metres of forgiveness when picking up dropped shapes
    grabSweepPadding: 0.3,         // extra forgiveness along the path a fast shape took this frame
    dragStiffness: 28,             // dragged shape velocity = (cursor - pos) * this, per second
    dragMaxSpeed: 45,
    dragAngularDamping: 30,        // a held shape stops rolling almost immediately
    throwScale: 1,                 // multiplier on release velocity
    wheelRotateNotch: 60,          // wheel delta (px) per 45° turn when rotating a tile; one mouse notch is ~100
    handleRadius: 0.22,            // grab radius (metres) of a selected component's handles (the portal exit)
    handleMinPixels: 9,            // ...but never smaller than this on screen
    contextClickSlop: 5,           // a right-click that moves less than this (px) opens the menu; more = pan
    boxSelectSlop: 4,              // a left-drag on empty space that moves less than this (px) is a click; more = box select
  },

  // ---- effects ----------------------------------------------------------
  effects: {
    clearParticles: 8,
    particleLife: 0.5,
  },

  // ---- render -----------------------------------------------------------
  // World structure (planet, ground) is dark ink; level pieces are one bone
  // tone; ship parts are one blue tone; saturated colour is reserved for
  // dropped shapes and the goal.
  render: {
    background: '#14161b',           // space
    stars: { layers: [3, 30, 300], density: 0.35, dot: 1, color: 'rgba(255,255,255,0.35)', fadeInPx: 14, fadeOutPx: 1400 },
    planet: '#21242c',
    ink: '#2e313a',                  // the ground
    inkEdge: 'rgba(255,255,255,0.08)',
    grid: 'rgba(255,255,255,0.045)',     // build-grid lines, once a cell is at least gridFadeInPx wide
    gridDrag: 'rgba(255,255,255,0.1)',   // ...brighter while a tile is being dragged
    gridFadeInPx: 10,
    cellBlocked: 'rgba(255,140,66,0.3)', // the cell a dragged tile cannot move into
    tool: '#e8e2d1',                 // level pieces
    toolDim: '#b3ad9c',              // level piece detail (nozzle, pivot, etc.)
    toolField: 'rgba(232,226,209,0.06)',
    ship: '#8fb8e8',                 // ship parts
    shipDim: '#5f84b3',              // ship part detail (wheel hub, spokes)
    // Fused parts (frame, ballast) are a different metal on purpose: no
    // joints, no give, and you can see at a glance which blocks are which.
    shipFused: '#a8b3c4',
    shipFusedDim: '#71798a',
    shipHot: '#ffb347',              // a part doing something right now (gyro fighting, jumper charged)
    hazard: '#e08a5a',               // level pieces that hurt or move on their own
    hazardDim: '#a45f3c',
    goal: '#7fd18a',
    text: 'rgba(255,255,255,0.7)',
    hover: 'rgba(255,255,255,0.28)',
    selected: 'rgba(255,255,255,0.9)',
    handle: '#e8e2d1',               // handles on a selected component
    marquee: 'rgba(255,255,255,0.55)',
    marqueeFill: 'rgba(255,255,255,0.05)',
    // the bench: the cells a job lets the player build in
    zone: 'rgba(239,231,211,0.55)',
    zoneFill: 'rgba(239,231,211,0.035)',
    zoneHatch: 'rgba(239,231,211,0.07)',
  },
};

// Controls strip shown bottom-centre: [keys, action]. Copy lives here so
// wording changes don't touch code.
export const HINT_LINES = [
  ['space', 'play / stop'],
  ['drag', 'move'],
  ['shift-drag', 'copy'],
  ['drag space', 'box select'],
  ['D', 'duplicate'],
  ['Q / E · wheel', 'turn'],
  ['del', 'remove'],
  ['right-drag', 'pan'],
  ['wheel', 'zoom'],
  ['H', 'home'],
];
