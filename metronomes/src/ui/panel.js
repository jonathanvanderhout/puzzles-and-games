// Side panel, built from PARAMS (slang's buildSliders pattern) in SRS
// Badger's field style: bold label + mono value, a range or a row of option
// buttons, and a one-line description underneath. Plus a generated weights
// section with one height slider per metronome. The panel only edits P /
// heights and calls back; main.js decides whether that's a live apply or a
// rebuild.
import { PARAMS, P, DEFAULTS, HEIGHT_MIN, HEIGHT_STEP } from '../config/params.js';
import { tempoAt } from '../sim/calibrate.js';
import { cssColorOf } from '../render/draw.js';

const fmtNum = (p, x) => {
  if(p.k === 'rollResist') return Number(x).toExponential(1);
  const dec = p.step >= 1 ? 0 : p.step >= 0.1 ? 1 : 2;
  return Number(x).toFixed(dec) + (p.unit ? (p.unit === '%' || p.unit === '°' || p.unit === '×' ? '' : ' ') + p.unit : '');
};

// log sliders run 0..1000 and map onto [min, max] geometrically
const LOG_N = 1000;
const toSlider = (p, v) => p.log ? Math.round(LOG_N*Math.log(v/p.min)/Math.log(p.max/p.min)) : v;
const fromSlider = (p, s) => {
  if(!p.log) return parseFloat(s);
  const v = p.min*Math.pow(p.max/p.min, s/LOG_N);
  return p.step >= 1 ? Math.round(v) : +v.toPrecision(2);
};

function el(tag, cls, text){
  const e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}

