// All mouse + keyboard input. Left-drag grabs an object, a component, the
// satellite, or an end handle of the selected component; right-drag pans
// and a right-CLICK (no movement) on a component opens its menu; wheel
// zooms (or rotates the component under the cursor); Q/E rotate the
// hovered/dragged component; Delete returns it to inventory; H snaps the
// camera home.
//
// Nothing here pauses or steps the simulation. A drag only updates a
// target pose; the sim tick moves the bodies while everything else keeps
// running underneath.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { cv, cam, S, screenToWorld, zoomAt, goHome } from '../core.js';
import { placeComponent, removeComponent } from '../sim/components.js';
import { beginObjectDrag, endObjectDrag } from '../sim/objects.js';
import { satelliteHitTest, setSatelliteHome } from '../sim/satellite.js';
import { giveBack } from '../economy.js';
import { openContextMenu, closeContextMenu } from '../ui/menu.js';
import { handleRadiusPx } from '../render/draw.js';

// End handle of the selected component under the cursor, if any.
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
import { shapeOf } from '../registry/shapes.js';

function topComponentAt(wx, wy) {
  for (let i = G.components.length - 1; i >= 0; i--) {
    const c = G.components[i];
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
  const comp = topComponentAt(wx, wy);
  if (comp) return { kind: 'component', ref: comp };
  const obj = objectAt(wx, wy);
  if (obj) return { kind: 'object', ref: obj };
  if (satelliteHitTest(wx, wy)) return { kind: 'satellite', ref: G.satellite };
  return null;
}

function updatePointer(e) {
  G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
  [G.pointer.wx, G.pointer.wy] = screenToWorld(e.clientX, e.clientY);
}

function startDrag(hit) {
  G.pointer.drag = hit;
  if (hit.kind === 'handle') return;          // the component stays put; only its end moves
  // grab a component where it was clicked, not by its origin: keep that offset for the whole drag
  if (hit.kind === 'component') { hit.dx = hit.ref.inst.x - G.pointer.wx; hit.dy = hit.ref.inst.y - G.pointer.wy; }
  hit.ref.dragging = true;
  if (hit.kind === 'object') beginObjectDrag(hit.ref);
}

// Where the right button went down, so mouseup can tell a click from a pan.
let rightDown = null;

// Palette entry point: a new instance appears under the cursor and is
// immediately being dragged, so click-and-drop is one gesture.
export function beginPaletteDrag(kind) {
  const comp = placeComponent(kind, G.pointer.wx, G.pointer.wy);
  // move the new piece to the end so it draws/hits on top
  G.selected = comp;
  startDrag({ kind: 'component', ref: comp });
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
  if (e.button !== 0 || G.pointer.drag) return;
  const hit = thingAt(G.pointer.wx, G.pointer.wy);
  if (hit?.kind !== 'handle') G.selected = hit?.kind === 'component' ? hit.ref : null;
  if (hit) startDrag(hit);
}

function onMove(e) {
  const psx = G.pointer.sx, psy = G.pointer.sy;
  if (G.pointer.panning) {
    cam.x -= (e.clientX - psx) / S();
    cam.y -= (e.clientY - psy) / S();
  }
  updatePointer(e);
  const d = G.pointer.drag;
  if (d?.kind === 'component') { d.ref.inst.x = G.pointer.wx + d.dx; d.ref.inst.y = G.pointer.wy + d.dy; }
  else if (d?.kind === 'handle') d.ref.def.handles[d.handle].set(d.ref.inst, G.pointer.wx, G.pointer.wy);
  else if (d?.kind === 'satellite') setSatelliteHome(G.pointer.wx, G.pointer.wy);
  G.pointer.hover = d ? null : thingAt(G.pointer.wx, G.pointer.wy);
}

function onUp(e) {
  if (e.button === CONFIG.camera.panButton) {
    G.pointer.panning = false;
    // A right button that came back up (almost) where it went down is a
    // click, not a pan: open the menu for the component under it.
    if (rightDown && rightDown.comp && !rightDown.comp.removed &&
        Math.hypot(e.clientX - rightDown.sx, e.clientY - rightDown.sy) <= CONFIG.input.contextClickSlop) {
      G.selected = rightDown.comp;
      openContextMenu(rightDown.comp, e.clientX, e.clientY);
    }
    rightDown = null;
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
  return includeSelected ? G.selected : null;
}

function onWheel(e) {
  e.preventDefault();
  const comp = rotateTarget();
  if (comp && comp.def.rotatable) {
    comp.inst.angle += Math.sign(e.deltaY) * CONFIG.input.rotateStep;
  } else {
    const f = CONFIG.camera.zoom.wheelFactor;
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? f : 1 / f);
  }
}

function onKey(e) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.key === 'Escape') { closeContextMenu(); return; }
  if (e.key === 'h' || e.key === 'H') { goHome(); return; }
  const comp = rotateTarget(true);
  if (!comp) return;
  if (e.key === 'q' || e.key === 'Q') { if (comp.def.rotatable) comp.inst.angle -= CONFIG.input.keyRotateStep; }
  else if (e.key === 'e' || e.key === 'E') { if (comp.def.rotatable) comp.inst.angle += CONFIG.input.keyRotateStep; }
  else if (e.key === 'Delete' || e.key === 'Backspace') returnToInventory(comp);
}

export function returnToInventory(comp) {
  removeComponent(comp);
  giveBack(comp.kind);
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
