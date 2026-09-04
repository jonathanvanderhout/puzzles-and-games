// Left-side inspector for the selected component: what it is, how it
// works, and its live settings. Built generically from def.settings so a
// new component gets a panel by declaring its controls, not by touching
// this file. Edits write straight into the instance while the sim runs.
import { G } from '../state.js';
import { returnToInventory } from '../input/pointer.js';
import { drawComponentIcon } from './palette.js';

const root = document.getElementById('inspector');
let shown = null;          // the comp the panel is currently built for
let liveInputs = [];       // [{ setting, input }] refreshed each frame unless focused

function angleSetting() {
  return { key: 'angle', label: 'Angle', type: 'number', min: -180, max: 180, step: 1, scale: 180 / Math.PI, unit: '°', wrap: true };
}

function build(comp) {
  root.innerHTML = '';
  liveInputs = [];
  const def = comp.def, inst = comp.inst;

  const head = document.createElement('div'); head.className = 'head';
  const icon = document.createElement('canvas'); icon.width = icon.height = 40; drawComponentIcon(icon, def, inst);
  const h = document.createElement('div'); h.className = 'title'; h.textContent = def.label;
  head.append(icon, h);
  const d = document.createElement('div'); d.className = 'desc'; d.textContent = def.description || '';
  root.append(head, d);
  if (def.howItWorks) {
    const w = document.createElement('div'); w.className = 'how';
    w.innerHTML = `<div class="label">How it works</div>${def.howItWorks}`;
    root.append(w);
  }

  const settings = [...(def.rotatable ? [angleSetting()] : []), ...(def.settings || [])];
  if (settings.length) {
    const sec = document.createElement('div'); sec.className = 'settings';
    sec.innerHTML = '<div class="label">Settings</div>';
    for (const st of settings) sec.append(row(st, inst));
    root.append(sec);
  }

  const btn = document.createElement('button');
  btn.textContent = 'Return to palette';
  btn.addEventListener('click', () => returnToInventory(comp));
  root.append(btn);
}

function row(st, inst) {
  const r = document.createElement('label'); r.className = 'row';
  const top = document.createElement('div'); top.className = 'top';
  const name = document.createElement('span'); name.textContent = st.label;
  top.append(name);
  r.append(top);
  if (st.type === 'select') {
    const sel = document.createElement('select');
    for (const o of st.options) { const op = document.createElement('option'); op.value = o.value; op.textContent = o.label; sel.append(op); }
    sel.value = String(inst[st.key]);
    sel.addEventListener('change', () => { inst[st.key] = sel.value; });
    r.append(sel);
  } else {
    const scale = st.scale ?? 1;
    const val = document.createElement('span'); val.className = 'val';
    top.append(val);
    const range = document.createElement('input'); range.type = 'range';
    range.min = st.min; range.max = st.max; range.step = st.step ?? 'any';
    const show = (v) => { val.textContent = `${Number(v).toFixed(st.step >= 1 ? 0 : 1)}${st.unit || ''}`; };
    range.value = inst[st.key] * scale; show(range.value);
    range.addEventListener('input', () => { inst[st.key] = Number(range.value) / scale; show(range.value); });
    r.append(range);
    liveInputs.push({ st, range, show });
  }
  return r;
}

export function refreshInspector() {
  const comp = G.selected && !G.selected.removed ? G.selected : null;
  if (comp !== shown) {
    shown = comp;
    root.hidden = !comp;
    if (comp) build(comp);
    return;
  }
  if (!comp) return;
  // keep sliders in step with wheel / key rotation and any sim-driven change
  for (const { st, range, show } of liveInputs) {
    if (document.activeElement === range) continue;
    let v = comp.inst[st.key] * (st.scale ?? 1);
    if (st.wrap) { v = ((v + 180) % 360 + 360) % 360 - 180; }
    if (Math.abs(Number(range.value) - v) > 1e-6) { range.value = v; show(v); }
  }
}
