// Top-left economy + building readout, bottom-left toolbar (Home, Clear
// loose shapes, Pause ships), bottom-centre controls hint, and the
// game-over card. DOM, updated only when the numbers change.
import { HINT_LINES, CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';
import { clearLooseObjects } from '../sim/objects.js';

const hud = document.getElementById('hud');
const over = document.getElementById('gameover');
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
  tool(document.getElementById('restart'), () => location.reload());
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

function raiderLine() {
  const n = G.enemies.length;
  if (n === 0) {
    const t = CONFIG.enemies.graceSeconds - G.time;
    return t > 0 ? `raiders in ${Math.ceil(t)}s` : 'no raiders';
  }
  return `${n} raider${n === 1 ? '' : 's'}`;
}

export function refreshHud() {
  const ships = G.ships.length, loose = looseCount(), paused = G.shipsPaused, f = G.building;
  const key = `${G.sets}|${G.setsCleared}|${G.incinerated}|${G.objects.length}|${loose}|${ships}|${paused}|${beltSummary()}|${f.hp}|${raiderLine()}|${G.rocksShot}|${G.componentsLost}|${G.gameOver}`;
  if (key === last) return;
  last = key;
  hud.innerHTML = `
    <div class="big">${G.sets}<small>set${G.sets === 1 ? '' : 's'} to spend</small></div>
    <div class="dim">${G.setsCleared} cleared · ${G.incinerated} burned · ${G.objects.length} in play</div>
    <div class="dim">${ships} ship${ships === 1 ? '' : 's'}${paused ? ' · paused' : ''} · ${beltSummary()}</div>
    <div class="found"><span>Building</span><span class="bar"><i style="width:${(100 * f.hp) / f.max}%"></i></span><span>${f.hp}/${f.max}</span></div>
    <div class="dim">${raiderLine()} · ${G.rocksShot} rock${G.rocksShot === 1 ? '' : 's'} shot · ${G.componentsLost} tile${G.componentsLost === 1 ? '' : 's'} lost</div>
  `;
  over.hidden = !G.gameOver;
  pauseBtn.textContent = paused ? 'Resume ships' : 'Pause ships';
  pauseBtn.classList.toggle('on', paused);
  clearBtn.textContent = loose ? `Clear ${loose} loose` : 'Clear loose';
  clearBtn.disabled = loose === 0;
}
