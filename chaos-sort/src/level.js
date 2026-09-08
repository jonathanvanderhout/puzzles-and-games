// Jobs. The shop hands out work orders (src/levels/levels.js); this loads
// one onto the grid, keeps the player on the bench, watches a run for its
// verdict and remembers what has been done.
//
// A loaded level is G.level: its definition, the bench zone (grid.js only
// lets the player place inside it), the map's bounds (the home view), and
// the budget of parts the job issues. The level's own tiles are placed
// `locked`: they are simulated and drawn like anything else, and the player
// cannot touch them.
//
// A run (Play in a level) is G.run. It ends in one of two ways: a part of the
// vehicle enters a goal tile (win: the time is the score, checked against
// par), or the vehicle falls out of the world (fail). Either way the sim keeps
// going — it never pauses — and the results slip (ui/results.js) comes up over
// it. Retry, Next and the board all stop the run.
//
// The workshop is the third mode: no level, no zone, no budget, the world
// floor on, and the design slot of design.js for saving. Everything in here
// treats "no level" as "anything goes".
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';
import { LEVELS, levelById } from './levels/levels.js';
import { parseMap } from './levels/parse.js';
import { placeComponent, removeComponent } from './sim/components.js';
import { clearObjects } from './sim/objects.js';
import { startPlay, stopPlay, isPart, followTarget } from './sim/ship.js';
import { setFloor } from './sim/world.js';
import { centerOf, CELL } from './grid.js';
import { cam, goHome, viewFitting } from './core.js';
import { clearSelection } from './selection.js';
import { serializeShip, restoreShip, saveLevelShip, loadLevelShip, playerParts } from './blueprint.js';
import { loadDesign, saveDesign } from './design.js';

const LV = CONFIG.levels;
const PROGRESS = 'shipshop.progress';

// ---- progress --------------------------------------------------------------
// { [levelId]: { done: true, best: seconds } }
export function readProgress() {
  try { return JSON.parse(localStorage.getItem(PROGRESS) || '{}') || {}; } catch { return {}; }
}
function writeProgress(p) {
  try { localStorage.setItem(PROGRESS, JSON.stringify(p)); } catch { /* not remembered, still won */ }
}
export function recordWin(id, time) {
  const p = readProgress();
  const was = p[id];
  const best = was?.best != null ? Math.min(was.best, time) : time;
  p[id] = { done: true, best };
  writeProgress(p);
  return { improved: was?.best == null || time < was.best, best };
}
// A job is open when the one before it is done (or the shop is in a
// generous mood: CONFIG.levels.unlockAll).
export function isUnlocked(index) {
  if (LV.unlockAll || index <= 0) return true;
  return !!readProgress()[LEVELS[index - 1].id]?.done;
}
export function resetProgress() { writeProgress({}); }

// ---- clearing the grid -----------------------------------------------------
function clearGrid() {
  stopPlay();
  clearSelection();
  for (const c of [...G.components]) removeComponent(c);
  clearObjects();
  G.objects = G.objects.filter((o) => !o.dead);
  G.goalReached = false;
  G.run = null;
}

// Keep whatever the player has on the bench before the grid goes.
function stash() {
  if (G.mode === 'level' && G.level) saveLevelShip(G.level.def.id);
  else if (G.mode === 'workshop') saveDesign();
}

// ---- the three modes -------------------------------------------------------
export function openMenu() {
  stash();
  clearGrid();
  G.level = null;
  G.mode = 'menu';
  setFloor(false);
}

export function openWorkshop() {
  stash();
  clearGrid();
  G.level = null;
  G.mode = 'workshop';
  setFloor(true);
  G.home = { x: CONFIG.camera.start.x, y: CONFIG.camera.start.y, zoom: CONFIG.camera.homeZoom };
  goHome();
  loadDesign();
}

