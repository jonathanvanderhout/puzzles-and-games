// Right-edge palette. Top: components, generated from the component
// registry and CONFIG.economy.inventory; press-and-drag one to pull a new
// piece into the world. Owned pieces are free; otherwise it costs sets.
// Below a divider: the fleet, from the ship registry and
// CONFIG.economy.ships; click to buy a ship, which sets out at once.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { listComponentTypes, createInstance, geomFor } from '../registry/components.js';
import { costOf, ownedOf, tryTake, giveBack } from '../economy.js';
import { listShipTypes } from '../registry/ships.js';
import { beginPaletteDrag } from '../input/pointer.js';
import { drawComponentBody, drawShipBody } from '../render/draw.js';
import { shapeOf } from '../registry/shapes.js';
import { addShip, shipCount } from '../sim/ships.js';

const ICON = 48;
const entries = [];        // component pieces
const fleet = [];          // ship pieces

// Draw a component type centred and fitted into a square canvas. Shared
// with the inspector header. `inst` is optional: pass a live instance so
// state like the puffer's colour dot shows up.
export function drawComponentIcon(canvas, def, inst) {
  const size = canvas.width;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  const iconAngle = def.iconAngle ?? (def.shape ? -0.25 : 0);
  const i = inst ? { ...inst, angle: iconAngle } : { ...createInstance(def.id, 0, 0), angle: iconAngle };
  const r = def.shape ? shapeOf(def.shape).boundingRadius(geomFor(def, i)) : 0.5;
  c.save(); c.translate(size / 2, size / 2); c.rotate(i.angle);
  drawComponentBody(c, def, i, (size * 0.42) / r);
  c.restore();
}

function shipCostFor(kind) {
  return CONFIG.economy.ships[kind]?.cost ?? Infinity;
}

function piece(label, description, drawIcon) {
  const el = document.createElement('div');
  el.className = 'piece';
  el.title = description || '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON;
  drawIcon(canvas);
  const name = document.createElement('div'); name.className = 'name'; name.textContent = label;
  const meta = document.createElement('div'); meta.className = 'meta';
  el.append(canvas, name, meta);
  return { el, meta };
}

function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

export function initPalette() {
  const root = document.getElementById('palette');
  root.innerHTML = '';
  for (const def of listComponentTypes()) {
    if (!(def.id in CONFIG.economy.inventory)) continue;   // not purchasable yet
    const { el, meta } = piece(def.label, def.description, (c) => drawComponentIcon(c, def));
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (!tryTake(def.id)) { shake(el); return; }
      G.pointer.sx = e.clientX; G.pointer.sy = e.clientY;
      if (!beginPaletteDrag(def.id)) { giveBack(def.id); shake(el); }   // no free cell left
    });
    root.appendChild(el);
    entries.push({ def, el, meta });
  }

  const ships = listShipTypes().filter((def) => def.id in CONFIG.economy.ships);
  if (ships.length) {
    const rule = document.createElement('div'); rule.className = 'rule';
    root.appendChild(rule);
  }
  for (const def of ships) {
    const { el, meta } = piece(def.label, def.description, (c) => drawShipIcon(c, def));
    el.classList.add('ship');
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const cost = shipCostFor(def.id);
      if (G.sets < cost) { shake(el); return; }
      G.sets -= cost;
      addShip(def.id);
    });
    root.appendChild(el);
    fleet.push({ def, el, meta });
  }
  refreshPalette();
}

export function drawShipIcon(canvas, def) {
  const size = canvas.width;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  c.save(); c.translate(size / 2, size / 2); c.rotate(-Math.PI / 2);
  drawShipBody(c, def, null, size * 0.55);
  c.restore();
}


let lastKey = '';
export function refreshPalette() {
  const key = `${G.sets}|${Object.values(G.inventory).join(',')}|${G.ships.length}`;
  if (key === lastKey) return;
  lastKey = key;
  for (const { def, el, meta } of fleet) {
    const cost = shipCostFor(def.id), owned = shipCount(def.id);
    meta.textContent = `×${owned} · ${cost} set${cost === 1 ? '' : 's'}`;
    el.classList.toggle('unaffordable', G.sets < cost);
  }
  for (const { def, el, meta } of entries) {
    const owned = ownedOf(def.id), cost = costOf(def.id);
    if (owned > 0) { meta.textContent = `×${owned} ready`; meta.className = 'meta free'; el.classList.remove('unaffordable'); }
    else {
      meta.textContent = `${cost} set${cost === 1 ? '' : 's'}`; meta.className = 'meta';
      el.classList.toggle('unaffordable', G.sets < cost);
    }
  }
}
