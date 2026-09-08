// Right-edge shelf of parts, generated from the component registry.
// Press-and-drag one to pull a new tile into the world.
//
// In a job the shelf holds only what the work order issues, each with how
// many are left; a part that has run out is greyed and refuses the drag. In
// the workshop everything is free and unlimited: ship parts first, then the
// level pieces.
import { G } from '../state.js';
import { listComponentTypes, createInstance, geomFor, COMPONENT_TYPES } from '../registry/components.js';
import { beginPaletteDrag } from '../input/pointer.js';
import { drawComponentBody } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';
import { issuedKinds, partsLeft } from '../level.js';

const ICON = 56;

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
  drawComponentBody(c, def, i, (size * 0.4) / r);
  c.restore();
}

const counters = new Map();   // kind -> the count element, for the per-frame refresh

function piece(def, cap) {
  const el = document.createElement('div');
  el.className = 'piece tag' + (def.part ? ' part' : '');
  el.title = def.description || '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON;
  drawComponentIcon(canvas, def);
  const name = document.createElement('div'); name.className = 'name';
  const label = document.createElement('span'); label.textContent = def.label;
  name.append(label);
  if (cap != null) {
    const n = document.createElement('span'); n.className = 'n';
    name.append(n);
    counters.set(def.id, { el, n, cap });
  }
  el.append(canvas, name);
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (el.classList.contains('out')) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return; }
    G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
    beginPaletteDrag(def.id);
  });
  return el;
}

function rule(text) {
  const el = document.createElement('div'); el.className = 'rule label'; el.textContent = text;
  return el;
}

export function initPalette() { refreshPalette(true); }

// `rebuild` when the mode or the job changed; otherwise just the counts.
export function refreshPalette(rebuild) {
  const root = document.getElementById('palette');
  if (rebuild) {
    root.innerHTML = '';
    counters.clear();
    const issued = issuedKinds();
    if (G.mode === 'menu') return;
    if (issued) {
      root.append(rule('Issued for this job'));
      for (const kind of issued) if (COMPONENT_TYPES[kind]) root.append(piece(COMPONENT_TYPES[kind], G.level.budget[kind]));
    } else {
      const types = listComponentTypes();
      root.append(rule('Ship'));
      for (const def of types) if (def.part) root.append(piece(def));
      root.append(rule('Level'));
      for (const def of types) if (!def.part) root.append(piece(def));
    }
  }
  for (const [kind, c] of counters) {
    const left = partsLeft(kind);
    const text = `${left} of ${c.cap}`;
    if (c.n.textContent !== text) c.n.textContent = text;
    c.el.classList.toggle('out', left <= 0);
  }
}
