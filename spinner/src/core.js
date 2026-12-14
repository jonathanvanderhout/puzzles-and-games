// Shared constants: the board, the units, and the feel. Everything that the
// game, the editor and the solver must agree on lives here, so a tuning change
// can never make the editor lie about what play will do.

// Levels are authored in "design pixels"; physics runs in metres at PX design
// pixels per metre. Each level has its own size (its boundary): the ball is
// lost past the sides or the bottom. BOARD is the size of levels that don't
// say (all the early ones); new levels start big (NEW_SIZE).
export const BOARD = { w: 900, h: 460 };
export const NEW_SIZE = { w: 2000, h: 1200 };
export const SIZE_MIN = { w: 400, h: 300 };
export const SIZE_MAX = { w: 6000, h: 4000 };
// Play shows at most about this much of a level at once (more on a wide
// screen); a bigger level scrolls with the ball. Keeps pieces readable.
export const VIEW = { w: 900, h: 460 };
export const PX = 50;
// Physics steps per 60 Hz tick (see sim.js). Changing it changes how every
// level plays, so re-run npm run check (and re-prove levels with proofs).
export const SUBSTEPS = 2;

// Fixed simulation step. The sim is a pure function of (level, input per
// tick): no wall-clock reads inside a tick. That is what makes replays and
// the solver possible.
export const HZ = 60;
export const GRAVITY = 12; // m/s², +y is down

export const BALL_R = 11; // design px
export const GOAL_R = 24; // the ball wins when its centre is this close
export const BAR_T = 9; // thickness of spinners, ramps and springs

// Everything you drive with A/D shares one speed scale. Speeds are named
// steps, never free numbers: a level's "Fast" means the same thing everywhere.
export const SPEEDS = [
  { key: 'slow', label: 'Slow', mult: 0.5, tag: '½×' },
  { key: 'normal', label: 'Normal', mult: 1, tag: '' },
  { key: 'fast', label: 'Fast', mult: 1.5, tag: '1½×' },
  { key: 'double', label: '2×', mult: 2, tag: '2×' },
  { key: 'triple', label: '3×', mult: 3, tag: '3×' },
  { key: 'quad', label: '4×', mult: 4, tag: '4×' },
];
// Physics steps per tick for a level: SUBSTEPS, plus more when something in
// it moves faster than 2×, so a 4× spinner's tip moves no further per step
// than a 2× one's does now. Levels with nothing faster than 2× are unchanged.
export function substepsFor(lvl) {
  let top = 1;
  for (const list of ['spinners', 'flippers', 'blocks', 'conveyors'])
    for (const o of lvl[list] ?? []) top = Math.max(top, speedOf(o.speed).mult * (o.hold ? 1.5 : 1)); // spring-back is 1.5× (pieces/flipper.js)
  return Math.max(SUBSTEPS, Math.ceil(top));
}
export const speedOf = (key) => SPEEDS.find((s) => s.key === key) ?? SPEEDS[1];

// Rates at Normal speed. D turns clockwise / moves forward; A undoes it.
export const SPIN_RATE = 0.022; // spinners, radians per tick
export const FLIP_RATE = 0.07; // flippers, radians per tick
export const SLIDE_RATE = 2.5; // blocks and moving goals, design px per tick
export const BELT_RATE = 3; // conveyor surface, design px per tick

// Wind strengths, as acceleration in m/s² (gravity is 12)
export const WINDS = [
  { key: 'light', label: 'Light', acc: 7 },
  { key: 'normal', label: 'Normal', acc: 14 },
  { key: 'strong', label: 'Strong', acc: 22 },
];

// The ball is lost once its centre leaves this box (a little slack around the
// boundary so a ball skimming the edge isn't killed early). No top: a ball
// launched high comes back down.
export const lostBox = (size) => ({ left: -12, right: size.w + 12, bottom: size.h + 12 });

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round1 = (v) => Math.round(v * 10) / 10;
export const TAU = Math.PI * 2;
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
