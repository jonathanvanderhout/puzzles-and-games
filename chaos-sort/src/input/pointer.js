// All mouse + editing-keyboard input. Left-drag grabs a dropped shape, a
// tile, or a handle of the selected tile (the portal exit); right-drag
// pans and a right-CLICK (no movement) on a tile opens its menu; wheel
// zooms (or turns the tile under the cursor); Q/E turn the hovered/dragged
// tile; Delete removes it; D duplicates; H snaps the camera home; Space
// toggles Play. Driving keys live in input/keys.js.
//
// While playing, ship-part tiles belong to the vehicle: they cannot be
// grabbed, and the editing letters are ignored so a wheel bound to D does
// not also duplicate things.
//
// Tiles live on the grid (src/grid.js): a dragged tile jumps from cell to
// cell under the cursor, and a move into a cell that is off the grid or
// already holds a tile is simply refused (the tile stays where it was and
// the refused cell is shown). Turning steps through eight directions.
//
// Selection: a left-drag that starts on empty space draws a marquee and
// selects every tile whose centre it covers; shift-click adds or removes
// one. Anything done to a member of a multi-selection (drag, turn, return,
// duplicate) happens to the whole group. A group keeps its layout while it
// moves; turning a group turns each tile in place.
//
// Shift while dragging copies: every time the dragged tile(s) leave a cell
// with shift held, a paid copy is left behind in it. So shift-drag a tile
// one cell and you have duplicated it in place; keep going and you paint a
// row. A shift press on a tile is only a click (toggle selection) until the
// cursor leaves the cell, then it becomes a copy-drag.
//
// Nothing here pauses or steps the simulation. A drag only updates a
// target pose; the sim tick moves the bodies while everything else keeps
// running underneath.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { cv, cam, S, screenToWorld, zoomAt, goHome } from '../core.js';
import { releaseFollow } from '../camera.js';
import { placeComponent, removeComponent, duplicateComponents, planDuplicate } from '../sim/components.js';
import { select, toggleSelected, addToSelection, clearSelection, inGroup, groupOf, componentsInRect } from '../selection.js';
import { beginObjectDrag, endObjectDrag } from '../sim/objects.js';
import { requestPlay } from '../level.js';
import { isCapturing } from './keys.js';
import { openContextMenu, closeContextMenu } from '../ui/menu.js';
import { doSave, say } from '../ui/hud.js';
import { canAddParts, noteEdit } from '../level.js';
import { handleRadiusPx } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';
import { quantizeFor, turnsOf, cellOf, cellOfComponent, centerOf, isFree, nearestFreeCell, occupant, snapToGrid } from '../grid.js';

// Handle of the selected component under the cursor, if any.
function handleAt(wx, wy) {
  const comp = G.selected;
  if (!comp || comp.removed || !comp.def.handles) return null;
  const r = handleRadiusPx() / S();
  let best = null, bestD = r;                     // nearest handle wins when two overlap
  for (let i = 0; i < comp.def.handles.length; i++) {
    const p = comp.def.handles[i].get(comp.inst);
    const d = Math.hypot(p.x - wx, p.y - wy);
    if (d <= bestD) { best = { kind: 'handle', ref: comp, handle: i }; bestD = d; }
  }
  return best;
}

// The tile in the cell under the cursor wins; otherwise anything whose
// shape reaches out of its cell (a spinner's bar, a gate's arm).
// A level's own tiles are locked: scenery, not for grabbing.
function topComponentAt(wx, wy) {
  const k = cellOf(wx, wy);
  const inCell = occupant(k.col, k.row);
  if (inCell && !inCell.inPlay && !inCell.locked) return inCell;
  for (let i = G.components.length - 1; i >= 0; i--) {
    const c = G.components[i];
    if (c.inPlay || c.locked) continue;        // the vehicle is not for grabbing mid-run
    if (c.def.hitTest(c.inst, wx, wy)) return c;
  }
  return null;
}

// distance from point p to segment a-b
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// Pick the object under the cursor. A fast-falling object moves a good
// fraction of its diameter every frame, so a click aimed at where it
// appears usually lands where it just was: test against the path it swept
// during the last step, not only its current position.
function objectAt(wx, wy) {
  let best = null, bestD = Infinity;
  const inp = CONFIG.input;
  for (const obj of G.objects) {
    if (obj.dead) continue;
    const t = obj.body.translation();
    const r = shapeOf(obj.type.shape).boundingRadius(obj.type.geom);
    const dNow = Math.hypot(t.x - wx, t.y - wy);
    const dPath = segDist(wx, wy, obj.prev.x, obj.prev.y, t.x, t.y);
    const hit = dNow <= r + inp.grabPadding || dPath <= r + inp.grabSweepPadding;
    const d = Math.min(dNow, dPath);
    if (hit && d < bestD) { best = obj; bestD = d; }
  }
  return best;
}

export function thingAt(wx, wy) {
  const handle = handleAt(wx, wy);
  if (handle) return handle;
  const obj = objectAt(wx, wy);            // a falling object over a tile is the thing you meant to catch
  if (obj) return { kind: 'object', ref: obj };
  const comp = topComponentAt(wx, wy);
  if (comp) return { kind: 'component', ref: comp };
  return null;
}

