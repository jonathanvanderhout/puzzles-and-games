// nameBuilder.js — how a player names a level.
//
// Level names are public, so they aren't free text: a name is exactly three
// words picked from a bank the SERVER owns and validates against (see
// /word-bank and validate_level_title in api/main.py). This module is only the
// picker — it never invents words, it renders whatever the server sent, which
// is why anything it produces is accepted by definition.
//
// The bank is fetched once at startup and cached in localStorage, so the picker
// still opens on a flaky connection. With no bank at all (never been online),
// naming is unavailable — and so is publishing, which needs the server anyway.
import { SlangAPI } from '../net/api.js';

let bank = null;          // {categories:{[group]:string[]}, words:3}
let words = null;         // flat Set of every legal word, for validation

function adopt(b) {
  if (!b || !b.categories) return null;
  bank = b;
  words = new Set(Object.values(b.categories).flat());
  return bank;
}

// Called once at startup. Serves the cache immediately so the picker works
// offline, then refreshes from the server (which is the source of truth).
export async function loadWordBank() {
  adopt(SlangAPI.cachedWordBank());
  try { adopt(await SlangAPI.getWordBank()); } catch (e) { /* offline — cache stands */ }
  return bank;
}

export function hasWordBank() { return !!bank; }
export const NAME_WORDS = () => (bank && bank.words) || 3;

// Is this a name the server would accept? With no bank we can't say, so we say
// no — the callers use this to gate publishing, and publishing needs the server.
export function isBankName(name) {
  if (!bank) return false;
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length === NAME_WORDS() && parts.every(w => words.has(w));
}

// A ready-made name, so a new draft starts with something real rather than
// "Untitled" — and so 🎲 has something to do.
export function randomName() {
  if (!bank) return null;
  const all = [...words];
  const pick = [];
  for (let i = 0; i < NAME_WORDS(); i++) {
    pick.push(all[Math.floor(Math.random() * all.length)]);
  }
  return pick.join(' ');
}

// ---------------- the modal ----------------
const CSS = `
#nbModal{position:fixed;inset:0;z-index:10001;display:none;align-items:center;justify-content:center;
  background:var(--scrim-modal);font-family:system-ui,Segoe UI,Roboto,sans-serif;color:var(--ink)}
#nbModal.on{display:flex}
#nbBox{background:var(--card-bg);border:var(--card-bw) solid var(--card-border);border-radius:var(--card-radius);
  box-shadow:var(--shadow-card);width:min(440px,94vw);max-height:88vh;display:flex;flex-direction:column;padding:20px 22px}
#nbBox h2{margin:0;font-size:17px;color:var(--accent)}
#nbHint{font-size:11.5px;opacity:.6;margin:3px 0 14px}
#nbSlots{display:flex;gap:7px;margin-bottom:12px}
.nbSlot{flex:1;min-width:0;padding:11px 6px;text-align:center;font-size:13.5px;font-weight:600;cursor:pointer;
  background:var(--bg2);border:var(--btn-bw) solid var(--btn-border);border-radius:var(--r-sm);color:var(--ink);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:inherit}
.nbSlot.empty{color:var(--muted);font-weight:400;opacity:.55}
.nbSlot.active{border-color:var(--accent-line);background:var(--accent-bg);color:var(--accent)}
#nbTools{display:flex;gap:7px;margin-bottom:10px}
#nbFilter{flex:1;min-width:0;padding:8px 9px;background:var(--bg2);border:var(--btn-bw) solid var(--btn-border);
  border-radius:var(--r-sm);color:var(--ink);font-size:12.5px;font-family:inherit}
#nbTools button{padding:8px 11px;background:var(--btn-bg);border:var(--btn-bw) solid var(--btn-border);
  border-radius:var(--r-sm);color:var(--ink);font-size:12.5px;cursor:pointer;font-family:inherit;white-space:nowrap}
#nbTools button:hover{background:var(--btn-bg-hi)}
#nbCats{overflow-y:auto;flex:1;min-height:0;margin:0 -4px;padding:0 4px}
.nbCat{margin-bottom:12px}
.nbCat h3{margin:0 0 5px;font-size:10.5px;letter-spacing:.7px;text-transform:uppercase;opacity:.45;font-weight:600}
.nbGrid{display:flex;flex-wrap:wrap;gap:5px}
.nbWord{padding:5px 9px;background:var(--btn-bg);border:var(--btn-bw) solid var(--btn-border);border-radius:var(--r-pill);
  color:var(--ink);font-size:12px;cursor:pointer;font-family:inherit;opacity:.85}
.nbWord:hover{background:var(--btn-bg-hi);opacity:1}
.nbWord.on{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent);opacity:1}
.nbWord.hide,.nbCat.hide{display:none}
#nbActions{display:flex;gap:8px;margin-top:14px}
#nbActions button{flex:1;padding:10px;border-radius:var(--r-sm);font-size:13px;cursor:pointer;font-family:inherit;
  border:var(--btn-bw) solid var(--btn-border);background:var(--btn-bg);color:var(--ink)}
#nbUse{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent);font-weight:700}
#nbUse:disabled{opacity:.4;cursor:not-allowed}
`;

