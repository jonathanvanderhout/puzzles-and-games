// Right-click menu for a tile. Opened by input/pointer.js on a right-click
// that did not turn into a pan; closed by any other press, wheel, Escape,
// or choosing an item. Items act on the sim at once.
import { G } from '../state.js';
import { duplicateSelection, removeGroup } from '../input/pointer.js';
import { removeComponent } from '../sim/components.js';
import { inGroup } from '../selection.js';

const root = document.getElementById('menu');
let comp = null;

function item(label, onPick) {
  const el = document.createElement('div');
  el.className = 'item';
  el.innerHTML = `<span>${label}</span>`;
  el.addEventListener('click', () => { onPick(); closeContextMenu(); });
  return el;
}

export function openContextMenu(target, sx, sy) {
  comp = target;
  root.innerHTML = '';
  const title = document.createElement('div'); title.className = 'title';
  root.append(title);
  if (inGroup(comp)) {
    // acting on one member of a group acts on the group
    const group = G.selection;
    title.textContent = `${group.length} tiles`;
    root.append(item(`Duplicate ${group.length}`, () => duplicateSelection(group)));
    root.append(item('Remove all', () => removeGroup(group)));
  } else {
    title.textContent = comp.def.label;
    root.append(item('Duplicate', () => duplicateSelection([comp])));
    root.append(item('Remove', () => removeComponent(comp)));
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
