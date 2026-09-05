// Right-click menu for a component. Opened by input/pointer.js on a
// right-click that did not turn into a pan; closed by any other press,
// wheel, Escape, or choosing an item. Items act on the sim at once.
import { G } from '../state.js';
import { canTake, priceLabel, tryTake } from '../economy.js';
import { duplicateComponent } from '../sim/components.js';
import { returnToInventory } from '../input/pointer.js';

const root = document.getElementById('menu');
let comp = null;

function item(label, meta, enabled, onPick) {
  const el = document.createElement('div');
  el.className = 'item' + (enabled ? '' : ' disabled');
  el.innerHTML = `<span>${label}</span>${meta ? `<span class="meta">${meta}</span>` : ''}`;
  if (enabled) el.addEventListener('click', () => { onPick(); closeContextMenu(); });
  return el;
}

export function openContextMenu(target, sx, sy) {
  comp = target;
  root.innerHTML = '';
  const title = document.createElement('div'); title.className = 'title'; title.textContent = comp.def.label;
  root.append(title);
  root.append(item('Duplicate', priceLabel(comp.kind), canTake(comp.kind), () => {
    if (!tryTake(comp.kind)) return;
    G.selected = duplicateComponent(comp);
  }));
  root.append(item('Return to palette', '', true, () => returnToInventory(comp)));
  root.hidden = false;
  // keep it on screen
  const w = root.offsetWidth, h = root.offsetHeight;
  root.style.left = `${Math.min(sx, window.innerWidth - w - 8)}px`;
  root.style.top = `${Math.min(sy, window.innerHeight - h - 8)}px`;
}

export function closeContextMenu() {
  if (root.hidden) return;
  root.hidden = true;
  comp = null;
}

// clicks on the menu itself must not reach the canvas (which would close it)
root.addEventListener('mousedown', (e) => e.stopPropagation());
root.addEventListener('contextmenu', (e) => e.preventDefault());