function updatePointer(e) {
  G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
  [G.pointer.wx, G.pointer.wy] = screenToWorld(e.clientX, e.clientY);
}

// A tile is grabbed by the cell it was clicked in (`anchor`): each group
// member keeps its cell offset from that cell for the whole drag, so the
// layout travels intact. Anchor null pins the tile to the cursor's cell
// itself (a fresh tile from the palette).
function startDrag(hit, anchor = cellOf(G.pointer.wx, G.pointer.wy)) {
  G.pointer.drag = hit;
  if (hit.kind === 'handle') return;          // the component stays put; only its handle moves
  if (hit.kind === 'component') {
    hit.group = groupOf(hit.ref).map((c) => {
      const k = cellOfComponent(c);
      return { c, dc: anchor ? k.col - anchor.col : 0, dr: anchor ? k.row - anchor.row : 0 };
    });
    hit.blocked = null;                       // cells the group could not move into, for the renderer
  }
  hit.ref.dragging = true;
  if (hit.kind === 'object') beginObjectDrag(hit.ref);
}

// Move a dragged group so the grabbed cell sits under the cursor, if every
// member's cell is free and on the grid; otherwise refuse the whole move.
// With shift held, the cells just vacated get copies.
function moveDragGroup(d, copy) {
  const cur = cellOf(G.pointer.wx, G.pointer.wy);
  const members = d.group.map((g) => g.c);
  const targets = d.group.map((g) => ({ col: cur.col + g.dc, row: cur.row + g.dr }));
  if (!targets.every((t) => isFree(t.col, t.row, members))) { d.blocked = targets; return; }
  d.blocked = null;
  const from = members.map(cellOfComponent);
  if (from.every((k, i) => k.col === targets[i].col && k.row === targets[i].row)) return;
  d.group.forEach((g, i) => { const p = centerOf(targets[i].col, targets[i].row); g.c.inst.x = p.x; g.c.inst.y = p.y; });
  noteEdit();
  if (copy && canAddParts(members)) duplicateComponents(members, from);
}

// Where the right button went down, so mouseup can tell a click from a pan.
let rightDown = null;

// Palette entry point: a new tile appears in the free cell nearest the
// cursor and is immediately being dragged, so click-and-drop is one
// gesture. null (and nothing placed) when the grid is full.
export function beginPaletteDrag(kind) {
  if (!canAddParts([{ kind }])) { say('None of those left on the bench'); return null; }
  const k = cellOf(G.pointer.wx, G.pointer.wy);
  const cell = nearestFreeCell(k.col, k.row);
  if (!cell) { say('No room on the bench'); return null; }
  const p = centerOf(cell.col, cell.row);
  const comp = placeComponent(kind, p.x, p.y);
  select([comp]);
  startDrag({ kind: 'component', ref: comp }, null);
  return comp;
}

function onDown(e) {
  updatePointer(e);
  closeContextMenu();
  G.pointer.down = true;
  if (e.button === CONFIG.camera.panButton) {
    G.pointer.panning = true;
    const hit = thingAt(G.pointer.wx, G.pointer.wy);
    rightDown = { sx: e.clientX, sy: e.clientY, comp: hit?.kind === 'component' ? hit.ref : hit?.kind === 'handle' ? hit.ref : null };
    return;
  }
  if (e.button !== 0 || G.pointer.drag || G.pointer.box) return;
  const hit = thingAt(G.pointer.wx, G.pointer.wy);
  if (!hit) {
    // empty space: a marquee begins here; it becomes a real box select once
    // the mouse has moved past the slop, otherwise it is a click that clears
    G.pointer.box = { x0: G.pointer.wx, y0: G.pointer.wy, x1: G.pointer.wx, y1: G.pointer.wy, sx: e.clientX, sy: e.clientY, add: e.shiftKey };
    return;
  }
  if (hit.kind === 'component') {
    // shift: a click toggles the selection, but if the cursor leaves the
    // cell first it is a copy-drag instead; decide in onMove / onUp
    if (e.shiftKey) { G.pointer.pendingShift = { ref: hit.ref, cell: cellOf(G.pointer.wx, G.pointer.wy) }; return; }
    if (!inGroup(hit.ref)) select([hit.ref]);               // clicking a group member keeps the group
  } else if (hit.kind !== 'handle') clearSelection();
  startDrag(hit);
}

