// The work-order tag (top-left), the toolbar (bottom-left) and the controls
// strip (bottom-centre). DOM, rebuilt only when what it says changes.
//
// What the toolbar offers depends on where the player is: a job has Play,
// Home, Ships and Board; the workshop adds Clear shapes and the Save / Load
// / New of its one design slot.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';
import { clearObjects } from '../sim/objects.js';
import { isPart } from '../sim/ship.js';
import { saveDesign, loadDesign, newDesign, hasSavedDesign } from '../design.js';
import { requestPlay, onSay, LEVELS } from '../level.js';
import { showBoard } from './board.js';
import { toggleShips, hideShips } from './ships.js';
import { refreshPalette } from './palette.js';

const hud = document.getElementById('hud');
const playBtn = document.getElementById('play');
const clearBtn = document.getElementById('clear-shapes');
const loadBtn = document.getElementById('load');
const note = document.getElementById('note');
const workshopOnly = ['clear-shapes', 'save', 'load', 'new'].map((id) => document.getElementById(id));
let last = '';
let noteTimer = 0;

// A short message beside the toolbar ("Saved", "Loaded 12 tiles").
export function say(text) {
  note.textContent = text; note.classList.add('show');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => note.classList.remove('show'), 1800);
}

export function doSave() {
  if (G.mode !== 'workshop') { say('A job remembers its bench by itself'); return; }
  say(saveDesign() ? 'Saved' : 'Could not save'); loadBtn.disabled = !hasSavedDesign();
}
export function doLoad() { const n = loadDesign(); say(n ? `Loaded ${n} tile${n === 1 ? '' : 's'}` : 'Nothing saved'); }

function tool(el, onClick) {
  el.addEventListener('click', onClick);
  el.addEventListener('mousedown', (e) => e.preventDefault());   // never starts a canvas drag
}

const pad2 = (n) => String(n).padStart(2, '0');
const secs = (t) => `${t.toFixed(1)} s`;

export function initHud() {
  onSay(say);
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  tool(playBtn, requestPlay);
  tool(document.getElementById('home'), goHome);
  tool(document.getElementById('ships-btn'), toggleShips);
  tool(document.getElementById('board-btn'), () => { hideShips(); showBoard(); });
  tool(clearBtn, clearObjects);
  tool(document.getElementById('save'), doSave);
  tool(loadBtn, doLoad);
  tool(document.getElementById('new'), () => { newDesign(); say('Cleared'); });
  loadBtn.disabled = !hasSavedDesign();
  refreshHud();
}

export function refreshHud() {
  const parts = G.components.filter((c) => isPart(c) && !c.locked).length;
  const shapes = G.objects.length;
  const clock = G.playing ? (G.run?.result ? G.run.time : G.playTime).toFixed(1) : '';   // the clock stops at the verdict
  const run = G.run?.result ?? '';
  const lvl = G.level?.def.id ?? '';
  const key = `${G.mode}|${lvl}|${G.playing}|${run}|${parts}|${shapes}|${clock}`;
  if (key === last) return;
  const modeChanged = !last.startsWith(`${G.mode}|${lvl}|`);
  last = key;

  if (G.mode === 'level') {
    const def = G.level.def, i = G.level.index;
    const status = run === 'win' ? 'goal' : run === 'fail' ? 'lost' : G.playing ? 'play' : '';
    const word = run === 'win' ? 'Flag reached' : run === 'fail' ? 'Machine lost' : G.playing ? 'Driving' : 'On the bench';
    hud.innerHTML = `
      <div class="no"><span class="label">Work order No. ${pad2(i + 1)}</span><span class="label">${pad2(i + 1)} / ${pad2(LEVELS.length)}</span></div>
      <div class="title">${def.title}</div>
      <div class="status ${status}"><span>${word}</span>${clock ? `<span class="clock">${clock} s</span>` : `<span>par ${secs(def.par)}</span>`}</div>
      ${G.playing ? '' : `<div class="brief">${def.hint ?? def.brief}</div>`}
    `;
  } else if (G.mode === 'workshop') {
    hud.innerHTML = `
      <div class="no"><span class="label">Free bench</span></div>
      <div class="title">${G.playing ? 'Driving' : 'Workshop'}${clock ? ` <span class="clock">${clock} s</span>` : ''}</div>
      <div class="dim">${parts} ship part${parts === 1 ? '' : 's'} · ${shapes} shape${shapes === 1 ? '' : 's'} loose</div>
    `;
  } else {
    hud.innerHTML = `<div class="no"><span class="label">Ship Shop</span></div><div class="title">Pick a job</div>`;
  }
  playBtn.innerHTML = G.playing ? 'Stop<kbd>space</kbd>' : 'Play<kbd>space</kbd>';
  playBtn.classList.toggle('primary', !G.playing);
  playBtn.classList.toggle('stamp', G.playing);
  for (const el of workshopOnly) el.hidden = G.mode !== 'workshop';
  clearBtn.textContent = shapes ? `Clear ${shapes} shape${shapes === 1 ? '' : 's'}` : 'Clear shapes';
  clearBtn.disabled = shapes === 0;
  if (modeChanged) refreshPalette(true);
  else refreshPalette(false);
}
