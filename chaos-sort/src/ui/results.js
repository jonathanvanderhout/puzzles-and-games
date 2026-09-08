// The results slip: comes up a moment after a run's verdict (level.js sets
// G.run.result) and stays until the player picks what is next. The sim
// keeps running behind it; the vehicle can still be driven around.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { loadLevel, retryRun, nextLevelDef } from '../level.js';
import { showBoard } from './board.js';
import { hideShips } from './ships.js';

const root = document.getElementById('results');
let shownFor = null;     // the run the slip was built for

const secs = (t) => `${t.toFixed(1)} s`;

function build(run) {
  const def = G.level.def;
  const win = run.result === 'win';
  const next = nextLevelDef();
  root.innerHTML = '';
  const head = document.createElement('div'); head.className = 'head';
  head.innerHTML = `<span class="label">Work order No. ${String(G.level.index + 1).padStart(2, '0')}</span><span class="verdict ${win ? 'win' : ''}">${win ? 'Job done' : 'Spoiled'}</span>`;
  const body = document.createElement('div'); body.className = 'body';
  if (win) {
    const diff = run.time - def.par;
    body.innerHTML = `
      <div class="row"><span class="k">Time</span><span class="v big">${secs(run.time)}</span></div>
      <div class="row"><span class="k">Par</span><span class="v">${secs(def.par)}</span></div>
      <div class="row"><span class="k">${diff <= 0 ? 'Under par by' : 'Over par by'}</span><span class="v ${diff <= 0 ? 'good' : 'bad'}">${secs(Math.abs(diff))}</span></div>
      <div class="row"><span class="k">Best</span><span class="v ${run.improved ? 'good' : ''}">${secs(run.best)}${run.improved ? ' · new' : ''}</span></div>
    `;
  } else {
    body.innerHTML = `
      <div class="row"><span class="k">Time</span><span class="v big">${secs(run.time)}</span></div>
      <div class="why">${run.why ?? ''} The bench is as you left it.</div>
    `;
  }
  const acts = document.createElement('div'); acts.className = 'acts';
  const btn = (text, cls, fn) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = text;
    b.addEventListener('click', fn); b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  };
  if (win && next) acts.append(btn('Next job', 'primary', () => { hide(); loadLevel(next.id); }));
  acts.append(btn(win ? 'Again' : 'Back to the bench', win ? '' : 'primary', () => { hide(); retryRun(); }));
  acts.append(btn('Board', '', () => { hide(); retryRun(); showBoard(); }));
  root.append(head, body, acts);
}

function hide() { root.hidden = true; shownFor = null; }

export function refreshResults() {
  const run = G.run;
  if (!run || !run.result || G.mode !== 'level') { if (!root.hidden) hide(); return; }
  if (shownFor === run) return;
  if (G.time - run.at < CONFIG.levels.resultsDelay) return;
  shownFor = run;
  hideShips();
  build(run);
  root.hidden = false;
}

export function initResults() {
  root.addEventListener('mousedown', (e) => e.stopPropagation());
  root.addEventListener('contextmenu', (e) => e.preventDefault());
}