export function loadLevel(id) {
  const def = typeof id === 'string' ? levelById(id) : id;
  if (!def) return false;
  stash();
  clearGrid();
  const map = parseMap(def.map, def.legend);
  if (!map.zone) throw new Error(`level "${def.id}" has no bench (no 'b' cells)`);
  G.level = { def, zone: map.zone, bounds: map.bounds, budget: def.parts ?? null, index: LEVELS.indexOf(def) };
  G.mode = 'level';
  setFloor(!!def.floor);
  for (const t of map.tiles) {
    const p = centerOf(t.col, t.row);
    const comp = placeComponent(t.kind, p.x, p.y, t.angle, true);
    Object.assign(comp.inst, t.settings, { x: comp.inst.x, y: comp.inst.y });
  }
  // the home view is the whole drawing, with the bench and the flag both on screen
  const b = map.bounds;
  const x0 = b.col0 * CELL, x1 = (b.col1 + 1) * CELL, y0 = b.row0 * CELL, y1 = (b.row1 + 1) * CELL;
  G.home = viewFitting(x0, y0 - CELL, x1, y1 + CELL, 0.06, LV.homeMaxZoom, LV.viewInsets);
  goHome();
  // the bench as it was left, or the shop's starter if this is the first look
  const kept = loadLevelShip(def.id);
  if (kept) restoreShip(kept, { canAdd: (kind) => canAddParts([{ kind }]) });
  dirtyAt = null;
  return true;
}

export function currentIndex() { return G.level ? G.level.index : -1; }
export function nextLevelDef() {
  const i = currentIndex();
  return i >= 0 && i + 1 < LEVELS.length ? LEVELS[i + 1] : null;
}

// ---- the budget ------------------------------------------------------------
// How many of a kind the job still has on the shelf (Infinity: no limit).
export function partsLeft(kind) {
  const budget = G.level?.budget;
  if (!budget) return Infinity;
  const cap = budget[kind];
  if (cap == null) return 0;
  const used = playerParts().filter((c) => c.kind === kind).length;
  return Math.max(0, cap - used);
}
// Would these tiles (or copies of them) fit the budget? Non-part tiles are
// nobody's business in the workshop and impossible in a level anyway.
export function canAddParts(list) {
  if (!G.level?.budget) return true;
  const want = {};
  for (const t of list) want[t.kind] = (want[t.kind] ?? 0) + 1;
  return Object.entries(want).every(([kind, n]) => partsLeft(kind) >= n);
}
// The kinds of part this job issues, in palette order (all of them in the workshop).
export function issuedKinds() {
  return G.level?.budget ? Object.keys(G.level.budget) : null;
}

// ---- running a job ---------------------------------------------------------
// Play / Stop from the button or the key. In a level, Play starts a run and
// Stop abandons it; the results slip has its own buttons.
export function requestPlay() {
  if (G.mode === 'menu') return;
  if (G.playing) { stopPlay(); G.run = null; G.goalReached = false; return; }
  if (!G.components.some((c) => isPart(c) && !c.locked)) { hudSay('Nothing on the bench to drive'); return; }
  stash();
  G.goalReached = false;
  startPlay();
  G.run = { result: null, time: 0, at: 0 };
}

export function retryRun() {
  stopPlay();
  G.run = null;
  G.goalReached = false;
}

// A short message beside the toolbar; set by ui/hud.js so this module has
// no DOM of its own (the headless tests import it).
let hudSay = () => {};
export function onSay(fn) { hudSay = fn; }

let dirtyAt = null;
export function noteEdit() { dirtyAt = G.time; }

// Every step. Verdicts, and the bench remembered a moment after it was last touched.
export function tickLevel(dt) {
  if (G.mode !== 'level') return;
  if (dirtyAt != null && !G.playing && G.time - dirtyAt > 1) { dirtyAt = null; saveLevelShip(G.level.def.id); }
  const run = G.run;
  if (!G.playing || !run || run.result) return;
  run.time = G.playTime;
  if (G.goalReached) {
    run.result = 'win';
    run.at = G.time;
    run.par = G.level.def.par;
    Object.assign(run, recordWin(G.level.def.id, run.time));
    return;
  }
  const t = followTarget();
  const top = G.level.bounds.row0 * CELL + CONFIG.world.floorY;
  if (t && (t.y > CONFIG.world.floorY + LV.fallLimit || t.y < top - LV.fallLimit)) {
    run.result = 'fail';
    run.at = G.time;
    run.why = t.y > 0 ? 'The machine fell off the map.' : 'The machine floated off the map.';
  } else if (run.time > LV.timeLimit) {
    run.result = 'fail';
    run.at = G.time;
    run.why = 'Out of time.';
  }
}

export { LEVELS, serializeShip };
