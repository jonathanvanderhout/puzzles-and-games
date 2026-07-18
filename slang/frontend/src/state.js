// The shared, mutable game state — one object every stateful concern reads and
// writes. Centralising it here makes ownership explicit: instead of ~40 free
// module-level `let`s scattered through main.js, each section imports `G` and
// mutates named fields. Nothing here reassigns the object, only its properties,
// so importers always see live values.
//
// Grouped loosely by concern (level/mode, world contents, climb/camera, run
// stats, physics handles, and the launch state machine). `bestH` is the only
// field seeded from persistence; customLevels is hydrated by main.js on boot.
export const G = {
  // --- level & mode ---
  LEVELS: [],                 // shipped campaign, fetched from the API
  level: 0,                   // index into ALL() when playing levels
  gameMode: 'endless',        // 'endless' | 'levels'
  endlessKind: 'fling',       // 'fling' | 'fly'
  exit: null,                 // level exit vortex {x,y}
  blocks: [],                 // static obstacle blocks (levels)
  customLevels: loadCustom(), // localStorage-backed user levels
  testing: false,             // editor "Test" runs an unsaved level
  testLevel: null,
  communityLevel: null,       // someone else's published level, played in place
  communityList: [],          // the browsed community list you're playing through;
                              // entries gain .full (the server's complete level json)
                              // as neighbours are prefetched for the next-level slide
  communityIdx: -1,           // index of communityLevel within communityList
  lvlW: 9.6,                  // current world bounds in metres
  lvlH: 16,
  TRUNKS: [4.8],              // tree trunk x positions
  biome: 'orchard',           // visual style only (tree.js)

  // --- designer-made world contents ---
  polys: [], polyBodies: [],  // polygon obstacles + their live physics bodies
  balls: [], ballBodies: [],  // material circles (polygon conventions) + bodies
  circles: [], circleBodies: [], // enemy balls + bodies
  portals: [],                // teleport portal pairs
  coins: [],                  // fly-through pickups
  texts: [],                  // tutorial labels {x, y, text, size} — draw-only, no physics
  redCoinTotal: 0,            // red coins counted into the 🍎 tally
  spikes: [],                 // fly-mode deadly blocks
  spikeBase: 16,              // y of the ground-thorn base; rises in fling mode

  headLock: {p:null},         // portal end the player just exited from

  // --- continuous climb & camera ---
  pegs: [], branches: [],
  camY: 0, camTarget: 0,      // viewport top edge, metres
  camX: 0, camTargetX: 0,     // viewport left edge (big levels scroll sideways)
  camParked: false,           // view held where the player panned it, at rest
  minY: 16, genY: 0, lastShownH: -1,
  baseY: 16,                  // height-0 reference (start hang point)

  // --- run stats ---
  bestH: parseInt(localStorage.getItem('slingBestH')) || 0,
  apples: 0,
  puffs: 0,                   // wind-puff charges
  shots: 0,                   // launches used this attempt (win-screen stat)
  autoPuffAt: 0,              // tick the auto-climber may next spend a wind puff
  windsSent: 0,               // wind puffs fired this attempt (win-screen stat)
  startT: 0,                  // performance.now() when the attempt began

  // --- physics handles ---
  world: null, head: null, headCollider: null,
  wallColliders: [], pegBodies: [],

  // --- launch state machine ---
  state: null,                // {mode:'resting'|'aiming'|'flying'|'grounded'|'done', ...}
  aim: null, aimPrev: null,
  cooldown: 0, stallFrames: 0,
  auto: false, autoWait: -1, autoPlan: null,   // auto-climb AI
  trail: [], particles: [], winds: [],
  shards: [], rings: [],      // gate-burst debris + shockwaves
  ticks: 0,
  outro: null,                // {kind:'win'|'ko', t, dur, reveal} — the end-of-run
                              // canvas beat that plays before the end screen shows



  // --- app mode ---
  designing: false,           // the fullscreen level designer is open
  replaying: false,           // a recorded run is being re-simulated (input locked)
  watching: false,            // the Watch Replays feed is driving playback (ui/watch.js)
  holdSim: false,             // draw but don't tick — a staged replay waits at its first
                              // frame until the watch feed's slide lands it in full view
  exporting: false,           // videoExport.js is driving tick+draw (frame() stands down)
};

// user-made levels persist in localStorage and join the selector after LEVELS.
// Each record carries API bookkeeping (apiId, published, beaten) alongside its
// pure level_data — see the designer store wiring in main.js.
function loadCustom(){
  try{ return JSON.parse(localStorage.getItem('slingCustomLevels')) || []; }catch(e){ return []; }
}
export function persistCustom(){
  try{ localStorage.setItem('slingCustomLevels', JSON.stringify(G.customLevels)); }catch(e){}
}

// the flat level list `level` indexes into: shipped campaign first, then the
// player's own customs. The level browser and win/advance logic address it.
export const ALL = () => G.LEVELS.concat(G.customLevels);