function onMove(e) {
  const psx = G.pointer.sx, psy = G.pointer.sy;
  if (G.pointer.panning) {
    cam.x -= (e.clientX - psx) / S();
    cam.y -= (e.clientY - psy) / S();
    // past the click slop this is a real pan, not a right-click: the view
    // stops chasing the vehicle for the rest of the run
    if (rightDown && Math.hypot(e.clientX - rightDown.sx, e.clientY - rightDown.sy) > CONFIG.input.contextClickSlop) releaseFollow();
  }
  updatePointer(e);
  const b = G.pointer.box;
  if (b) { b.x1 = G.pointer.wx; b.y1 = G.pointer.wy; G.pointer.hover = null; return; }
  const ps = G.pointer.pendingShift;
  if (ps) {
    const k = cellOf(G.pointer.wx, G.pointer.wy);
    if (k.col === ps.cell.col && k.row === ps.cell.row) return;
    G.pointer.pendingShift = null;
    if (ps.ref.removed) return;
    if (!inGroup(ps.ref)) select([ps.ref]);
    startDrag({ kind: 'component', ref: ps.ref }, ps.cell);
  }
  const d = G.pointer.drag;
  if (d?.kind === 'component') moveDragGroup(d, e.shiftKey);
  else if (d?.kind === 'handle') { const p = snapToGrid(G.pointer.wx, G.pointer.wy); d.ref.def.handles[d.handle].set(d.ref.inst, p.x, p.y); }
  G.pointer.hover = d ? null : thingAt(G.pointer.wx, G.pointer.wy);
}

function onUp(e) {
  if (e.button === CONFIG.camera.panButton) {
    G.pointer.panning = false;
    // A right button that came back up (almost) where it went down is a
    // click, not a pan: open the menu for the component under it.
    if (rightDown && rightDown.comp && !rightDown.comp.removed &&
        Math.hypot(e.clientX - rightDown.sx, e.clientY - rightDown.sy) <= CONFIG.input.contextClickSlop) {
      if (!inGroup(rightDown.comp)) select([rightDown.comp]);
      openContextMenu(rightDown.comp, e.clientX, e.clientY);
    }
    rightDown = null;
  }
  if (e.button === 0 && G.pointer.pendingShift) {
    const ps = G.pointer.pendingShift;
    G.pointer.pendingShift = null;
    if (!ps.ref.removed) toggleSelected(ps.ref);            // never left the cell: a shift-click
  }
  if (e.button === 0 && G.pointer.box) {
    const b = G.pointer.box;
    G.pointer.box = null;
    const moved = Math.hypot(e.clientX - b.sx, e.clientY - b.sy) > CONFIG.input.boxSelectSlop;
    const picked = moved ? componentsInRect(b.x0, b.y0, b.x1, b.y1) : [];
    if (b.add) addToSelection(picked); else select(picked);
  }
  if (e.button === 0 && G.pointer.drag) {
    const d = G.pointer.drag;
    if (d.kind !== 'handle') d.ref.dragging = false;
    if (d.kind === 'object') endObjectDrag(d.ref);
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
  return includeSelected ? (G.selected ?? G.selection[0] ?? null) : null;   // any group member stands for the group
}

// Turn a tile by `steps` directions (45° each); a member of a group turns
// every tile in the group in place (their cells do not move, so the group
// stays on the grid).
function rotateBy(comp, steps) {
  for (const m of groupOf(comp)) {
    if (m.def.rotatable) m.inst.angle = quantizeFor(m.def, m.inst.angle + (steps * Math.PI * 2) / turnsOf(m.def));
  }
}

// Copies of the selection (or the one component): nothing happens unless
// the grid has room for them all. The copies become the selection, beside
// the originals, ready to be dragged into place.
export function duplicateSelection(comps = G.selection) {
  if (comps.length === 0) return null;
  if (!canAddParts(comps)) { say('Not enough parts left on the bench'); return null; }
  const cells = planDuplicate(comps);
  if (!cells) { say('No room on the bench'); return null; }
  const copies = duplicateComponents(comps, cells);
  select(copies);
  return copies;
}

export function removeGroup(comps) {
  for (const c of [...comps]) removeComponent(c);
}

// Wheel deltas arrive in whatever size the device likes (one big notch from
// a mouse, a stream of small ones from a trackpad); turns happen once per
// wheelRotateNotch px of travel, so a tile turns 45° per notch either way.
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
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement) return;
  if (isCapturing()) return;                  // the inspector is listening for a binding
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); doSave(); return; }
  if (G.mode === 'menu') return;              // the work-order board has the keyboard
  if (e.code === CONFIG.ship.playKey) { e.preventDefault(); requestPlay(); return; }
  if (e.key === 'Escape') { closeContextMenu(); return; }
  if (e.key === 'h' || e.key === 'H') { goHome(); return; }
  if (G.playing) return;                      // letters are the ship's while driving
  if (e.key === 'd' || e.key === 'D') { duplicateSelection(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && G.selection.length > 1) { removeGroup(G.selection); return; }
  const comp = rotateTarget(true);
  if (!comp) return;
  if (e.key === 'q' || e.key === 'Q') rotateBy(comp, -1);
  else if (e.key === 'e' || e.key === 'E') rotateBy(comp, 1);
  else if (e.key === 'Delete' || e.key === 'Backspace') removeGroup(groupOf(comp));
}

export function initPointer() {
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  cv.addEventListener('wheel', (e) => { closeContextMenu(); onWheel(e); }, { passive: false });
  window.addEventListener('keydown', onKey);
  window.addEventListener('blur', () => { G.pointer.panning = false; G.pointer.box = null; G.pointer.pendingShift = null; });
}
