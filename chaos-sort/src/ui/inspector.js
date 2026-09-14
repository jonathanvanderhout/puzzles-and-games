// Left-side inspector. For a selected piece: what it is, how it works,
// its tier with the Upgrade button, its free settings, and Sell. For a
// picked empty peg: what can be built there. Built generically from
// def.tiers and def.settings so a new piece gets a panel by declaring
// them, not by touching this file. Edits write straight into the instance
// while the sim runs.
//
// There are no sliders. A number is a grade: a row of named steps, one of
// them lit. Values a tier controls are shown, not picked: Upgrade is how
// they change.
import { G } from '../state.js';
import { upgradeComponent, sellSelected, buildAt } from '../input/pointer.js';
import { upgradeOf, refundFor, spentOn } from '../sim/economy.js';
import { drawComponentIcon } from './palette.js';
import { labelsFor, dirFor, angleFor } from '../grid.js';
import { listComponentTypes, tieredKeys, tierOf, FAMILIES } from '../registry/components.js';

const root = document.getElementById('inspector');
let shown = null;          // the comp the panel is currently built for
let shownPeg = '';         // "col,row" of the peg the panel is built for
let liveInputs = [];       // [{ el, sync }] refreshed each frame unless focused

const facingSetting = () => ({ key: 'angle', label: 'Facing', type: 'direction' });

function build(comp) {
  root.innerHTML = '';
  liveInputs = [];
  const def = comp.def, inst = comp.inst;

  const head = document.createElement('div'); head.className = 'head';
  const icon = document.createElement('canvas'); icon.width = icon.height = 40; drawComponentIcon(icon, def, inst);
  const h = document.createElement('div');
  h.innerHTML = `<div class="title">${def.label}</div><div class="label fam ${def.family}">${def.family}</div>`;
  head.append(icon, h);
  const d = document.createElement('div'); d.className = 'desc'; d.textContent = def.description || '';
  root.append(head, d);
  if (def.howItWorks) {
    const w = document.createElement('div'); w.className = 'how';
    w.innerHTML = `<div class="label">How it works</div>${def.howItWorks}`;
    root.append(w);
  }

  // ---- tier: what it is now, what the next step costs ----
  const sec = document.createElement('div'); sec.className = 'settings';
  sec.innerHTML = '<div class="label">Tier</div>';
  const tiers = document.createElement('div'); tiers.className = 'tiers';
  const pips = def.tiers.map((t, i) => {
    const b = document.createElement('span'); b.className = 'tier'; b.textContent = t.label; b.title = i ? `${t.cost} coins` : 'as built';
    tiers.append(b); return b;
  });
  sec.append(tiers);
  const shownVals = document.createElement('div'); shownVals.className = 'vals';
  sec.append(shownVals);
  const up = document.createElement('button'); up.className = 'up';
  up.addEventListener('click', () => upgradeComponent(comp));
  sec.append(up);
  root.append(sec);
  const tiered = tieredKeys(def);
  const gradeLabel = (key, v) => {
    const st = (def.settings ?? []).find((s) => s.key === key);
    const o = st?.options?.find((o) => Math.abs(o.value - v) < 1e-9);
    return o ? o.label : typeof v === 'number' ? String(+v.toFixed(2)) : String(v);
  };
  let lastTier = -1, lastCoins = -1;
  const paintTier = () => {
    const t = inst.tier ?? 0, next = upgradeOf(comp);
    if (t === lastTier && G.coins === lastCoins) return;
    lastTier = t; lastCoins = G.coins;
    pips.forEach((p, i) => { p.classList.toggle('on', i <= t); p.classList.toggle('now', i === t); });
    shownVals.innerHTML = [...tiered].map((k) => `<span><span class="k">${k}</span><span class="v">${gradeLabel(k, inst[k])}</span></span>`).join('');
    if (next) {
      up.hidden = false;
      up.innerHTML = `<span>Upgrade · ${next.label}</span><span class="meta">${next.cost} coins</span>`;
      up.disabled = G.coins < next.cost;
    } else up.hidden = true;
  };
  paintTier();
  liveInputs.push({ el: up, sync: paintTier });

  // ---- free settings ----
  const settings = [...(def.rotatable ? [facingSetting()] : []), ...(def.settings || []).filter((s) => !tiered.has(s.key))];
  if (settings.length) {
    const sec2 = document.createElement('div'); sec2.className = 'settings';
    sec2.innerHTML = '<div class="label">Settings</div>';
    for (const st of settings) sec2.append(row(st, inst, def));
    root.append(sec2);
  }

  const sell = document.createElement('button'); sell.className = 'sell';
  let lastRefund = -1;
  const paintSell = () => {
    const r = refundFor(comp);
    if (r === lastRefund) return;
    lastRefund = r;
    sell.innerHTML = `<span>Sell</span><span class="meta">+${r} of ${spentOn(comp)}<kbd>del</kbd></span>`;
  };
  paintSell();
  sell.addEventListener('click', () => sellSelected(comp));
  liveInputs.push({ el: sell, sync: paintSell });
  root.append(sell);
}

