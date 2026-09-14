// gameConfig.js — the one file to open when you want to change how the game
// plays. Every number the simulation, the board, the pieces, the waves, the
// economy, the camera and the renderer read lives here. Nothing in here is
// code; it's all data.
//
// Things that are *definitions* rather than tunables (what shapes exist,
// what a piece IS) live in src/registry/*.js — but their tunable numbers
// still get pulled from this file so you rarely have to open the registries
// just to rebalance.

export const CONFIG = {
  // ---- units / time ------------------------------------------------------
  pixelsPerMeter: 50,              // base zoom: 1 physics metre == this many CSS px at zoom 1
  physics: {
    gravity: 14,                   // m/s², +y is DOWN (screen-space convention)
    dt: 1 / 60,                    // fixed simulation step (seconds)
    maxStepsPerFrame: 6,           // catch-up cap after a hitch (× speed); sim never pauses, it just slows
    // Collision layers (bit masks). Rapier skips a pair unless BOTH sides
    // accept the other. `object` is a ball: it hits everything. Pieces
    // (`component`) and the board (`world`: pegs, walls) each only accept
    // balls, so a swinging arm passes through the pegs around it.
    layers: { object: 0x0001, component: 0x0002, world: 0x0004 },
  },

  // ---- the board ----------------------------------------------------------
  // A plinko board: `cols` × `rows` pegs in staggered rows (odd rows shift
  // half a cell right and lose their last peg), walls down both sides, the
  // spout above, the vault below. Every peg is a cell of the build grid
  // (src/grid.js); a piece built on a peg replaces it.
  board: {
    cell: 1,                       // metres between pegs
    cols: 15,                      // pegs across an even row
    rows: 14,                      // rows of pegs
    pegRadius: 0.11,
    pegFriction: 0.2,
    pegRestitution: 0.45,
    wallFriction: 0.1,
    wallRestitution: 0.3,
    wallThickness: 0.5,
    spoutHeight: 3.5,              // metres of open air above the top row that a ball drops through
    spoutSpread: 0.7,              // balls start anywhere in this fraction of the width (centred)
    spoutJitter: 1.5,              // m/s of random sideways speed a ball starts with
    vaultDepth: 1.2,               // metres below the bottom row before a ball counts as arrived
    despawnBelow: 20,              // safety net: anything this far below the vault is reaped
    stuckAfter: 2.5,               // seconds a ball may sit still before it is nudged loose
    stuckNudge: 3,                 // m/s of that nudge
  },

  // ---- balls --------------------------------------------------------------
  // The two teams. Each is a circle type in registry/objects.js; sortKey is
  // what a piece's "affects" filter matches on.
  teams: [
    { key: 'good',  label: 'Good guy', plural: 'Good guys', hex: '#3e8ef7', mark: '#1f5db3' },
    { key: 'enemy', label: 'Enemy',    plural: 'Enemies',   hex: '#8b5a2b', mark: '#4f3015' },
  ],
  ball: {
    shape: 'circle',
    geom: { radius: 0.27 },
    density: 1,
    friction: 0.3,
    restitution: 0.35,
    linearDamping: 0.02,
  },

  // ---- economy ------------------------------------------------------------
  // Coins are the shield: an enemy that reaches the vault takes its toll out
  // of the purse, and only when the purse cannot cover it does the vault
  // itself take the hit.
  economy: {
    start: 60,                     // coins at the beginning
    goodWorth: 4,                  // coins a good guy pays on reaching the vault
    enemyToll: 10,                 // coins an enemy takes on reaching the vault (grows per wave: see waves)
    bounty: 3,                     // coins for an enemy destroyed on the board
    vaultHearts: 5,                // hits the vault takes with an empty purse before it falls
    sellRefund: 0.5,               // fraction of everything spent on a piece that Sell gives back
  },

  // ---- waves --------------------------------------------------------------
  // Good guys drop steadily the whole game. Enemies come in waves: wave n
  // drops `count(n)` of them, `interval(n)` seconds apart, and after the last
  // one lands a breather of `breather` seconds starts before the next wave
  // (Call wave skips it). Enemies get tougher as the waves go on.
  waves: {
    firstBreather: 25,             // seconds to build before wave 1
    breather: 14,
    goodInterval: 1.4,             // seconds between good guys
    count: (n) => 4 + n * 2,
    interval: (n) => Math.max(0.45, 1.6 - n * 0.08),
    hp: (n) => 1 + Math.floor(n / 3),
    toll: (n) => 10 + n * 2,
    worthBonus: (n) => Math.floor(n / 4),   // good guys are worth a little more later on
  },

  // ---- camera -------------------------------------------------------------
  camera: {
    zoom: { min: 0.3, max: 2.5, wheelFactor: 1.1 },
    panButton: 2,                  // mouse button that pans (2 = right)
    fitPad: 0.05,                  // air around the board when Home frames it
    fitMaxZoom: 1.6,
    viewInsets: { left: 330, right: 230, top: 0, bottom: 70 },   // screen px under the UI, left out of the framing
  },

  // ---- piece tunables (the registry reads these) ---------------------------
  components: {
    puffer: {
      range: 3.0,                  // metres the puff reaches
      coneHalfAngle: Math.PI / 6,  // half-width of the cone
      strength: 32,                // force (N) at point blank, falls off quadratically
      hitRadius: 0.4,
    },
    bumper: {
      radius: 0.42,
      kick: 4,                     // impulse (N·s) given outward on contact
      cooldown: 0.25,              // seconds before the same ball can be kicked again
      spread: 0.12,                // radians of random error on the kick direction
      friction: 0.2,
      restitution: 0.6,
    },
    spinner: {
      length: 2,                   // it sweeps the neighbouring pegs as it turns
      halfHeight: 0.08,
      spin: Math.PI,               // rad/s; negative = clockwise
      motorStrength: 100,          // hinged + motor-driven: holds its spin, stalls on a jam
      friction: 0.7,
      restitution: 0.2,
    },
    portal: {
      radius: 0.5,                 // entrance and exit rings
      exit: { dx: 3, dy: -2 },     // default exit offset from the entrance, in whole pegs
      cooldown: 0.4,               // seconds a ball ignores every portal after a jump
      boost: 1,                    // default speed multiplier on exit
    },
    gate: {
      length: 1.5,                 // arm length from the pivot
      halfHeight: 0.08,
      pivotRadius: 0.16,
      rest: -Math.PI / 4,          // rest position, from straight down (rad; + = clockwise); positions snap to 45°
      open: Math.PI / 4,           // open position (where the arm goes when triggered)
      swingSpeed: Math.PI * 2.4,   // rad/s
      range: 3,                    // trigger range, metres from the pivot
      arc: Math.PI,                // trigger arc (2π = all round)
      arcDir: 0,                   // trigger arc direction, from straight up (rad; + = clockwise)
      cooldown: 0.8,               // paddle mode: seconds after a swing before it can fire again
      motorStrength: 100,
      motorCatchup: 2,
      friction: 0.25,
      restitution: 0.1,
    },
    kicker: {
      length: 1.0,                 // paddle length (across the facing direction)
      thickness: 0.16,
      rest: 0.45,                  // paddle face distance from the base at rest
      stroke: 1.0,                 // how far the paddle travels on a strike
      speed: 16,                   // m/s of the strike; balls leave at about this speed
      retractTime: 0.25,
      cooldown: 1.0,
      triggerDepth: 0.6,           // zone in front of the face; a ball's EDGE entering it fires
      hitRadius: 0.35,
      friction: 0.3,
      restitution: 0.4,
    },
    magnet: {
      range: 3,
      strength: 30,                // N at point blank; negative pushes instead of pulls
      hitRadius: 0.4,
    },
    mint: {
      radius: 0.3,
      payout: 2,                   // coins per good guy that touches it (once per ball per cooldown)
      cooldown: 1.5,
      friction: 0.3,
      restitution: 0.5,
    },
    zapper: {
      range: 2.2,                  // metres
      dps: 1.2,                    // damage per second to every enemy in range
      hitRadius: 0.4,
    },
    spike: {
      radius: 0.3,
      damage: 1,                   // per touch
      cooldown: 0.5,               // per ball
      friction: 0.6,
      restitution: 0.1,
    },
  },

  // ---- input --------------------------------------------------------------
  input: {
    wheelRotateNotch: 60,          // wheel delta (px) per 45° turn when rotating a piece; one mouse notch is ~100
    handleRadius: 0.22,            // grab radius (metres) of a selected piece's handles (the portal exit)
    handleMinPixels: 9,            // ...but never smaller than this on screen
    contextClickSlop: 5,           // a right-click that moves less than this (px) opens the menu; more = pan
    pegPick: 0.45,                 // metres from a peg's centre that count as clicking it
  },

  // ---- effects ------------------------------------------------------------
  effects: {
    clearParticles: 8,
    particleLife: 0.5,
    coinLife: 1.1,                 // seconds a "+4" floats
  },

  // ---- render -------------------------------------------------------------
  // The board is dark ink; pieces are one bone tone; saturated colour is
  // reserved for the two teams and for coins.
  render: {
    background: '#14161b',
    stars: { layers: [3, 30, 300], density: 0.35, dot: 1, color: 'rgba(255,255,255,0.35)', fadeInPx: 14, fadeOutPx: 1400 },
    boardFill: '#1b1e25',
    boardEdge: 'rgba(255,255,255,0.08)',
    wall: '#2e313a',
    peg: '#5a5f6b',
    pegHover: '#a9aeb9',
    pegSelected: '#e8e2d1',
    vault: '#2e313a',
    vaultDoor: '#3b3f4a',
    vaultHit: '#c9432a',
    heart: '#c9432a',
    heartLost: 'rgba(255,255,255,0.12)',
    spout: '#3b3f4a',
    coin: '#f2c94c',
    tool: '#e8e2d1',                 // pieces
    toolDim: '#b3ad9c',              // piece detail (nozzle, pivot, etc.)
    toolField: 'rgba(232,226,209,0.06)',
    income: '#7fd18a',               // pieces that make coins
    danger: '#e08a5a',               // pieces that hurt enemies
    text: 'rgba(255,255,255,0.7)',
    hover: 'rgba(255,255,255,0.28)',
    selected: 'rgba(255,255,255,0.9)',
    handle: '#e8e2d1',
    cellBlocked: 'rgba(255,140,66,0.3)',
    gridFadeInPx: 10,
  },
};

// Controls strip shown bottom-centre: [keys, action].
export const HINT_LINES = [
  ['click peg', 'build'],
  ['drag', 'move'],
  ['Q / E · wheel', 'turn'],
  ['U', 'upgrade'],
  ['del', 'sell'],
  ['right-drag', 'pan'],
  ['wheel', 'zoom'],
  ['H', 'home'],
  ['space', 'call wave'],
];
