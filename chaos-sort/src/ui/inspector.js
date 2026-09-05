// Left-side inspector for the selected component: what it is, how it
// works, and its live settings. Built generically from def.settings so a
// new component gets a panel by declaring its controls, not by touching
// this file. Edits write straight into the instance while the sim runs.
//
// With two or more components selected the same panel shows the group
// instead: what is in it, and Duplicate / Return for the lot. Duplicate is
// disabled while the copies cannot all be paid for.
import { G } from '../state.js';
import { returnToInventory, duplicateSelection, returnGroup } from '../input/pointer.js';
import { quoteAll, priceLabelAll } from '../economy.js';
import { drawComponentIcon } from './palette.js';
import { DIRECTION_LABELS, dirOf, angleOf } from '../grid.js';

const root = document.getElementById('inspector');
let shown = null;          // the comp the panel is currently built for
let shownGroupKey = '';    // ids of the group the panel is built for ('' = not a group)
let liveInputs = [];       // [{ el, sync }] refreshed each frame unless focused
let groupDup = null;       // { btn, meta } of the group panel, refreshed as prices change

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

  const settings = [...(def.rotatable ? [facingSetting()] : []), ...(def.settings || [])];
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
  how.textContent = 'Drag any tile to move them together; the layout holds. Q / E turn each tile in place. Del returns them all.';
  root.append(head, d, how);

  const dup = document.createElement('button');
  dup.className = 'dup';
  const meta = document.createElement('span'); meta.className = 'meta';
  dup.append(document.createTextNode(`Duplicate all `), meta);
  dup.addEventListener('click', () => duplicateSelection(group));
  const ret = document.createElement('button');
  ret.textContent = 'Return all to palette';
  ret.addEventListener('click', () => returnGroup(group));
  root.append(dup, ret);
  groupDup = { btn: dup, meta };
  refreshGroupPrice(group);
}

function refreshGroupPrice(group) {
  const kinds = group.map((c) => c.kind);
  const q = quoteAll(kinds);
  groupDup.btn.disabled = !q.ok;
  groupDup.btn.title = q.ok ? '' : `Needs ${q.sets} set${q.sets === 1 ? '' : 's'}`;
  groupDup.meta.textContent = priceLabelAll(kinds);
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
  if (group) { refreshGroupPrice(group); return; }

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
