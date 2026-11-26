// Right-edge shelf of pieces, generated from the registry and grouped by
// family. Press-and-drag one to buy it onto the board; with an empty peg
// picked, a click builds it there. A piece the purse cannot cover is greyed
// and refuses the drag.
import { G } from '../state.js';
import { listComponentTypes, createInstance, geomFor, FAMILIES } from '../registry/components.js';
import { beginPaletteDrag, buildAt } from '../input/pointer.js';
import { drawComponentBody } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';

const ICON = 52;

// Draw a piece centred and fitted into a square canvas. Shared with the
// inspector. `inst` is optional: pass a live instance so state like a team
// dot shows up. `angle` overrides the type's icon angle.
export function drawComponentIcon(canvas, def, inst, angle) {
  const size = canvas.width;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  const iconAngle = angle ?? def.iconAngle ?? (def.shape && def.rotatable ? -0.25 : 0);
  const i = inst ? { ...inst, angle: iconAngle } : { ...createInstance(def.id, 0, 0), angle: iconAngle };
  const r = def.shape ? shapeOf(def.shape).boundingRadius(geomFor(def, i)) : 0.5;
  c.save(); c.translate(size / 2, size / 2); c.rotate(i.angle);
  drawComponentBody(c, def, i, (size * 0.4) / Math.max(0.45, r));
  c.restore();
}

const pieces = [];   // [{ el, def }] for the per-frame affordability refresh

function piece(def) {
  const el = document.createElement('div');
  el.className = `piece tag ${def.family}`;
  el.title = def.description || '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON;
  drawComponentIcon(canvas, def);
  const name = document.createElement('div'); name.className = 'name';
  name.innerHTML = `<span>${def.label}</span><span class="n">${def.cost}</span>`;
  el.append(canvas, name);
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (el.classList.contains('out')) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return; }
    if (G.pegSel) { buildAt(def.id, G.pegSel.col, G.pegSel.row); return; }   // a picked peg: build there
    G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
    beginPaletteDrag(def.id);
  });
  pieces.push({ el, def });
  return el;
}

function rule(text) {
  const el = document.createElement('div'); el.className = 'rule label'; el.textContent = text;
  return el;
}

export function initPalette() {
  const root = document.getElementById('palette');
  root.innerHTML = '';
  const types = listComponentTypes();
  for (const f of FAMILIES) {
    const mine = types.filter((d) => d.family === f.key);
    if (!mine.length) continue;
    root.append(rule(f.label));
    for (const def of mine) root.append(piece(def));
  }
  refreshPalette();
}

export function refreshPalette() {
  for (const { el, def } of pieces) el.classList.toggle('out', G.coins < def.cost);
}
