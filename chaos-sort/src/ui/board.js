// The board of work orders: the level select. One card per job, pinned a
// little crooked, stamped DONE once it has been finished, greyed until the
// job before it is done. Click a card to take the job. Down the bottom: the
// free bench (the workshop) and a way to wipe the board.
import { G } from '../state.js';
import { COMPONENT_TYPES } from '../registry/components.js';
import { LEVELS, loadLevel, openWorkshop, readProgress, isUnlocked, resetProgress } from '../level.js';
import { hideShips } from './ships.js';

const root = document.getElementById('board');
const pad2 = (n) => String(n).padStart(2, '0');

// a small, fixed tilt per card so the wall looks pinned by hand, not laid out by a machine
const tilt = (i) => (((i * 7919) % 11) - 5) * 0.28;

function benchText(parts) {
  return Object.entries(parts ?? {}).map(([k, n]) => `${n}× ${(COMPONENT_TYPES[k]?.label ?? k).toLowerCase()}`).join(' · ');
}

function card(def, i, progress, firstOpen) {
  const done = progress[def.id];
  const open = isUnlocked(i);
  const el = document.createElement('div');
  el.className = 'order tag' + (open ? '' : ' locked') + (open && !done && i === firstOpen ? ' next' : '');
  el.style.setProperty('--tilt', `${tilt(i)}deg`);
  el.innerHTML = `
    <div class="top"><span class="label">No. ${pad2(i + 1)}</span>${done ? `<span class="best">best ${done.best.toFixed(1)} s</span>` : ''}</div>
    <h3>${def.title}</h3>
    <p>${open ? def.brief : 'Finish the job before this one and the shop will issue it.'}</p>
    <div class="foot"><span class="bench">${open ? benchText(def.parts) : ''}</span><span class="par">par ${def.par} s</span></div>
    ${done ? '<div class="stamp">Done</div>' : ''}
  `;
  if (open) el.addEventListener('click', () => { loadLevel(def.id); hideBoard(); });
  return el;
}

export function showBoard() {
  const progress = readProgress();
  const doneCount = LEVELS.filter((l) => progress[l.id]?.done).length;
  const firstOpen = LEVELS.findIndex((l, i) => isUnlocked(i) && !progress[l.id]?.done);
  root.innerHTML = '';
  const head = document.createElement('div'); head.className = 'masthead';
  head.innerHTML = `
    <h1>Ship Shop<small>Work orders · ${LEVELS.length} jobs · ${doneCount} done</small></h1>
    <div class="side"></div>
  `;
  if (G.level) {
    const back = document.createElement('button'); back.type = 'button'; back.className = 'btn ghost'; back.textContent = 'Back to the job';
    back.addEventListener('click', hideBoard);
    head.querySelector('.side').append(back);
  }
  const orders = document.createElement('div'); orders.className = 'orders';
  LEVELS.forEach((def, i) => orders.append(card(def, i, progress, firstOpen)));
  const free = document.createElement('div'); free.className = 'free';
  const ws = document.createElement('button'); ws.type = 'button'; ws.className = 'btn'; ws.textContent = 'Free bench';
  ws.addEventListener('click', () => { openWorkshop(); hideBoard(); });
  const wsNote = document.createElement('span'); wsNote.textContent = 'every part, every level piece, no budget, one save slot';
  const wipe = document.createElement('button'); wipe.type = 'button'; wipe.className = 'btn ghost'; wipe.textContent = 'Wipe the board';
  let armed = false;
  wipe.addEventListener('click', () => {
    if (!armed) { armed = true; wipe.textContent = 'Really wipe every DONE stamp?'; wipe.classList.add('stamp'); return; }
    resetProgress(); showBoard();
  });
  free.append(ws, wsNote, wipe);
  root.append(head, orders, free);
  root.hidden = false;
  document.body.classList.add('board-up');
  hideShips();
}

export function hideBoard() {
  // the board only closes onto something: a job or the workshop
  if (G.mode === 'menu' && !G.level) return;
  root.hidden = true;
  document.body.classList.remove('board-up');
}

export function initBoard() {
  root.addEventListener('mousedown', (e) => e.stopPropagation());
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (root.hidden) return;
    if (e.key === 'Escape') hideBoard();
  });
}