// A picker made of the piece itself: one small drawing per option.
function optionGrid(def, inst, key, options, isAngle = false) {
  const wrap = document.createElement('div'); wrap.className = 'opts';
  const cells = options.map((o) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'opt'; b.title = o.label;
    const cv = document.createElement('canvas'); cv.width = cv.height = 40;
    b.append(cv);
    b.addEventListener('click', () => { inst[key] = o.value; });
    wrap.append(b);
    return { b, cv, o };
  });
  const stamp = () => [inst.angle, ...(def.settings ?? []).map((s) => inst[s.key])].join('|');
  let last = null;
  const paint = () => {
    const now = stamp();
    if (now === last) return;
    last = now;
    for (const c of cells) {
      drawComponentIcon(c.cv, def, { ...inst, [key]: c.o.value }, isAngle ? c.o.value : inst.angle);
      const on = isAngle ? dirFor(def, inst[key]) === dirFor(def, c.o.value) : inst[key] === c.o.value;
      c.b.classList.toggle('on', on);
    }
  };
  paint();
  liveInputs.push({ el: wrap, sync: paint });
  return wrap;
}

function row(st, inst, def) {
  const r = document.createElement('label'); r.className = 'row';
  const top = document.createElement('div'); top.className = 'top';
  const name = document.createElement('span'); name.textContent = st.label;
  top.append(name);
  r.append(top);
  if (st.type === 'direction') {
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
    liveInputs.push({ el: sel, sync() { const v = read(); if (sel.value !== v) sel.value = v; } });
  } else if (st.type === 'select' && st.preview && def.shape) {
    r.append(optionGrid(def, inst, st.key, st.options));
  } else if (st.type === 'select' && st.options.length <= 3 && st.options.every((o) => o.label.length <= 14)) {
    r.append(segments(inst, st.key, st.options, (v) => v));
  } else if (st.type === 'select') {
    const sel = document.createElement('select');
    for (const o of st.options) { const op = document.createElement('option'); op.value = o.value; op.textContent = o.label; sel.append(op); }
    sel.value = String(inst[st.key]);
    sel.addEventListener('change', () => { inst[st.key] = sel.value; });
    r.append(sel);
  } else if (st.type === 'grade') {
    if (st.note) { const n = document.createElement('span'); n.className = 'note'; n.textContent = st.note; top.append(n); }
    r.append(segments(inst, st.key, st.options, (v) => Number(v)));
  }
  return r;
}

// A row of named steps, the current one lit.
function segments(inst, key, options, parse) {
  const wrap = document.createElement('div'); wrap.className = 'seg';
  const btns = options.map((o) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = o.label; b.title = typeof o.value === 'number' ? String(+o.value.toFixed(3)) : '';
    b.addEventListener('click', () => { inst[key] = parse(o.value); });
    wrap.append(b);
    return b;
  });
  const current = () => {
    const v = inst[key];
    if (typeof v !== 'number') return options.findIndex((o) => String(o.value) === String(v));
    let best = -1, d = Infinity;
    options.forEach((o, i) => { const e = Math.abs(o.value - v); if (e < d) { d = e; best = i; } });
    return best;
  };
  let lit = -2;
  const paint = () => { const i = current(); if (i === lit) return; lit = i; btns.forEach((b, j) => b.classList.toggle('on', j === i)); };
  paint();
  liveInputs.push({ el: wrap, sync: paint });
  return wrap;
}

// An empty peg: everything that can be built on it, with prices.
function buildPeg(col, row) {
  root.innerHTML = '';
  liveInputs = [];
  const head = document.createElement('div'); head.className = 'head';
  head.innerHTML = `<div><div class="title">Empty peg</div><div class="label">row ${row + 1} · peg ${col + 1}</div></div>`;
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = 'A plain peg. Build on it to change what happens to the balls that hit it.';
  root.append(head, d);
  const types = listComponentTypes();
  const btns = [];
  for (const f of FAMILIES) {
    const mine = types.filter((t) => t.family === f.key);
    if (!mine.length) continue;
    const sec = document.createElement('div'); sec.className = 'settings';
    sec.innerHTML = `<div class="label">${f.label}</div>`;
    for (const def of mine) {
      const b = document.createElement('button'); b.className = `build ${def.family}`; b.title = def.description;
      const cv = document.createElement('canvas'); cv.width = cv.height = 28; drawComponentIcon(cv, def);
      const name = document.createElement('span'); name.className = 'bname'; name.textContent = def.label;
      const cost = document.createElement('span'); cost.className = 'meta'; cost.textContent = `${def.cost}`;
      b.append(cv, name, cost);
      b.addEventListener('click', () => buildAt(def.id, col, row));
      sec.append(b);
      btns.push({ b, def });
    }
    root.append(sec);
  }
  let lastCoins = -1;
  const paint = () => {
    if (G.coins === lastCoins) return;
    lastCoins = G.coins;
    for (const { b, def } of btns) b.disabled = G.coins < def.cost;
  };
  paint();
  liveInputs.push({ el: root, sync: paint });
}

export function refreshInspector() {
  const pegKey = G.pegSel ? `${G.pegSel.col},${G.pegSel.row}` : '';
  if (pegKey !== shownPeg) {
    shownPeg = pegKey;
    shown = null;
    if (pegKey) { root.hidden = false; buildPeg(G.pegSel.col, G.pegSel.row); }
    else root.hidden = true;
  }
  if (pegKey) { for (const { sync } of liveInputs) sync(); return; }

  const comp = G.selected && !G.selected.removed ? G.selected : null;
  if (comp !== shown) {
    shown = comp;
    root.hidden = !comp;
    if (comp) build(comp);
    return;
  }
  if (!comp) return;
  for (const { el, sync } of liveInputs) {
    if (document.activeElement !== el) sync();
  }
}

