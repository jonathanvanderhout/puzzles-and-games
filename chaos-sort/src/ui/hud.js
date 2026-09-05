// Top-left economy readout, bottom-left toolbar (Home, Clear loose shapes,
// Pause ships), bottom-centre controls hint. DOM, updated only when the
// numbers change.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';
import { clearLooseObjects } from '../sim/objects.js';

const hud = document.getElementById('hud');
let last = '';
const pauseBtn = document.getElementById('pause-ships');
const clearBtn = document.getElementById('clear-loose');

function tool(el, onClick) {
  el.addEventListener('click', onClick);
  el.addEventListener('mousedown', (e) => e.preventDefault());   // never starts a canvas drag
}

export function initHud() {
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  tool(document.getElementById('home'), goHome);
  tool(clearBtn, clearLooseObjects);
  tool(pauseBtn, () => { G.shipsPaused = !G.shipsPaused; });
  refreshHud();
}

function looseCount() {
  let n = 0;
  for (const o of G.objects) if (!o.dead && !o.heldBy && !o.dragging) n++;
  return n;
}

function beltSummary() {
  return G.rings.map((r) => `${r.def.label.toLowerCase()} ${r.asteroids.length}/${r.def.capacity}`).join(' · ');
}

export function refreshHud() {
  const ships = G.ships.length, loose = looseCount(), paused = G.shipsPaused;
  const key = `${G.sets}|${G.setsCleared}|${G.incinerated}|${G.objects.length}|${loose}|${ships}|${paused}|${beltSummary()}`;
  if (key === last) return;
  last = key;
  hud.innerHTML = `
    <div class="big">${G.sets}<small>set${G.sets === 1 ? '' : 's'} to spend</small></div>
    <div class="dim">${G.setsCleared} cleared · ${G.incinerated} burned · ${G.objects.length} in play</div>
    <div class="dim">${ships} ship${ships === 1 ? '' : 's'}${paused ? ' · paused' : ''} · ${beltSummary()}</div>
  `;
  pauseBtn.textContent = paused ? 'Resume ships' : 'Pause ships';
  pauseBtn.classList.toggle('on', paused);
  clearBtn.textContent = loose ? `Clear ${loose} loose` : 'Clear loose';
  clearBtn.disabled = loose === 0;
}
