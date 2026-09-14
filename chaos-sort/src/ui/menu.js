// Right-click menu for a piece: Upgrade (with its price) and Sell (with
// its refund). Opened by input/pointer.js on a right-click that did not
// turn into a pan; closed by any other press, wheel, Escape, or choosing
// an item.
import { upgradeComponent, sellSelected } from '../input/pointer.js';
import { upgradeOf, refundFor } from '../sim/economy.js';

const root = document.getElementById('menu');

function item(label, meta, onPick) {
  const el = document.createElement('div');
  el.className = 'item';
  el.innerHTML = `<span>${label}</span><span class="meta">${meta}</span>`;
  el.addEventListener('click', () => { onPick(); closeContextMenu(); });
  return el;
}

export function openContextMenu(comp, sx, sy) {
  root.innerHTML = '';
  const title = document.createElement('div'); title.className = 'title label';
  title.textContent = comp.def.label;
  root.append(title);
  const next = upgradeOf(comp);
  root.append(next ? item(`Upgrade · ${next.label}`, `${next.cost}`, () => upgradeComponent(comp)) : item('Top tier', '', () => {}));
  root.append(item('Sell', `+${refundFor(comp)}`, () => sellSelected(comp)));
  root.hidden = false;
  const w = root.offsetWidth, h = root.offsetHeight;
  root.style.left = `${Math.min(sx, window.innerWidth - w - 8)}px`;
  root.style.top = `${Math.min(sy, window.innerHeight - h - 8)}px`;
}

export function closeContextMenu() {
  if (root.hidden) return;
  root.hidden = true;
}

root.addEventListener('mousedown', (e) => e.stopPropagation());
root.addEventListener('contextmenu', (e) => e.preventDefault());
