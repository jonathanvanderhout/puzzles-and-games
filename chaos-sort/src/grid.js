// The peg grid. Every piece sits on exactly one peg of the board, and every
// peg is a cell: (col, row) with row 0 the top row and rows growing
// downward, col 0 the leftmost peg of a row. Odd rows are staggered half a
// cell to the right and have one peg fewer, and rows are packed so that a
// peg's nearest neighbours lie on 45° diagonals: a square lattice on its
// corner. A piece with a facing points in one of eight
// directions. Nothing in here touches Rapier; it is cell arithmetic plus
// "which piece is on this peg" over G.components.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';

const B = CONFIG.board;
export const PITCH = B.pitch;                    // diagonal neighbour spacing
export const CELL = PITCH * Math.SQRT2;          // spacing along a row
export const ROW = PITCH / Math.SQRT2;           // spacing between rows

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

// A type can ask for fewer turns (`turns: 4`).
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
export function labelsFor(def) {
  const every = DIRS / turnsOf(def);
  return DIRECTION_LABELS.filter((_, i) => i % every === 0);
}

// ---- the board's rectangle ------------------------------------------------
// The peg field: x from x0 to x1 (half a cell past the outer pegs; the walls
// stand a further wallGap out), y from y0 (half a
// cell above the top row) to y1 (half a cell below the bottom row).
export function boardRect() {
  const w = B.cols * CELL;
  return { x0: -w / 2, x1: w / 2, y0: 0, y1: B.rows * ROW };
}
const odd = (row) => (row & 1) === 1;
export function colsIn(row) { return odd(row) ? B.cols - 1 : B.cols; }

// ---- cells --------------------------------------------------------------
export function centerOf(col, row) {
  const r = boardRect();
  return { x: r.x0 + (col + 0.5 + (odd(row) ? 0.5 : 0)) * CELL, y: r.y0 + (row + 0.5) * ROW };
}
// The peg nearest a world point (may be off the board: check inGrid).
export function cellOf(wx, wy) {
  const r = boardRect();
  const row = Math.floor((wy - r.y0) / ROW);
  const col = Math.floor((wx - r.x0) / CELL - (odd(row) ? 0.5 : 0));
  return { col, row };
}
export function inGrid(col, row) {
  return row >= 0 && row < B.rows && col >= 0 && col < colsIn(row);
}
export function clampCell(col, row) {
  const r = Math.max(0, Math.min(B.rows - 1, row));
  return { col: Math.max(0, Math.min(colsIn(r) - 1, col)), row: r };
}
// centre of the nearest peg to a world point, always on the board
export function snapToGrid(wx, wy) {
  const c = cellOf(wx, wy), k = clampCell(c.col, c.row);
  return centerOf(k.col, k.row);
}
export function cellOfComponent(comp) { return cellOf(comp.inst.x, comp.inst.y); }
export const cellKey = (col, row) => `${col},${row}`;

// every peg, top to bottom, left to right
export function allCells() {
  const out = [];
  for (let row = 0; row < B.rows; row++) for (let col = 0; col < colsIn(row); col++) out.push({ col, row });
  return out;
}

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
  return inGrid(col, row) && !occupant(col, row, ignore);
}

// The free peg nearest a world point. null only when the whole board is full.
export function nearestFreeCell(wx, wy, ignore = []) {
  let best = null, bestD = Infinity;
  for (const k of allCells()) {
    if (!isFree(k.col, k.row, ignore)) continue;
    const p = centerOf(k.col, k.row), d = Math.hypot(p.x - wx, p.y - wy);
    if (d < bestD) { best = k; bestD = d; }
  }
  return best;
}
