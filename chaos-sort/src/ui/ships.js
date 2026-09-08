// The ship library: a popover off the Ships button. Keep what is on the
// bench under a name; put a kept ship on the bench of any job (parts the
// job does not issue, or more than it issues, are left out and said so).
import { G } from '../state.js';
import { COMPONENT_TYPES } from '../registry/components.js';
import { listBlueprints, saveBlueprint, getBlueprint, deleteBlueprint, restoreShip, playerParts } from '../blueprint.js';
import { canAddParts, noteEdit } from '../level.js';
import { stopPlay } from '../sim/ship.js';

const root = document.getElementById('ships');
let sayFn = (t) => console.log(t);

function kindsText(kinds) {
  return Object.entries(kinds).map(([k, n]) => `${n}${(COMPONENT_TYPES[k]?.label ?? k)[0].toLowerCase()}`).join(' ');
}

function build() {
  root.innerHTML = '';
  const head = document.createElement('div'); head.className = 'label';
  head.innerHTML = `<span>Ships kept</span><span>${G.mode === 'level' ? 'onto this bench' : 'free bench'}</span>`;
  const list = document.createElement('div'); list.className = 'list';
  const ships = listBlueprints();
  if (!ships.length) { list.innerHTML = '<div class="empty">Nothing kept yet. Name what is on the bench and keep it.</div>'; }
  for (const s of ships) {
    const row = document.createElement('div'); row.className = 'ship';
    row.innerHTML = `<span class="name" title="${s.name}">${s.name}</span><span class="kinds">${kindsText(s.kinds)}</span>`;
    const load = document.createElement('button'); load.type = 'button'; load.className = 'btn'; load.textContent = 'Load';
    load.addEventListener('click', () => {
      stopPlay(); G.run = null;
      const r = restoreShip(getBlueprint(s.name), { canAdd: (kind) => canAddParts([{ kind }]) });
      noteEdit();
      sayFn(r.skipped ? `${r.placed} placed, ${r.skipped} did not fit the bench` : `Loaded ${s.name}`);
      hideShips();
    });
    const del = document.createElement('button'); del.type = 'button'; del.className = 'btn x'; del.textContent = '×'; del.title = 'Forget this ship';
    del.addEventListener('click', () => { deleteBlueprint(s.name); build(); });
    row.append(load, del);
    list.append(row);
  }
  const form = document.createElement('form');
  const input = document.createElement('input'); input.type = 'text'; input.maxLength = 24; input.placeholder = 'name this ship';
  input.autocomplete = 'off';
  const keep = document.createElement('button'); keep.type = 'submit'; keep.className = 'btn primary'; keep.textContent = 'Keep';
  form.append(input, keep);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    if (!playerParts().length) { sayFn('Nothing on the bench to keep'); return; }
    sayFn(saveBlueprint(name) ? `Kept ${name}` : 'Could not keep it');
    build();
  });
  root.append(head, list, form);
}

export function showShips() { build(); root.hidden = false; }
export function hideShips() { root.hidden = true; }
export function toggleShips() { if (root.hidden) showShips(); else hideShips(); }

export function initShips(say) {
  if (say) sayFn = say;
  root.addEventListener('mousedown', (e) => e.stopPropagation());
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  // typing a name must not turn tiles or toggle Play
  root.addEventListener('keydown', (e) => e.stopPropagation());
  window.addEventListener('mousedown', (e) => { if (!root.hidden && !root.contains(e.target) && e.target.id !== 'ships-btn') hideShips(); }, true);
  window.addEventListener('keydown', (e) => { if (!root.hidden && e.key === 'Escape') hideShips(); });
}
