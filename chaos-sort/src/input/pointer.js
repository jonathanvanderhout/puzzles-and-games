// All mouse + keyboard input. Left-click a piece to select it and drag it
// to another peg; left-click an empty peg to pick it (the inspector offers
// what can be built there); drag a handle of the selected piece (the
// portal exit) to move that. Right-drag pans and a right-CLICK (no
// movement) on a piece opens its menu; the wheel zooms, or turns the piece
// under the cursor. Q / E turn; U upgrades; Delete sells; H snaps the
// camera home; space calls the next wave.
//
// A dragged piece jumps from peg to peg under the cursor, and a move onto a
// peg that already holds a piece is simply refused (the piece stays where
// it was and the refused peg is shown).
//
// Nothing here pauses or steps the simulation. A drag only updates a
// target pose; the sim tick moves the bodies while everything else keeps
// running underneath.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { cv, cam, S, screenToWorld, zoomAt, goHome } from '../core.js';
import { buyComponent, sellComponent } from '../sim/components.js';
import { upgrade, upgradeOf, canAfford, priceOf } from '../sim/economy.js';
import { callWave } from '../sim/waves.js';
import { select, selectPeg, clearSelection } from '../selection.js';
import { openContextMenu, closeContextMenu } from '../ui/menu.js';
import { say } from '../ui/hud.js';
import { handleRadiusPx } from '../render/draw.js';
import { quantizeFor, turnsOf, cellOf, cellOfComponent, centerOf, isFree, nearestFreeCell, occupant, inGrid, snapToGrid } from '../grid.js';
import { COMPONENT_TYPES } from '../registry/components.js';

// Handle of the selected piece under the cursor, if any.
function handleAt(wx, wy) {
  const comp = G.selected;
  if (!comp || comp.removed || !comp.def.handles) return null;
  const r = handleRadiusPx() / S();
  let best = null, bestD = r;
  for (let i = 0; i < comp.def.handles.length; i++) {
    const p = comp.def.handles[i].get(comp.inst);
    const d = Math.hypot(p.x - wx, p.y - wy);
    if (d <= bestD) { best = { kind: 'handle', ref: comp, handle: i }; bestD = d; }
  }
  return best;
}

// The piece on the peg under the cursor wins; otherwise anything whose
// shape reaches out of its cell (a spinner's bar, a kicker's paddle).
function topComponentAt(wx, wy) {
  const k = cellOf(wx, wy);
  const inCell = occupant(k.col, k.row);
  if (inCell) return inCell;
  for (let i = G.components.length - 1; i >= 0; i--) {
    const c = G.components[i];
    if (c.def.hitTest(c.inst, wx, wy)) return c;
  }
  return null;
}

// An empty peg near the cursor.
function pegAt(wx, wy) {
  const k = cellOf(wx, wy);
  if (!inGrid(k.col, k.row)) return null;
  const p = centerOf(k.col, k.row);
  if (Math.hypot(p.x - wx, p.y - wy) > CONFIG.input.pegPick) return null;
  return { kind: 'peg', col: k.col, row: k.row };
}

export function thingAt(wx, wy) {
  const handle = handleAt(wx, wy);
  if (handle) return handle;
  const comp = topComponentAt(wx, wy);
  if (comp) return { kind: 'component', ref: comp };
  return pegAt(wx, wy);
}

function updatePointer(e) {
  G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
  [G.pointer.wx, G.pointer.wy] = screenToWorld(e.clientX, e.clientY);
}

function startDrag(hit) {
  G.pointer.drag = hit;
  if (hit.kind === 'handle') return;
  hit.blocked = null;
  hit.ref.dragging = true;
}

// Move a dragged piece to the peg under the cursor if that peg is free;
// otherwise refuse (and show which peg was refused).
function moveDrag(d) {
  const k = cellOf(G.pointer.wx, G.pointer.wy);
  const comp = d.ref, cur = cellOfComponent(comp);
  if (k.col === cur.col && k.row === cur.row) { d.blocked = null; return; }
  if (!inGrid(k.col, k.row)) { d.blocked = null; return; }       // off the board: stay put, quietly
  if (!isFree(k.col, k.row, [comp])) { d.blocked = k; return; }
  d.blocked = null;
  const p = centerOf(k.col, k.row);
  comp.inst.x = p.x; comp.inst.y = p.y;
}

// Where the right button went down, so mouseup can tell a click from a pan.
let rightDown = null;

// Palette entry point: buy a piece onto the free peg nearest the cursor
// and start dragging it, so click-and-drop is one gesture. null (and
// nothing bought) when it cannot be afforded or the board is full.
export function beginPaletteDrag(kind) {
  if (!canAfford(priceOf(kind))) { say(`Not enough coins for a ${COMPONENT_TYPES[kind].label.toLowerCase()}`); return null; }
  const cell = nearestFreeCell(G.pointer.wx, G.pointer.wy);
  if (!cell) { say('No free peg'); return null; }
  const p = centerOf(cell.col, cell.row);
  const comp = buyComponent(kind, p.x, p.y);
  select(comp);
  startDrag({ kind: 'component', ref: comp });
  return comp;
}

