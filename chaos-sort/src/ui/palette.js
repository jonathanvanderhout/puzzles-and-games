// Right-edge component palette, generated from the component registry and
// CONFIG.economy.inventory. Press-and-drag a button to pull a new piece
// into the world. Owned pieces are free; otherwise it costs sets.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { listComponentTypes, createInstance } from '../registry/components.js';
import { beginPaletteDrag } from '../input/pointer.js';
import { drawComponentBody } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';

const ICON = 56;
const entries = [];

// Draw a component type centred and fitted into a square canvas. Shared
// with the inspector header. `inst` is optional: pass a live instance so
// state like the puffer's colour dot shows up.
export function drawComponentIcon(canvas, def, inst) {
  const size = canvas.width;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  const i = inst ? { ...inst, angle: def.shape ? -0.25 : 0 } : createInstance(def.id, 0, 0, def.shape ? -0.25 : 0);
  const r = def.shape ? shapeOf(def.shape).boundingRadius(def.geom) : 0.5;
  c.save(); c.translate(size / 2, size / 2); c.rotate(i.angle);
  drawComponentBody(c, def, i, (size * 0.42) / r);
  c.restore();
}

function costFor(kind) {
  return CONFIG.economy.inventory[kind]?.cost ?? Infinity;
}

export function initPalette() {
  const root = document.getElementById('palette');
  root.innerHTML = '';
  for (const def of listComponentTypes()) {
    if (!(def.id in CONFIG.economy.inventory)) continue;   // not purchasable yet
    const el = document.createElement('div');
    el.className = 'piece';
    el.title = def.description || '';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = ICON;
    drawComponentIcon(canvas, def);
    const name = document.createElement('div'); name.className = 'name'; name.textContent = def.label;
    const meta = document.createElement('div'); meta.className = 'meta';
    el.append(canvas, name, meta);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (!tryTake(def.id)) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return; }
      G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
      beginPaletteDrag(def.id);
    });
    root.appendChild(el);
    entries.push({ def, el, meta });
  }
  refreshPalette();
}


function tryTake(kind) {
  if ((G.inventory[kind] || 0) > 0) { G.inventory[kind]--; return true; }
  const cost = costFor(kind);
  if (G.sets >= cost) { G.sets -= cost; return true; }
  return false;
}

let lastKey = '';
export function refreshPalette() {
  const key = `${G.sets}|${Object.values(G.inventory).join(',')}`;
  if (key === lastKey) return;
  lastKey = key;
  for (const { def, el, meta } of entries) {
    const owned = G.inventory[def.id] || 0, cost = costFor(def.id);
    if (owned > 0) { meta.textContent = `×${owned} ready`; meta.className = 'meta free'; el.classList.remove('unaffordable'); }
    else {
      meta.textContent = `${cost} set${cost === 1 ? '' : 's'}`; meta.className = 'meta';
      el.classList.toggle('unaffordable', G.sets < cost);
    }
  }
}
