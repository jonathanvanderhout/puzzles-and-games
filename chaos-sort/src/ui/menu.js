// Right-click menu for a component. Opened by input/pointer.js on a
// right-click that did not turn into a pan; closed by any other press,
// wheel, Escape, or choosing an item. Items act on the sim at once.
import { G } from '../state.js';
import { canTake, priceLabel, tryTake, quoteAll, priceLabelAll } from '../economy.js';
import { duplicateComponent } from '../sim/components.js';
import { returnToInventory, duplicateSelection, returnGroup } from '../input/pointer.js';
import { inGroup, select } from '../selection.js';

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
  const title = document.createElement('div'); title.className = 'title';
  root.append(title);
  if (inGroup(comp)) {
    // acting on one member of a group acts on the group
    const group = G.selection, kinds = group.map((c) => c.kind);
    title.textContent = `${group.length} pieces`;
    root.append(item(`Duplicate ${group.length}`, priceLabelAll(kinds), quoteAll(kinds).ok, () => duplicateSelection(group)));
    root.append(item('Return all to palette', '', true, () => returnGroup(group)));
  } else {
    title.textContent = comp.def.label;
    root.append(item('Duplicate', priceLabel(comp.kind), canTake(comp.kind), () => {
      if (!tryTake(comp.kind)) return;
      select([duplicateComponent(comp)]);
    }));
    root.append(item('Return to palette', '', true, () => returnToInventory(comp)));
  }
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