// Build a piece on a chosen peg (the inspector's peg panel).
export function buildAt(kind, col, row) {
  if (!isFree(col, row)) { say('That peg is taken'); return null; }
  if (!canAfford(priceOf(kind))) { say('Not enough coins'); return null; }
  const p = centerOf(col, row);
  const comp = buyComponent(kind, p.x, p.y);
  select(comp);
  return comp;
}

export function upgradeComponent(comp) {
  const t = upgradeOf(comp);
  if (!t) { say('Already at the top'); return false; }
  if (!canAfford(t.cost)) { say(`${t.label} costs ${t.cost}`); return false; }
  upgrade(comp);
  say(`${comp.def.label} → ${t.label}`);
  return true;
}

export function sellSelected(comp = G.selected) {
  if (!comp || comp.removed) return;
  const back = sellComponent(comp);
  say(`Sold for ${back}`);
}

function onDown(e) {
  updatePointer(e);
  closeContextMenu();
  G.pointer.down = true;
  if (e.button === CONFIG.camera.panButton) {
    G.pointer.panning = true;
    const hit = thingAt(G.pointer.wx, G.pointer.wy);
    rightDown = { sx: e.clientX, sy: e.clientY, comp: hit?.kind === 'component' || hit?.kind === 'handle' ? hit.ref : null };
    return;
  }
  if (e.button !== 0 || G.pointer.drag) return;
  const hit = thingAt(G.pointer.wx, G.pointer.wy);
  if (!hit) { clearSelection(); return; }
  if (hit.kind === 'peg') { selectPeg(hit.col, hit.row); return; }
  if (hit.kind === 'component') select(hit.ref);
  startDrag(hit);
}

function onMove(e) {
  const psx = G.pointer.sx, psy = G.pointer.sy;
  if (G.pointer.panning) {
    cam.x -= (e.clientX - psx) / S();
    cam.y -= (e.clientY - psy) / S();
  }
  updatePointer(e);
  const d = G.pointer.drag;
  if (d?.kind === 'component') moveDrag(d);
  else if (d?.kind === 'handle') { const p = snapToGrid(G.pointer.wx, G.pointer.wy); d.ref.def.handles[d.handle].set(d.ref.inst, p.x, p.y); }
  G.pointer.hover = d ? null : thingAt(G.pointer.wx, G.pointer.wy);
}

function onUp(e) {
  if (e.button === CONFIG.camera.panButton) {
    G.pointer.panning = false;
    if (rightDown && rightDown.comp && !rightDown.comp.removed &&
        Math.hypot(e.clientX - rightDown.sx, e.clientY - rightDown.sy) <= CONFIG.input.contextClickSlop) {
      select(rightDown.comp);
      openContextMenu(rightDown.comp, e.clientX, e.clientY);
    }
    rightDown = null;
  }
  if (e.button === 0 && G.pointer.drag) {
    const d = G.pointer.drag;
    if (d.kind !== 'handle') d.ref.dragging = false;
    G.pointer.drag = null;
  }
  G.pointer.down = false;
}

// wheel acts on what's under the cursor; keys act on that or the selection
function rotateTarget(includeSelected = false) {
  const d = G.pointer.drag;
  if (d?.kind === 'component') return d.ref;
  const h = G.pointer.hover;
  if (h?.kind === 'component') return h.ref;
  return includeSelected ? G.selected : null;
}

function rotateBy(comp, steps) {
  if (comp.def.rotatable) comp.inst.angle = quantizeFor(comp.def, comp.inst.angle + (steps * Math.PI * 2) / turnsOf(comp.def));
}

let wheelAcc = 0, wheelComp = null;

function onWheel(e) {
  e.preventDefault();
  const comp = rotateTarget();
  if (comp && comp.def.rotatable) {
    if (comp !== wheelComp) { wheelComp = comp; wheelAcc = 0; }
    wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const notch = CONFIG.input.wheelRotateNotch;
    const steps = Math.trunc(wheelAcc / notch);
    if (steps !== 0) { rotateBy(comp, steps); wheelAcc -= steps * notch; }
  } else {
    wheelComp = null;
    const f = CONFIG.camera.zoom.wheelFactor;
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? f : 1 / f);
  }
}

function onKey(e) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') { e.preventDefault(); if (!callWave()) say(G.gameOver ? 'The vault has fallen' : 'A wave is already on'); return; }
  if (e.key === 'Escape') { closeContextMenu(); clearSelection(); return; }
  if (e.key === 'h' || e.key === 'H') { goHome(); return; }
  const comp = rotateTarget(true);
  if (!comp) return;
  if (e.key === 'q' || e.key === 'Q') rotateBy(comp, -1);
  else if (e.key === 'e' || e.key === 'E') rotateBy(comp, 1);
  else if (e.key === 'u' || e.key === 'U') upgradeComponent(comp);
  else if (e.key === 'Delete' || e.key === 'Backspace') sellSelected(comp);
}

export function initPointer() {
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  cv.addEventListener('wheel', (e) => { closeContextMenu(); onWheel(e); }, { passive: false });
  window.addEventListener('keydown', onKey);
  window.addEventListener('blur', () => { G.pointer.panning = false; });
}
