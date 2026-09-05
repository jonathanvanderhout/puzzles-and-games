// Top-left economy readout, bottom-left Home button, bottom-centre controls
// hint. DOM, updated only when the numbers change.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';

const hud = document.getElementById('hud');
let last = '';

export function initHud() {
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  const home = document.getElementById('home');
  home.addEventListener('click', goHome);
  home.addEventListener('mousedown', (e) => e.preventDefault());   // never starts a canvas drag
  refreshHud();
}

function beltSummary() {
  return G.rings.map((r) => `${r.def.label.toLowerCase()} ${r.asteroids.length}/${r.def.capacity}`).join(' · ');
}

export function refreshHud() {
  const ships = G.ships.length;
  const key = `${G.sets}|${G.setsCleared}|${G.incinerated}|${G.objects.length}|${ships}|${beltSummary()}`;
  if (key === last) return;
  last = key;
  hud.innerHTML = `
    <div class="big">${G.sets}<small>set${G.sets === 1 ? '' : 's'} to spend</small></div>
    <div class="dim">${G.setsCleared} cleared · ${G.incinerated} burned · ${G.objects.length} in play</div>
    <div class="dim">${ships} ship${ships === 1 ? '' : 's'} · ${beltSummary()}</div>
  `;
}
