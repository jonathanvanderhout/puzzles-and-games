// Top-left readout (mode, run clock, goal), bottom-left toolbar (Play /
// Stop, Home, Clear shapes, Save / Load / New), bottom-centre controls
// hint. DOM, updated only when the text changes.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';
import { clearObjects } from '../sim/objects.js';
import { togglePlay, isPart } from '../sim/ship.js';
import { saveDesign, loadDesign, newDesign, hasSavedDesign } from '../design.js';

const hud = document.getElementById('hud');
const playBtn = document.getElementById('play');
const clearBtn = document.getElementById('clear-shapes');
const loadBtn = document.getElementById('load');
const note = document.getElementById('note');
let last = '';
let noteTimer = 0;

// A short message beside the toolbar ("Saved", "Loaded 12 tiles").
export function say(text) {
  note.textContent = text; note.classList.add('show');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => note.classList.remove('show'), 1800);
}

export function doSave() { say(saveDesign() ? 'Saved' : 'Could not save'); loadBtn.disabled = !hasSavedDesign(); }
export function doLoad() { const n = loadDesign(); say(n ? `Loaded ${n} tile${n === 1 ? '' : 's'}` : 'Nothing saved'); }

function tool(el, onClick) {
  el.addEventListener('click', onClick);
  el.addEventListener('mousedown', (e) => e.preventDefault());   // never starts a canvas drag
}

export function initHud() {
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  tool(playBtn, togglePlay);
  tool(document.getElementById('home'), goHome);
  tool(clearBtn, clearObjects);
  tool(document.getElementById('save'), doSave);
  tool(loadBtn, doLoad);
  tool(document.getElementById('new'), () => { newDesign(); say('Cleared'); });
  loadBtn.disabled = !hasSavedDesign();
  refreshHud();
}

export function refreshHud() {
  const parts = G.components.filter(isPart).length;
  const shapes = G.objects.length;
  const clock = G.playing ? G.playTime.toFixed(1) : '';
  const key = `${G.playing}|${G.goalReached}|${parts}|${shapes}|${clock}`;
  if (key === last) return;
  last = key;
  const title = G.goalReached ? 'Goal reached' : G.playing ? 'Driving' : 'Building';
  const cls = G.goalReached ? 'goal' : G.playing ? 'play' : '';
  hud.innerHTML = `
    <div class="big ${cls}">${title}${clock ? `<small>${clock} s</small>` : ''}</div>
    <div class="dim">${parts} ship part${parts === 1 ? '' : 's'} · ${shapes} shape${shapes === 1 ? '' : 's'} in play</div>
  `;
  playBtn.innerHTML = G.playing ? 'Stop<b>space</b>' : 'Play<b>space</b>';
  playBtn.classList.toggle('play', !G.playing);
  playBtn.classList.toggle('on', G.playing);
  clearBtn.textContent = shapes ? `Clear ${shapes} shape${shapes === 1 ? '' : 's'}` : 'Clear shapes';
  clearBtn.disabled = shapes === 0;
}
