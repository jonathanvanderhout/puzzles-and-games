// Shared environment + constants: the canvas/context, world dimensions and the
// metre↔pixel scale, the fixed timestep, and the tuning constants that aren't
// slider-driven (start point, camera line, thorn height, fly-mode knobs,
// collision groups, portal threshold). Everything here is immutable and
// imported wherever it's needed; live tuning lives in config/params.js (P), and
// mutable game state in state.js (G).

export const cv = document.getElementById('c');
export const ctx = cv.getContext('2d');
export let W = 480, H = 800;                          // viewport, canvas px (desktop wide view resizes it)
export const S = 50;                                  // 50 px per physics-meter
const dpr = Math.min(window.devicePixelRatio || 1, 2);
cv.width = W*dpr; cv.height = H*dpr;
ctx.setTransform(dpr,0,0,dpr,0,0);
export const mx = () => W/S, my = () => H/S;          // VIEWPORT size in metres
// design-format world size: one phone screen in metres. World GENERATION and
// level defaults always use these fixed values, so a bigger desktop viewport
// only ever shows more of the world — it never makes the world itself bigger.
export const baseMX = 9.6, baseMY = 16;
export const DT = 1/60;

// desktop wide view: swap the canvas resolution (1 canvas px == 1 CSS px, so
// everything renders at exactly the size it has in the 480-wide phone format)
export function setViewSize(w, h){
  W = w; H = h;
  cv.width = W*dpr; cv.height = H*dpr;
  ctx.setTransform(dpr,0,0,dpr,0,0);
}

// camera clamps that stay sane when the viewport outgrows the level:
// X centres the level in the view, Y anchors the ground to the bottom edge.
export function camClampX(x, lvlW){
  const over = lvlW - mx();
  return over >= 0 ? Math.min(Math.max(x, 0), over) : over/2;
}
export function camClampY(y, lvlH){
  const over = lvlH - my();
  return over >= 0 ? Math.min(Math.max(y, 0), over) : over;
}

// start hang point sits exactly on the camera eye-line (my * CAM_LINE) so the
// opening frame keeps the ground in view, and stays high enough that a full
// pull-back (hang + maxStretch ≈ 3.3 m) clears the thorns
export const START = {x:4.8, y:8.5};
export const CAM_LINE = 0.58;                         // character rests this far down the screen
export const SPIKE_H = 0.6;                           // thorns on the ground are the only thing that kills
                                                      // (fling mode: the floor rises at P.spikeRise once the
                                                      // first launch is away — no camping on an apple)

// ---- Fly-mode tuning — all the knobs for the spike-climb in one place ----
export const FLY = {
  WIDTH_MULT:   3,      // total width = this × the screen width (walls included)
  WALL_PAD:     4.8,    // thick side walls, half a screen (mx/2) each — the player
                        // can never reach the camera clamp, so the axolotl stays
                        // centred and aiming feels the same at either edge
  SAFE_HEIGHT:  22,     // metres of blue-coin-only warm-up before any danger blocks
  SAFE_COIN_GAP: 2.0,   // vertical spacing of the warm-up blue coins
  ROW_GAP:      6.0,    // base vertical metres between danger rows…
  ROW_GAP_RAND: 2.0,    // …plus a random 0–this on top
  ROW_TIGHTEN:  0.6,    // rows draw this many metres closer at max difficulty
  GAP:          3.2,    // horizontal gap to thread through, easiest…
  GAP_MIN:      2.2,    // …tightening to this at max difficulty
  DIFF_RAMP:    90,     // metres (past the warm-up) to reach max difficulty
  MID_CHANCE:   0.45,   // chance a row's gap floats mid-shaft instead of hugging a wall
  MOVE_CHANCE:  0.12,   // base chance a block slides sideways…
  MOVE_RAMP:    0.30,   // …rising by this much at max difficulty
  MOVE_AMP:     0.6,    // a moving block sweeps this fraction of the gap (never seals it)
  COINS_PER_ROW: 5,     // coins in the trail up through each gap
  COIN_SPACING: 0.85,   // vertical spacing of that trail
  RED_CHANCE:   0.55,   // chance the trail's middle coin is a red (scoring) one
  RED_BONUS:    0.18,   // chance a row also drops a lone red out in the open
  ENEMY_START:  25,     // metres past the warm-up before enemies appear
  GHOST_CHANCE: 0.06,   // per-row ghost chance once enemies start…
  GHOST_RAMP:   0.10,   // …rising by this at max difficulty
  GHOST_MAX:    2,      // live ghosts at once
  SENTRY_CHANCE: 0.10,  // per-row chance of a thorn ball sweeping the shaft…
  SENTRY_RAMP:  0.15,   // …rising by this at max difficulty
};

// collision groups: wood pegs are solid ONLY to enemy balls — the player
// still flies through pegs and attaches by proximity. A collider pair
// interacts when each side's membership overlaps the other's filter.
export const GROUPS = {
  world: (0x0001<<16) | 0xFFFF,   // walls, polys, player: hit everything
  enemy: (0x0004<<16) | 0xFFFF,   // enemy balls: hit everything incl. pegs
  peg:   (0x0002<<16) | 0x0004,   // wood pegs: hit enemy balls only
  // the head while drawing back a sling: a kinematic body wins every contact,
  // so it would shove any dynamic body it overlaps with infinite force. Filter
  // 0 = touch nothing, so the pull-back can't push crates/dynamic polys around.
  // clampAim still keeps the head geometrically out of every solid, and
  // anchoring is a pure geometry query, so attaching to dynamic polys is
  // unaffected. Restored to `world` the instant the head goes dynamic again.
  aim:   (0x0001<<16) | 0x0000,   // player while aiming: hit nothing
  // spinners (any pinned dynamic shape — driven or free-swinging) sweep THROUGH
  // fixed designer polygons AND the world boundary walls, so an arm/wheel doesn't
  // jam against static geometry it overlaps. Those colliders sit in the `phase`
  // membership bit (0x0008); the spinner is the one collider that filters that bit
  // out. They still hit the player, enemies and any dynamic/kinematic body, and
  // every other body's 0xFFFF filter keeps hitting them exactly as before.
  phase:   (0x0008<<16) | 0xFFFF,                 // fixed polys + boundary walls
  spinner: (0x0001<<16) | (0xFFFF & ~0x0008),     // spinner shapes (pinned dynamic)
};

export const PORTAL_R = 0.55;      // teleport trigger radius

// tree trunk x positions for a world of width w — one tree per ~screen
export function trunksFor(w){
  const n = Math.max(1, Math.round(w/9.6)), sp = w/n;
  return Array.from({length:n}, (_,i)=>sp*(i+0.5));
}
