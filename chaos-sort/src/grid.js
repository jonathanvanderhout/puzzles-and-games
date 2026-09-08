// The build grid. Every component is a tile: it sits centred in exactly one
// square cell of CONFIG.grid.cell metres, one tile per cell, and it can face
// one of eight directions (45° steps). Cells are indexed by integer
// (col, row): col 0 starts at x = 0, row -1 is the cell resting on the
// floor, rows grow more negative going up. Nothing in here touches Rapier;
// it is cell arithmetic plus "which tile is in this cell" over G.components.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';

const GR = CONFIG.grid;
export const CELL = GR.cell;

// ---- directions ---------------------------------------------------------
export const DIRS = 8;
export const DIR_STEP = (Math.PI * 2) / DIRS;      // 45°
// +y is down on screen, so dir 1 (45°) points down-right.
export const DIRECTION_LABELS = ['Right', 'Down-right', 'Down', 'Down-left', 'Left', 'Up-left', 'Up', 'Up-right'];

export function dirOf(angle) {
  return ((Math.round(angle / DIR_STEP) % DIRS) + DIRS) % DIRS;
}
export function angleOf(dir) {
  return (((dir % DIRS) + DIRS) % DIRS) * DIR_STEP;
}
export function quantizeAngle(angle) { return angleOf(dirOf(angle)); }
export function isDiagonal(angle) { return dirOf(angle) % 2 === 1; }

// A type can ask for QUARTER turns instead (`turns: 4`). A shape that fills
// its cell squarely — a block, a ramp, a slab against one edge — spills out
// of the cell the moment it is stood on a diagonal, so those types turn
// through four directions and the rest through eight.
export const turnsOf = (def) => def?.turns ?? DIRS;
export function dirFor(def, angle) {
  const n = turnsOf(def), step = (Math.PI * 2) / n;
  return ((Math.round(angle / step) % n) + n) % n;
}
export function angleFor(def, dir) {
  const n = turnsOf(def);
  return ((((dir % n) + n) % n) * (Math.PI * 2)) / n;
}
export function quantizeFor(def, angle) { return angleFor(def, dirFor(def, angle)); }
// the labels for a type's own directions, in its own order
export function labelsFor(def) {
  const every = DIRS / turnsOf(def);
  return DIRECTION_LABELS.filter((_, i) => i % every === 0);
}

// ---- cells --------------------------------------------------------------
const floorY = () => CONFIG.world.floorY;

export function cellOf(wx, wy) {
  return { col: Math.floor(wx / CELL), row: Math.floor((wy - floorY()) / CELL) };
}
export function centerOf(col, row) {
  return { x: (col + 0.5) * CELL, y: floorY() + (row + 0.5) * CELL };
}
export function inGrid(col, row) {
  return col >= -GR.halfCols && col < GR.halfCols && row >= -GR.rows && row < 0;
}
// Where the player may put a tile. In a level that is the bench zone only;
// in the workshop it is the whole grid. Level tiles are placed by the
// loader, which does not ask.
export function placeable(col, row) {
  if (!inGrid(col, row)) return false;
  const z = G.level?.zone;
  return !z || (col >= z.col0 && col <= z.col1 && row >= z.row0 && row <= z.row1);
}
export function clampCell(col, row) {
  const z = G.level?.zone;
  if (z) return { col: Math.max(z.col0, Math.min(z.col1, col)), row: Math.max(z.row0, Math.min(z.row1, row)) };
  return {
    col: Math.max(-GR.halfCols, Math.min(GR.halfCols - 1, col)),
    row: Math.max(-GR.rows, Math.min(-1, row)),
  };
}
// world-space rectangle of the whole grid
export function gridBounds() {
  return { x0: -GR.halfCols * CELL, x1: GR.halfCols * CELL, y0: floorY() - GR.rows * CELL, y1: floorY() };
}
// centre of the nearest cell to a world point, always inside the grid
export function snapToGrid(wx, wy) {
  const c = cellOf(wx, wy), k = clampCell(c.col, c.row);
  return centerOf(k.col, k.row);
}
export function cellOfComponent(comp) { return cellOf(comp.inst.x, comp.inst.y); }

// ---- occupancy ----------------------------------------------------------
export function occupant(col, row, ignore = []) {
  for (const c of G.components) {
    if (ignore.includes(c)) continue;
    const k = cellOfComponent(c);
    if (k.col === col && k.row === row) return c;
  }
  return null;
}
export function isFree(col, row, ignore = []) {
  return placeable(col, row) && !occupant(col, row, ignore);
}

// The free cell nearest (col, row), searching outward ring by ring. null
// only when the whole grid is full.
export function nearestFreeCell(col, row, ignore = []) {
  const k = clampCell(col, row);
  const maxR = Math.max(GR.halfCols * 2, GR.rows);
  for (let r = 0; r <= maxR; r++) {
    let best = null, bestD = Infinity;
    for (const [dc, dr] of r === 0 ? [[0, 0]] : ringOffsets(r)) {
      const c = k.col + dc, rw = k.row + dr;
      if (!isFree(c, rw, ignore)) continue;
      const d = Math.hypot(c - col, rw - row);
      if (d < bestD) { best = { col: c, row: rw }; bestD = d; }
    }
    if (best) return best;
  }
  return null;
}

// Where copies of a group of tiles should land: one common offset that
// keeps their layout and leaves every copy in a free cell, nearest first
// and to the right for preference. Falls back to scattering each copy to
// the nearest free cell. null when there is no room for them all.
export function planCopyCells(cells) {
  const maxR = Math.max(GR.halfCols * 2, GR.rows);
  for (let r = 1; r <= maxR; r++) {
    for (const [dc, dr] of ringOffsets(r)) {
      if (cells.every(({ col, row }) => isFree(col + dc, row + dr))) {
        return cells.map(({ col, row }) => ({ col: col + dc, row: row + dr }));
      }
    }
  }
  const taken = [], out = [];
  for (const { col, row } of cells) {
    let best = null, bestD = Infinity;
    for (let c = -GR.halfCols; c < GR.halfCols; c++) {
      for (let rw = -GR.rows; rw < 0; rw++) {
        if (!isFree(c, rw) || taken.some((t) => t.col === c && t.row === rw)) continue;
        const d = Math.hypot(c - col, rw - row);
        if (d < bestD) { best = { col: c, row: rw }; bestD = d; }
      }
    }
    if (!best) return null;
    taken.push(best); out.push(best);
  }
  return out;
}

// Offsets at Chebyshev distance r, right side first, then down, up, left.
function ringOffsets(r) {
  const out = [];
  const push = (dc, dr) => { if (Math.max(Math.abs(dc), Math.abs(dr)) === r) out.push([dc, dr]); };
  push(r, 0); push(0, r); push(0, -r); push(-r, 0);
  for (let i = 1; i <= r; i++) {
    push(r, i); push(r, -i); push(i, r); push(-i, r); push(i, -r); push(-i, -r); push(-r, i); push(-r, -i);
  }
  return out;
}