let modal = null, slotEls = [], picked = [], active = 0, onPick = null;

function build() {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  modal = document.createElement('div');
  modal.id = 'nbModal';
  modal.innerHTML = `
    <div id="nbBox">
      <h2>Name your level</h2>
      <div id="nbHint"></div>
      <div id="nbSlots"></div>
      <div id="nbTools">
        <input id="nbFilter" placeholder="Find a word…">
        <button id="nbRoll" title="Random name">🎲</button>
      </div>
      <div id="nbCats"></div>
      <div id="nbActions">
        <button id="nbCancel">Cancel</button>
        <button id="nbUse">Use this name</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.querySelector('#nbCancel').onclick = close;
  modal.querySelector('#nbUse').onclick = commit;
  modal.querySelector('#nbRoll').onclick = () => {
    const n = randomName();
    if (n) { picked = n.split(' '); active = 0; sync(); }
  };
  modal.querySelector('#nbFilter').oninput = e => filter(e.target.value);
  document.addEventListener('keydown', e => {
    if (!modal.classList.contains('on')) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && picked.filter(Boolean).length === NAME_WORDS()) commit();
  }, true);
}

// Slots hold the three chosen words. Clicking one empties it and aims the next
// word you pick at it — so fixing the middle word is one click, not a reset.
function buildSlots() {
  const row = modal.querySelector('#nbSlots');
  row.innerHTML = '';
  slotEls = [];
  for (let i = 0; i < NAME_WORDS(); i++) {
    const b = document.createElement('button');
    b.className = 'nbSlot';
    b.onclick = () => { picked[i] = null; active = i; sync(); };
    row.appendChild(b);
    slotEls.push(b);
  }
}

function buildCats() {
  const box = modal.querySelector('#nbCats');
  box.innerHTML = '';
  for (const [group, list] of Object.entries(bank.categories)) {
    const cat = document.createElement('div');
    cat.className = 'nbCat';
    const h = document.createElement('h3');
    h.textContent = group;
    const grid = document.createElement('div');
    grid.className = 'nbGrid';
    for (const w of list) {
      const b = document.createElement('button');
      b.className = 'nbWord';
      b.textContent = w;
      b.dataset.word = w;
      b.onclick = () => choose(w);
      grid.appendChild(b);
    }
    cat.append(h, grid);
    box.appendChild(cat);
  }
}

// Fill the aimed-at slot, then aim at the next empty one — so three clicks in a
// row build a whole name without touching the slots.
function choose(w) {
  picked[active] = w;
  const next = firstEmpty();
  active = next === -1 ? active : next;
  sync();
}

function firstEmpty() {
  for (let i = 0; i < NAME_WORDS(); i++) if (!picked[i]) return i;
  return -1;
}

function sync() {
  slotEls.forEach((el, i) => {
    const w = picked[i];
    el.textContent = w || '—';
    el.classList.toggle('empty', !w);
    el.classList.toggle('active', i === active);
  });
  const chosen = new Set(picked.filter(Boolean));
  modal.querySelectorAll('.nbWord').forEach(b => {
    b.classList.toggle('on', chosen.has(b.dataset.word));
  });
  modal.querySelector('#nbUse').disabled = picked.filter(Boolean).length !== NAME_WORDS();
}

function filter(term) {
  const t = (term || '').trim().toLowerCase();
  modal.querySelectorAll('.nbCat').forEach(cat => {
    let any = false;
    cat.querySelectorAll('.nbWord').forEach(b => {
      const hit = !t || b.dataset.word.toLowerCase().includes(t);
      b.classList.toggle('hide', !hit);
      any = any || hit;
    });
    cat.classList.toggle('hide', !any);
  });
}

function commit() {
  const name = picked.filter(Boolean).join(' ');
  if (!isBankName(name)) return;
  const cb = onPick;
  close();
  if (cb) cb(name);
}

function close() {
  if (modal) modal.classList.remove('on');
}

// current: the level's existing name — its words come back pre-selected, so
// "change one word" doesn't mean "start over".
export function openNameBuilder(current, cb) {
  if (!bank) return false;
  if (!modal) build();
  onPick = cb;
  buildSlots();
  buildCats();
  const seed = (current || '').trim().split(/\s+/).filter(w => words.has(w));
  picked = [];
  for (let i = 0; i < NAME_WORDS(); i++) picked[i] = seed[i] || null;
  const empty = firstEmpty();
  active = empty === -1 ? 0 : empty;
  modal.querySelector('#nbHint').textContent =
    `Pick ${NAME_WORDS()} words — in any order, in any mix.`;
  modal.querySelector('#nbFilter').value = '';
  filter('');
  sync();
  modal.classList.add('on');
  return true;
}
