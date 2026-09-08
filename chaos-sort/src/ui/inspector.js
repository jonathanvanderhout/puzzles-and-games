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
import { labelsFor, dirFor, angleFor } from '../grid.js';
import { captureKey, cancelCapture, keyLabel } from '../input/keys.js';

const root = document.getElementById('inspector');
let shown = null;          // the comp the panel is currently built for
let shownGroupKey = '';    // ids of the group the panel is built for ('' = not a group)
let liveInputs = [];       // [{ el, sync }] refreshed each frame unless focused

// Rotatable tiles face one of their type's directions (eight, or four for
// the square-filling ones); the angle is picked from a list, not dialled in.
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
    for (const st of settings) sec.append(row(st, inst, def));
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

// A picker made of the tile itself: one small drawing per option, the
// current one lit. Where a setting changes what the piece IS — a ramp's
// slope, which way it faces — pictures say it and a dropdown of words does
// not. Every icon is drawn from a copy of the live instance with just that
// one value changed, so the other settings show through.
function optionGrid(def, inst, key, options, isAngle = false) {
  const wrap = document.createElement('div'); wrap.className = 'opts';
  const cells = options.map((o) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'opt'; b.title = o.label;
    const cv = document.createElement('canvas'); cv.width = cv.height = 42;
    b.append(cv);
    b.addEventListener('click', () => { inst[key] = o.value; });
    wrap.append(b);
    return { b, cv, o };
  });
  // redraw only when something that changes the drawing changes
  const stamp = () => [inst.angle, ...(def.settings ?? []).map((s) => inst[s.key])].join('|');
  let last = null;
  const paint = () => {
    const now = stamp();
    if (now === last) return;
    last = now;
    for (const c of cells) {
      // every icon is drawn at the facing the tile actually has, so the
      // picture is what you would get, not a catalogue drawing
      drawComponentIcon(c.cv, def, { ...inst, [key]: c.o.value }, isAngle ? c.o.value : inst.angle);
      const on = isAngle ? dirFor(def, inst[key]) === dirFor(def, c.o.value) : inst[key] === c.o.value;
      c.b.classList.toggle('on', on);
    }
  };
  paint();
  liveInputs.push({ el: wrap, sync: paint });     // Q / E / the wheel turn it too
  return wrap;
}

function row(st, inst, def) {
  const r = document.createElement('label'); r.className = 'row';
  const top = document.createElement('div'); top.className = 'top';
  const name = document.createElement('span'); name.textContent = st.label;
  top.append(name);
  r.append(top);
  if (st.type === 'direction') {
    // four facings fit as pictures; eight would be a wall of them
    if (def.shape && labelsFor(def).length <= 4) {
      r.append(optionGrid(def, inst, st.key, labelsFor(def).map((label, dir) => ({ value: angleFor(def, dir), label })), true));
      return r;
    }
    const sel = document.createElement('select');
    labelsFor(def).forEach((label, dir) => { const op = document.createElement('option'); op.value = String(dir); op.textContent = label; sel.append(op); });
    const read = () => String(dirFor(def, inst[st.key]));
    sel.value = read();
    sel.addEventListener('change', () => { inst[st.key] = angleFor(def, Number(sel.value)); });
    r.append(sel);
    liveInputs.push({ el: sel, sync() { const v = read(); if (sel.value !== v) sel.value = v; } });   // Q / E / wheel turn it too
  } else if (st.type === 'select' && st.preview && def.shape) {
    r.append(optionGrid(def, inst, st.key, st.options));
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
