// The purse tag (top-left), the toolbar (bottom-left), the controls strip
// (bottom-centre) and the game-over card. DOM, rebuilt only when what it
// says changes.
import { HINT_LINES } from '../gameConfig.js';
import { G } from '../state.js';
import { goHome } from '../core.js';
import { callWave, enemiesLeft } from '../sim/waves.js';
import { newGame } from '../game.js';

const hud = document.getElementById('hud');
const over = document.getElementById('over');
const waveBtn = document.getElementById('call-wave');
const speedBtn = document.getElementById('speed');
const note = document.getElementById('note');
let last = '', lastOver = '';
let noteTimer = 0;

// A short message beside the toolbar ("Sold for 6").
export function say(text) {
  note.textContent = text; note.classList.add('show');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => note.classList.remove('show'), 1800);
}

function tool(el, onClick) {
  el.addEventListener('click', onClick);
  el.addEventListener('mousedown', (e) => e.preventDefault());   // never starts a canvas drag
}

export function initHud() {
  document.getElementById('hint').innerHTML = HINT_LINES.map(([k, v]) => `<span><b>${k}</b> ${v}</span>`).join('');
  tool(waveBtn, () => callWave());
  tool(speedBtn, () => { G.speed = G.speed === 1 ? 2 : 1; });
  tool(document.getElementById('home'), goHome);
  tool(document.getElementById('restart'), () => { newGame(); say('New game'); });
  tool(document.getElementById('again'), () => { newGame(); });
  refreshHud();
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function refreshHud() {
  const w = G.wave, v = G.vault, s = G.stats;
  const left = enemiesLeft();
  const breatherLeft = w.phase === 'breather' ? Math.ceil(w.timer) : 0;
  const key = `${G.coins}|${v.hearts}|${w.n}|${w.phase}|${left}|${breatherLeft}|${s.through}|${s.lost}|${s.killed}|${G.gameOver}|${G.speed}`;
  if (key === last) return;
  last = key;

  const hearts = Array.from({ length: v.max }, (_, i) => `<i class="${i < v.hearts ? 'on' : ''}">♥</i>`).join('');
  const waveLine = G.gameOver ? `<span class="lost">Vault breached on wave ${w.n}</span>`
    : w.phase === 'breather'
      ? `<span>Wave ${w.n + 1}</span><span class="clock">in ${breatherLeft}s</span>`
      : `<span class="live">Wave ${w.n}</span><span class="clock">${plural(left, 'enemy').replace('enemys', 'enemies')} left</span>`;
  hud.innerHTML = `
    <div class="no"><span class="label">Pegboard</span><span class="label">${G.speed}× speed</span></div>
    <div class="coins"><b>${G.coins}</b><small>coins</small></div>
    <div class="vault"><span class="label">Vault</span><span class="hearts">${hearts}</span></div>
    <div class="wave">${waveLine}</div>
    <div class="dim">${s.through} home · ${s.lost} got in · ${s.killed} destroyed</div>
  `;
  waveBtn.disabled = w.phase !== 'breather' || G.gameOver;
  waveBtn.innerHTML = w.phase === 'breather' && !G.gameOver ? `Call wave ${w.n + 1}<kbd>space</kbd>` : `Wave ${w.n}<kbd>on</kbd>`;
  speedBtn.textContent = G.speed === 1 ? '1×' : '2×';
  speedBtn.classList.toggle('on', G.speed !== 1);

  const overKey = `${G.gameOver}|${w.n}|${s.earned}|${s.killed}|${s.through}`;
  if (overKey !== lastOver) {
    lastOver = overKey;
    over.hidden = !G.gameOver;
    if (G.gameOver) {
      over.querySelector('.body').innerHTML = `
        <div class="row"><span class="k">Waves held</span><span class="v big">${Math.max(0, w.n - 1)}</span></div>
        <div class="row"><span class="k">Coins earned</span><span class="v">${s.earned}</span></div>
        <div class="row"><span class="k">Good guys home</span><span class="v">${s.through}</span></div>
        <div class="row"><span class="k">Enemies destroyed</span><span class="v">${s.killed}</span></div>
        <div class="row"><span class="k">Enemies through</span><span class="v bad">${s.lost}</span></div>
      `;
    }
  }
}

