// Top-left economy readout + bottom-left controls hint. DOM, updated only
// when the numbers change.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';

const hud = document.getElementById('hud');
let last = '';

export function initHud() {
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  refreshHud();
}

export function refreshHud() {
  const key = `${G.sets}|${G.setsCleared}|${G.incinerated}|${G.objects.length}`;
  if (key === last) return;
  last = key;
  hud.innerHTML = `
    <div class="big">${G.sets}<small>set${G.sets === 1 ? '' : 's'} to spend</small></div>
    <div class="dim">${G.setsCleared} cleared · ${G.incinerated} burned · ${G.objects.length} in play</div>
  `;
}
