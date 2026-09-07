// Left-side inspector for the selected component: what it is, how it
// works, its key bindings (ship parts) and its live settings. Built
// generically from def.controls and def.settings so a new component gets a
// panel by declaring them, not by touching this file. Edits write straight
// into the instance while the sim runs.
//
// With two or more components selected the same panel shows the group
// instead: what is in it, and Duplicate / Remove for the lot.
import { G } from '../state.js';
import { duplicateSelection, removeGroup } from '../input/pointer.js';
import { removeComponent } from '../sim/components.js';
import { drawComponentIcon } from './palette.js';
import { DIRECTION_LABELS, dirOf, angleOf } from '../grid.js';
import { captureKey, cancelCapture, keyLabel } from '../input/keys.js';

const root = document.getElementById('inspector');
let shown = null;          // the comp the panel is currently built for
let shownGroupKey = '';    // ids of the group the panel is built for ('' = not a group)
let liveInputs = [];       // [{ el, sync }] refreshed each frame unless focused

// Rotatable tiles face one of eight directions; the angle is picked from a
// list, not dialled in.
function facingSetting() {
  return { key: 'angle', label: 'Facing', type: 'direction' };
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

  if (def.controls) {
    const sec = document.createElement('div'); sec.className = 'settings';
    sec.innerHTML = '<div class="label">Keys</div>';
    for (const c of def.controls) sec.append(bindRow(c, inst));
    root.append(sec);
  }

  const settings = [...(def.rotatable ? [facingSetting()] : []), ...(def.settings || [])];
  if (settings.length) {
    const sec = document.createElement('div'); sec.className = 'settings';
    sec.innerHTML = '<div class="label">Settings</div>';
    for (const st of settings) sec.append(row(st, inst));
    root.append(sec);
  }

  const btn = document.createElement('button');
  btn.textContent = 'Remove';
  btn.addEventListener('click', () => removeComponent(comp));
  root.append(btn);
}

// One key binding: the control's name and a button showing its key. Click
// the button and the next key pressed becomes the binding (Escape cancels).
function bindRow(control, inst) {
  const r = document.createElement('div'); r.className = 'row bind';
  const name = document.createElement('span'); name.textContent = control.label;
  const key = document.createElement('button'); key.type = 'button'; key.className = 'key';
  const show = () => { key.textContent = keyLabel(inst.keys[control.id]); key.classList.remove('listening'); };
  show();
  key.addEventListener('click', () => {
    if (key.classList.contains('listening')) { cancelCapture(); show(); return; }
    key.textContent = 'press a key…'; key.classList.add('listening');
    captureKey((code) => { inst.keys[control.id] = code; show(); });
  });
  key.addEventListener('blur', () => { if (key.classList.contains('listening')) { cancelCapture(); show(); } });
  r.append(name, key);
  liveInputs.push({ el: key, sync() { if (!key.classList.contains('listening')) show(); } });
  return r;
}

function row(st, inst) {
  const r = document.createElement('label'); r.className = 'row';
  const top = document.createElement('div'); top.className = 'top';
  const name = document.createElement('span'); name.textContent = st.label;
  top.append(name);
  r.append(top);
  if (st.type === 'direction') {
    const sel = document.createElement('select');
    DIRECTION_LABELS.forEach((label, dir) => { const op = document.createElement('option'); op.value = String(dir); op.textContent = label; sel.append(op); });
    const read = () => String(dirOf(inst[st.key]));
    sel.value = read();
    sel.addEventListener('change', () => { inst[st.key] = angleOf(Number(sel.value)); });
    r.append(sel);
    liveInputs.push({ el: sel, sync() { const v = read(); if (sel.value !== v) sel.value = v; } });   // Q / E / wheel turn it too
  } else if (st.type === 'select') {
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
    liveInputs.push({ el: range, sync() {
      let v = inst[st.key] * scale;
      if (st.wrap) { v = ((v + 180) % 360 + 360) % 360 - 180; }
      if (Math.abs(Number(range.value) - v) > 1e-6) { range.value = v; show(v); }
    } });
  }
  return r;
}

function buildGroup(group) {
  root.innerHTML = '';
  liveInputs = [];
  const head = document.createElement('div'); head.className = 'head';
  const h = document.createElement('div'); h.className = 'title'; h.textContent = `${group.length} pieces selected`;
  head.append(h);
  const counts = new Map();
  for (const c of group) counts.set(c.def.label, (counts.get(c.def.label) || 0) + 1);
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = [...counts].map(([label, n]) => (n > 1 ? `${n}× ${label}` : label)).join(', ');
  const how = document.createElement('div'); how.className = 'how';
  how.textContent = 'Drag any tile to move them together; the layout holds. Q / E turn each tile in place. Del removes them all.';
  root.append(head, d, how);

  const dup = document.createElement('button');
  dup.textContent = 'Duplicate all';
  dup.addEventListener('click', () => duplicateSelection(group));
  const ret = document.createElement('button');
  ret.textContent = 'Remove all';
  ret.addEventListener('click', () => removeGroup(group));
  root.append(dup, ret);
}

export function refreshInspector() {
  const group = G.selection.length > 1 ? G.selection : null;
  const groupKey = group ? group.map((c) => c.id).join(',') : '';
  if (groupKey !== shownGroupKey) {
    shownGroupKey = groupKey;
    shown = null;
    if (group) { root.hidden = false; buildGroup(group); return; }
    root.hidden = true;
  }
  if (group) return;

  const comp = G.selected && !G.selected.removed ? G.selected : null;
  if (comp !== shown) {
    shown = comp;
    root.hidden = !comp;
    if (comp) build(comp);
    return;
  }
  if (!comp) return;
  // keep controls in step with wheel / key turns and any sim-driven change
  for (const { el, sync } of liveInputs) {
    if (document.activeElement !== el) sync();
  }
}