export function buildPanel({onChange, heights, onHeight, onHeightsReset}){
  const host = document.getElementById('groups');
  host.innerHTML = '';
  const rows = [];
  let weightsHost;

  const refreshVisibility = () => {
    for(const r of rows) if(r.p.showIf) r.field.hidden = !r.p.showIf(P);
  };

  // "Try this": experiment buttons (main.js fills this in)
  host.appendChild(el('div', 'eyebrow', 'Try this'));
  const tryHost = el('div', 'presets'); tryHost.id = 'presetHost'; host.appendChild(tryHost);
  for(const [grp, list] of Object.entries(PARAMS)){
    host.appendChild(el('div', 'eyebrow', grp));
    if(grp === 'Added forces')
      host.appendChild(el('p', 'lede', 'Rapier has none of these, so they’re added as measured physical models. Turn them off to see why each one matters.'));
    for(const p of list){
      const field = el('div', 'field');
      const lab = el('span', 'field-label', p.label);
      if(p.rebuild) lab.appendChild(el('span', 'rb', '↺'));
      field.appendChild(lab);
      const r = {p, field};
      if(p.type === 'select'){
        field.appendChild(el('span'));
        const opts = el('div', 'options');
        r.buttons = p.options.map(([v, text]) => {
          const b = el('button', 'option', text);
          b.type = 'button';
          b.onclick = () => {
            P[p.k] = v;
            r.buttons.forEach(x => x.classList.toggle('selected', x === b));
            refreshVisibility();
            onChange(p);
          };
          b.classList.toggle('selected', P[p.k] === v);
          b._v = v;
          opts.appendChild(b);
          return b;
        });
        field.appendChild(opts);
      } else {
        r.val = el('span', 'val', fmtNum(p, P[p.k]));
        field.appendChild(r.val);
        const inp = el('input');
        inp.type = 'range';
        inp.min = p.log ? 0 : p.min; inp.max = p.log ? LOG_N : p.max; inp.step = p.log ? 1 : p.step;
        inp.value = toSlider(p, P[p.k]);
        inp.addEventListener('input', () => {
          P[p.k] = fromSlider(p, inp.value);
          r.val.textContent = fmtNum(p, P[p.k]);
          onChange(p);
        });
        r.inp = inp;
        field.appendChild(inp);
      }
      if(p.desc) field.appendChild(el('p', 'field-help', p.desc));
      host.appendChild(field);
      rows.push(r);
    }
    // per-metronome weights go right after the Metronomes group
    if(grp === 'Metronomes'){
      host.appendChild(el('div', 'eyebrow', 'Weights'));
      host.appendChild(el('p', 'lede', 'Each metronome’s sliding weight, as height above the pivot. Higher = slower, like the real thing.'));
      weightsHost = el('div'); host.appendChild(weightsHost);
      const b = el('div', 'buttons');
      const spread = el('button', 'btn', 'Re-spread');
      spread.title = 'Every weight to the tempo above, ± the spread';
      spread.onclick = () => onHeightsReset(true);
      const equal = el('button', 'btn', 'All equal');
      equal.title = 'Every weight to exactly the tempo above';
      equal.onclick = () => onHeightsReset(false);
      b.append(spread, equal); host.appendChild(b);
    }
  }
  refreshVisibility();

  // tempo from the calibrated scale: what it really runs at on a fixed table
  const weightText = i => {
    const t = tempoAt(P, heights[i]);
    return `${heights[i].toFixed(2)} cm · ${t.stalls || !t.tpm ? 'stalls' : t.tpm.toFixed(0) + '/min'}`;
  };

  const panel = {
    // rebuild the per-metronome rows (count changed, or heights reset)
    buildWeights(){
      weightsHost.innerHTML = '';
      // one block per shelf; with several rows they fold up (row 1 open)
      const hosts = [];
      for(let r=0;r<P.rows;r++){
        if(P.rows === 1){ hosts.push(weightsHost); break; }
        const d = el('details'); d.open = r === 0;
        d.appendChild(el('summary', null, r === 0 ? 'Row 1 (board)' : `Row ${r+1}`));
        weightsHost.appendChild(d); hosts.push(d);
      }
      heights.forEach((s, i) => {
        const r = Math.floor(i/P.cols), c = i % P.cols;
        const field = el('div', 'field');
        const lab = el('span', 'field-label');
        const sw = el('span', 'sw'); sw.style.background = cssColorOf(c);
        lab.append(sw, P.rows > 1 ? `Row ${r+1} · ${c+1}` : `Metronome ${c+1}`);
        const val = el('span', 'val', weightText(i));
        const inp = el('input');
        inp.type = 'range'; inp.min = HEIGHT_MIN; inp.max = P.rodTop - 0.5; inp.step = HEIGHT_STEP; inp.value = s;
        inp.addEventListener('input', () => { heights[i] = parseFloat(inp.value); val.textContent = weightText(i); onHeight(i); });
        field.append(lab, val, inp);
        hosts[r].appendChild(field);
      });
    },
    // heights changed from outside (Tempo / spread): move the sliders, keep the DOM
    syncWeights(){
      weightsHost.querySelectorAll('.field').forEach((f, i) => {
        if(f.querySelector('input').disabled) return;   // snapped: nothing to move
        f.querySelector('input').value = heights[i];
        f.querySelector('.val').textContent = weightText(i);
      });
    },
    // the easter egg: this one's weight is gone, so its slider is too
    markBroken(i){
      const f = weightsHost.querySelectorAll('.field')[i];
      if(!f) return;
      f.querySelector('input').disabled = true;
      f.querySelector('.val').textContent = 'snapped \u00b7 Restart to fix';
    },
    refreshTempos(){
      weightsHost.querySelectorAll('.field').forEach((f, i) => { if(!f.querySelector('input').disabled) f.querySelector('.val').textContent = weightText(i); });
    },
    // refresh every control from the current P (after an experiment or a
    // shared link set the values directly)
    syncFromP(){
      for(const r of rows){
        if(r.inp){ r.inp.value = toSlider(r.p, P[r.p.k]); r.val.textContent = fmtNum(r.p, P[r.p.k]); }
        if(r.buttons) r.buttons.forEach(b => b.classList.toggle('selected', b._v === P[r.p.k]));
      }
      refreshVisibility();
    },
    resetToDefaults(){
      for(const r of rows){
        P[r.p.k] = DEFAULTS[r.p.k];
        if(r.inp){ r.inp.value = toSlider(r.p, P[r.p.k]); r.val.textContent = fmtNum(r.p, P[r.p.k]); }
        if(r.buttons) r.buttons.forEach(b => b.classList.toggle('selected', b._v === P[r.p.k]));
      }
      refreshVisibility();
    },
  };
  panel.buildWeights();
  return panel;
}
