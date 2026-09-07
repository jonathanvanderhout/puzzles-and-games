// gameConfig.js — the one file to open when you want to change how the game
// plays. Every number the simulation, satellite, rings, ships, bins, economy, camera and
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
    // Collision layers (bit masks). Rapier skips a pair unless BOTH sides
    // accept the other, so: objects hit everything; components and the
    // fixed world (floor, bin walls) each only accept objects. A swinging
    // gate or spinner therefore passes through planks, bin walls, the floor
    // and other arms instead of jamming on them.
    layers: { object: 0x0001, component: 0x0002, world: 0x0004 },
  },

  // ---- world ------------------------------------------------------------
  world: {
    floorY: 0,                     // y of the floor's top surface
    floorHalfWidth: 24,            // the pad is exactly the grid's width (grid.halfCols × cell); things roll off the ends
    floorThickness: 1,
    floorFriction: 0.7,
    floorRestitution: 0.05,
    despawnBelowFloor: 30,         // objects that fall this far past the floor are reaped
  },

  // ---- build grid -------------------------------------------------------
  // Every component is a tile in this grid: one per cell, centred, facing
  // one of eight directions. The grid stands on the floor, centred on x = 0.
  // Tiles cannot be placed outside it or on top of each other.
  grid: {
    cell: 1,                       // metres per cell (an object is 0.64 across, so one fits with room)
    halfCols: 24,                  // columns each side of x = 0
    rows: 24,                      // rows up from the floor (the satellite band tops out at 26)
  },

  // ---- planet -----------------------------------------------------------
  // The facility sits on a flat pad (the physical floor above) on top of a
  // big round planet. The planet is drawn only: its top is tangent to the
  // floor at x = 0 and it curves away under the pad's edges. Rings are
  // measured from its centre, so "altitude" means height above the surface.
  planet: {
    radius: 600,
  },

  // ---- camera -----------------------------------------------------------
  camera: {
    start: { x: 0, y: -7 },        // world point at the centre of the screen on boot
    zoom: { min: 0.012, max: 2.5, wheelFactor: 1.1 },   // min is far enough out to see every ring
    homeZoom: 1,                   // the Home button / H key restores start + homeZoom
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

  // ---- building ---------------------------------------------------------
  // The hall that houses the bins: what the raiders are after. Its extent
  // is derived from the bins (their span plus `margin` cells each side,
  // snapped to grid lines); it is open on top so drops still reach the
  // bins. A rock that reaches its floor, walls or bins is absorbed and
  // takes health off it; at zero the game is over.
  building: {
    margin: 1,                     // cells of hall beyond the outermost bin walls
    height: 4,                     // wall height, metres (bins are 2)
    wallThickness: 0.3,
    maxHealth: 20,
  },

  // ---- defence ----------------------------------------------------------
  // Rocks are the enemy's asteroids: hostile objects. Only turrets (and,
  // later, shields) can break one. A rock that hits a component damages it
  // and carries on; one that reaches the building is absorbed there with
  // damage; one that lands on bare pad just lies there until shot.
  // Components have health too and break for good when it runs out.
  defense: {
    componentHealth: 3,            // hits a component takes before it breaks (per-type override: def.health)
    componentHitCooldown: 0.5,     // seconds before the same rock can hurt the same component again (a rock bouncing in place)
    rock: {
      radius: 0.38,
      density: 2,
      hp: 2,                       // turret hits to break one
      damage: 1,                   // health taken from whatever it lands on
      fill: '#8b6a4a',             // brown, for now
      mark: '#5e4630',
    },
    bullets: {
      speed: 30,                   // m/s
      life: 1.2,                   // seconds before a miss fades out
      radius: 0.07,
    },
  },

  // ---- enemies ----------------------------------------------------------
  // Raiders: enemy ships that live in the belts, take a rock and drop it
  // somewhere random above the building. The fleet grows over time.
  enemies: {
    graceSeconds: 15,              // no raiders before this
    start: 1,                      // raiders once the grace period ends
    addEvery: 45,                  // seconds between each extra raider
    max: 8,
    dropAltitude: 22,              // metres above the floor where rocks are let go
    dropSpread: 1.0,               // drop x is anywhere within this fraction of the building's half-width, about its centre
    dropSpeed: 4,                  // m/s downward when released
  },

  // ---- satellite --------------------------------------------------------
  // The orbital processing station. Ships unload asteroids into it and it
  // drops them toward the facility below. It idles with a slow drift and
  // the player can drag it anywhere inside the band.
  satellite: {
    start: { x: 0, y: -14 },
    band: {                        // where the player may put it
      minAltitude: 8,              // metres above the floor
      maxAltitude: 26,
      maxX: 20,                    // |x - bins.centerX| limit
    },
    drift: { ampX: 0.35, ampY: 0.2, periodX: 11, periodY: 7 },   // idle wobble, metres / seconds
    bodyHalfWidth: 0.9,            // hit box + drawn hull
    bodyHalfHeight: 0.45,
    panelSpan: 2.2,                // solar panels, tip to tip
    dropOffset: 0.9,               // objects appear this far below the hull centre
    dropJitterX: 0.6,              // random horizontal scatter on the drop
    dockOffset: 1.4,               // ships park this far above the hull centre to unload
    minPixels: 12,                 // never drawn narrower than this when zoomed out
  },

  // ---- bins -------------------------------------------------------------
  // One bin per colour, centred as a row on binsCenterX. Bins are real
  // geometry (two walls on the floor); objects inside stay physical. Each
  // bin is nudged so its walls sit on grid lines: three cells wide, two
  // tall by default (width = 3 × cell − wallThickness).
  bins: {
    centerX: 0,
    spacing: 5,                    // centre-to-centre
    width: 2.84,                   // inner width, wall to wall
    wallHeight: 2,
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
      plank:   { start: 3, cost: 1 },
      wedge:   { start: 1, cost: 1 },
      puffer:  { start: 0, cost: 2 },
      gate:    { start: 0, cost: 2 },
      kicker:  { start: 0, cost: 2 },
      bumper:  { start: 0, cost: 1 },
      spinner: { start: 0, cost: 2 },
      portal:  { start: 0, cost: 3 },
      turret:  { start: 1, cost: 2 },
    },
    // Per ship type: how many you start with, and what one more costs.
    // Hostile types are not listed here; they are never for sale.
    ships: {
      scout: { start: 1, cost: 3 },
    },
  },

  // ---- resource rings ---------------------------------------------------
  // Asteroid belts orbiting the planet. Each entry becomes one ring in
  // registry/rings.js. A ring is a stock of asteroids in an arc-shaped band;
  // ships take one at a time and it refills at replenishPerSecond while
  // below capacity. `yields` is null (= every spawnable object type, by its
  // spawnWeight) or an explicit [{ type, weight }] list. To add a ring with
  // a new resource: register the object type, then add an entry here.
  rings: [
    {
      id: 'inner',
      label: 'Inner belt',
      altitude: 150,               // metres above the planet surface (at x = 0)
      width: 14,                   // radial thickness of the band
      arcHalfAngle: Math.PI / 9,   // half-span, centred straight above the facility
      capacity: 300,
      replenishPerSecond: 2,
      yields: null,
      asteroidRadius: 1.2,         // drawn size (metres); asteroids are not physical
    },
    // Each ring out is twice as far. Same rules and yields for now; the
    // point of a farther belt is that a ship's round trip takes longer.
    {
      id: 'middle',
      label: 'Middle belt',
      altitude: 300,
      width: 14,
      arcHalfAngle: Math.PI / 9,
      capacity: 300,
      replenishPerSecond: 2,
      yields: null,
      asteroidRadius: 1.2,
    },
    {
      id: 'outer',
      label: 'Outer belt',
      altitude: 600,
      width: 14,
      arcHalfAngle: Math.PI / 9,
      capacity: 300,
      replenishPerSecond: 2,
      yields: null,
      asteroidRadius: 1.2,
    },
  ],

  // ---- ships ------------------------------------------------------------
  // Tunables for each ship type in registry/ships.js. speed is m/s. With
  // the inner belt ~135–270 m from the satellite (mean ≈ 200 m, so ≈ 400 m
  // per round trip) a scout at 160 m/s plus two 0.25 s dwells lands one
  // asteroid roughly every 3 s.
  ships: {
    scout: {
      speed: 160,
      dwell: 0.25,                 // seconds to load at the belt / unload at the satellite
      size: 1.1,                   // hull length, metres
      minPixels: 7,                // never drawn smaller than this when zoomed out
    },
    raider: {                      // the enemy's hauler (see CONFIG.enemies for the fleet)
      speed: 120,
      dwell: 0.6,
      size: 1.3,
      minPixels: 7,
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
      // A plank is one tile long: it fills its cell flat, and stretches
      // corner to corner (cell × √2) on a diagonal so tiles chain into ramps.
      halfHeight: 0.08,
      friction: 0.4,
      restitution: 0.2,
    },
    wedge: {
      size: 1,                     // leg length of the right-triangle deflector; = grid.cell so it fills its tile
      friction: 0.3,
      restitution: 0.3,
    },
    gate: {
      length: 1.5,                 // default arm length from the pivot (metres; the pivot sits at the tile centre)
      minLength: 1,
      maxLength: 4,
      halfHeight: 0.08,
      pivotRadius: 0.16,           // drawn pivot
      rest: -Math.PI / 4,          // default rest position, from straight down (rad; + = clockwise); positions snap to 45°
      open: Math.PI / 4,           // default open position (where the arm goes for its colour); both may be anywhere on the circle
      // The arm has to cross open−rest to change its answer. At the default
      // speed that is 0.17 s; an object at drop speed (~15 m/s) crosses the
      // range in ~0.33 s, so one object always beats the arm and the limit
      // bites when two arrive close together.
      swingSpeed: Math.PI * 2.4,   // rad/s
      maxSwingSpeed: Math.PI * 6,
      range: 5,                    // default trigger range, metres from the pivot
      maxRange: 12,
      arc: Math.PI * 2,            // default trigger arc (2π = all round)
      arcDir: 0,                   // default arc direction, from straight up (rad; + = clockwise)
      cooldown: 0.8,               // paddle mode: seconds after a swing before it can fire again
      // The arm is a real hinged body turned by a motor, not a kinematic
      // wall, so a pinched object stalls it instead of being launched.
      // strength = torque per rad/s of speed error (unloaded the arm trails
      // its setpoint by about a frame); catchup caps how much faster than
      // swingSpeed it may chase, which bounds the force it can pinch with.
      motorStrength: 100,          // user wants a firm arm; corner pinches can reach ~20 m/s at this strength (normal drop ~15)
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
      kick: 4,                     // impulse (N·s) given outward on contact; ~12 m/s to a circle
      cooldown: 0.25,              // seconds before the same object can be kicked again
      spread: 0.12,                // radians of random error on the kick direction: no perfect vertical loops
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
    turret: {
      radius: 0.4,                 // the base; solid, so a rock can land on it and break it
      range: 8,                    // metres; default, adjustable
      maxRange: 16,
      fireRate: 2,                 // shots per second; default, adjustable
      maxFireRate: 6,
      turnSpeed: 8,                // rad/s the barrel can swing
      aimTolerance: 0.2,           // rad; fires once the barrel is this close to the lead
      damage: 1,                   // per bullet (a rock has defense.rock.hp)
      friction: 0.3,
      restitution: 0.2,
    },
    portal: {
      radius: 0.5,                 // entrance and exit rings
      exit: { dx: 4, dy: -2 },     // default exit offset from the entrance, in whole tiles (metres when cell = 1)
      cooldown: 0.4,               // seconds an object ignores every portal after a jump
      boost: 1,                    // default speed multiplier on exit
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
    wheelRotateNotch: 60,          // wheel delta (px) per 45° turn when rotating a tile; one mouse notch is ~100
    handleRadius: 0.22,            // grab radius (metres) of a selected component's handles (the portal exit)
    handleMinPixels: 9,            // ...but never smaller than this on screen
    contextClickSlop: 5,           // a right-click that moves less than this (px) opens the menu; more = pan
    boxSelectSlop: 4,              // a left-drag on empty space that moves less than this (px) is a click; more = box select
  },

  // ---- effects ----------------------------------------------------------
  effects: {
    incinerateParticles: 10,
    clearParticles: 8,
    particleLife: 0.5,
  },

  // ---- render -----------------------------------------------------------
  // Three roles, three tones. World structure (planet, pad, bins, satellite)
  // is dark ink; everything the player owns (components, ships) is one bone
  // tone; saturated colour is reserved for sortable objects and the
  // asteroids that become them, so colour always means "sort me".
  render: {
    background: '#14161b',           // space
    // Star field: one dot per cell, per layer. A layer fades in as its cell
    // grows past fadeInPx on screen and out as it passes fadeOutPx.
    stars: { layers: [3, 30, 300], density: 0.35, dot: 1, color: 'rgba(255,255,255,0.35)', fadeInPx: 14, fadeOutPx: 1400 },
    planet: '#21242c',
    ring: 'rgba(255,255,255,0.045)',  // the belt's band
    ink: '#2e313a',                  // pad, bin walls, building walls, satellite
    inkEdge: 'rgba(255,255,255,0.08)',
    building: 'rgba(255,255,255,0.035)',   // the hall's interior, so it reads as a room
    grid: 'rgba(255,255,255,0.045)',     // build-grid lines, once a cell is at least gridFadeInPx wide
    gridDrag: 'rgba(255,255,255,0.1)',   // ...brighter while a tile is being dragged
    gridFadeInPx: 10,
    cellBlocked: 'rgba(255,140,66,0.3)', // the cell a dragged tile cannot move into
    tool: '#e8e2d1',                 // components
    toolDim: '#b3ad9c',              // component detail (nozzle, etc.)
    toolField: 'rgba(232,226,209,0.06)',
    ember: '#ff8c42',                // incineration, impacts
    enemy: '#b8543a',                // raider hulls
    bullet: '#fff3d6',
    health: '#e8e2d1',               // component / building health bars
    healthBack: 'rgba(255,255,255,0.12)',
    text: 'rgba(255,255,255,0.7)',
    hover: 'rgba(255,255,255,0.28)',
    selected: 'rgba(255,255,255,0.9)',
    handle: '#e8e2d1',               // end handles on a selected component
    marquee: 'rgba(255,255,255,0.55)',   // box-select rectangle outline
    marqueeFill: 'rgba(255,255,255,0.05)',
  },
};

// Controls strip shown bottom-centre: [keys, action]. Copy lives here so
// wording changes don't touch code.
export const HINT_LINES = [
  ['drag', 'move tile'],
  ['drag space', 'box select'],
  ['shift-click', 'add to selection'],
  ['shift-drag', 'drag a copy · paint copies'],
  ['D', 'duplicate'],
  ['right-drag', 'pan'],
  ['wheel', 'zoom · turn over a tile'],
  ['Q / E', 'turn 45°'],
  ['del', 'return tile'],
  ['right-click', 'tile menu'],
  ['H', 'home view'],
];
