// Right-edge palette, generated from the component registry: ship parts
// first, then level pieces. Press-and-drag one to pull a new tile into the
// world. Everything is free and unlimited; this is a workshop.
import { G } from '../state.js';
import { listComponentTypes, createInstance, geomFor } from '../registry/components.js';
import { beginPaletteDrag } from '../input/pointer.js';
import { drawComponentBody } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';

const ICON = 48;

// Draw a component type centred and fitted into a square canvas. Shared
// with the inspector header and its option pickers. `inst` is optional:
// pass a live instance so state like the dropper's colour dot shows up.
// `angle` overrides the type's icon angle, which is how the inspector draws
// one tile at each of its facings.
export function drawComponentIcon(canvas, def, inst, angle) {
  const size = canvas.width;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  const iconAngle = angle ?? def.iconAngle ?? (def.shape && def.rotatable ? -0.25 : 0);
  const i = inst ? { ...inst, angle: iconAngle } : { ...createInstance(def.id, 0, 0), angle: iconAngle };
  const r = def.shape ? shapeOf(def.shape).boundingRadius(geomFor(def, i)) : 0.5;
  c.save(); c.translate(size / 2, size / 2); c.rotate(i.angle);
  drawComponentBody(c, def, i, (size * 0.42) / r);
  c.restore();
}

function piece(def) {
  const el = document.createElement('div');
  el.className = 'piece' + (def.part ? ' part' : '');
  el.title = def.description || '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON;
  drawComponentIcon(canvas, def);
  const name = document.createElement('div'); name.className = 'name'; name.textContent = def.label;
  el.append(canvas, name);
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
    beginPaletteDrag(def.id);
  });
  return el;
}

function rule(text) {
  const el = document.createElement('div'); el.className = 'rule'; el.textContent = text;
  return el;
}

export function initPalette() {
  const root = document.getElementById('palette');
  root.innerHTML = '';
  const types = listComponentTypes();
  root.append(rule('Ship'));
  for (const def of types) if (def.part) root.append(piece(def));
  root.append(rule('Level'));
  for (const def of types) if (!def.part) root.append(piece(def));
}
