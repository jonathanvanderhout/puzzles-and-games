// The level editor.
//
// Principles carried over from Slang's designer:
// - It always resumes your draft (mirrored to localStorage). Playing other
//   levels never touches it; loading something else is an explicit act
//   (Open… / New / Edit), and even that can be undone.
// - Testing happens right here: T (or the Test button) plays the draft on the
//   same board, Esc comes straight back to editing with nothing lost.
// - The board is drawn by the game's own renderer, plus overlays that show
//   what play will do: sweeps, routes, both ends of travel, swing ranges.
// - Everything is generic over the piece registry (pieces/): the tool palette,
//   handles, hit tests and the selection panel all come from each kind's own
//   description, so a new kind needs no editor changes.
// - Numbers that matter for feel are named steps, not sliders. Geometry is
//   direct manipulation with snapping (hold Alt to skip it).
// - Checks run live; "Find a solution" proves the level can be beaten.
import { BOARD, BALL_R, GOAL_R, SIZE_MIN, SIZE_MAX, clamp, round1, wrapAngle } from './core.js';
import { KINDS, KIND_ORDER, blankLevel, normalize, lint, encodeLevel, slugify, goalStart, compact, shiftLevel } from './level.js';
import { drawWorld, restPoses, viewAt, handlesOf, toDesign, camView, COL } from './render.js';
import { PRESETS, TIMES, sceneOf } from './scenery.js';
import { dragRoute, loopProp, speedProp, routeActions, routeLength } from './pieces/common.js';
import { createGame } from './game.js';
import { rle } from './sim.js';
import { DEV, canEditOfficial, saveYours, saveOfficial, findYours } from './store.js';
import { api, ensurePlayer } from './net.js';

// snapping steps, chosen in the panel and remembered on this device
const SNAP_KEY = 'spinner.edSnap';
let GRID = 10;
let ANGLE_STEP = Math.PI / 12; // 0 = free angles
const DRAFT = 'spinner-draft';
// typical play areas in CSS px (the window less the top bar),
// measured from the play screen at these window sizes
const SCREEN_KEY = 'spinner.edScreen';
const SCREENS = {
  desktop: { w: 1440, h: 858, label: 'desktop', name: 'Desktop' },
  laptop: { w: 1280, h: 678, label: 'a small laptop', name: 'Small laptop' },
  phone: { w: 390, h: 802, label: 'a phone', name: 'Phone' },
  sideways: { w: 844, h: 348, label: 'a sideways phone', name: 'Phone sideways' },
};

const $ = (id) => document.getElementById(id);
const deep = (o) => JSON.parse(JSON.stringify(o));
// geometry only: renaming doesn't un-beat a level
// what counts as the same level for "beaten": name and scenery don't
const shapeHash = (l) => JSON.stringify({ ...compact(normalize(l)), name: '', scene: null });

// Undo history of whole-level snapshots. begin() is debounced so a drag or a
// burst of arrow-key nudges is one undo step.
class History {
  constructor(get, set) { this.get = get; this.set = set; this.past = []; this.future = []; this.timer = null; }
  begin() {
    if (!this.timer) {
      const snap = JSON.stringify(this.get());
      if (this.past.at(-1) !== snap) { this.past.push(snap); this.future = []; if (this.past.length > 80) this.past.shift(); }
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.timer = null), 450);
  }
  settle() { clearTimeout(this.timer); this.timer = null; }
  undo() { if (!this.past.length) return; this.settle(); this.future.push(JSON.stringify(this.get())); this.set(JSON.parse(this.past.pop())); }
  redo() { if (!this.future.length) return; this.settle(); this.past.push(JSON.stringify(this.get())); this.set(JSON.parse(this.future.pop())); }
}

// The goal is not a list piece but can be selected, moved and given a route.
const GOAL_KIND = {
  label: 'Goal',
  blurb: 'Roll the ball in here to win. On a route it travels like a block: D toward the D end.',
  props: [
    { key: '_moves', label: 'Moves', options: [{ key: false, label: 'Fixed' }, { key: true, label: 'On a route' }] },
  ],
};

export function createEditor({ R, canvas, testCanvas, stage, onOpen, onChange }) {
  const ctx = canvas.getContext('2d');
  let st = loadDraft();
  let sel = null; // {kind, i} | {kind:'ball'} | {kind:'goal'}
  // a group selection (2+ refs like sel), for moving, duplicating, mirroring or
  // deleting several pieces at once; sel is null while there is one
  let group = [];
  let tool = null; // kind key being placed
  let drag = null;
  let alt = false;
  let view = null, unit = 1;
  // the editor's own camera: centre + zoom (device px per design px). `fit`
  // means "show the whole level" and follows resizes until you pan or zoom.
  let cam = { cx: 0, cy: 0, scale: 1, fit: true };
  let spaceHeld = false;
  const pointers = new Map(); // touch pointers, for pinch zoom
  let pinch = null;
  let solveRun = null, worker = null;
  let testing = false;
  const hist = new History(() => st.level, (l) => { st.level = normalize(l); sel = null; group = []; changed(); });

  const tester = createGame(R, testCanvas, stage, { badge: $('edBadge') });

  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT));
      if (d?.level) return { level: normalize(d.level), source: d.source ?? { type: 'new' }, beaten: d.beaten ?? null, savedHash: d.savedHash ?? null };
    } catch {}
    return { level: blankLevel('My level'), source: { type: 'new' }, beaten: null, savedHash: null };
  }
  function persist() {
    try { localStorage.setItem(DRAFT, JSON.stringify(st)); } catch {}
  }

  const L = () => st.level;
  const kindOf = (s = sel) => (s && KINDS[s.kind]) || null;
  const item = (s = sel) => (!s ? null : s.kind === 'ball' || s.kind === 'goal' ? L()[s.kind] : L()[KINDS[s.kind].list][s.i]);
  const sameRef = (a, b) => a.kind === b.kind && a.i === b.i;
  const refs = () => (group.length ? group : sel ? [sel] : []);
  const isFixed = (r) => r.kind === 'ball' || r.kind === 'goal'; // the ball and goal move, but never copy or delete
  const setRefs = (rs) => { if (rs.length === 1) { sel = rs[0]; group = []; } else { sel = null; group = rs; } };
  // how far a piece reaches left and right, for mirroring
  function xsOf(r) {
    const o = item(r), k = kindOf(r);
    if (!k) return [o.x - 20, o.x + 20];
    return k.segments ? k.segments(o).flat().map((q) => q.x) : [o.x - (k.reach?.(o) ?? 30), o.x + (k.reach?.(o) ?? 30)];
  }
  function flipX(r, axis) {
    const o = item(r), k = kindOf(r);
    o.x = clamp(Math.round(2 * axis - o.x), 0, L().size.w);
    if (!k) return;
    if (k.mirror) k.mirror(o);
    else if ('angle' in o) o.angle = wrapAngle(-o.angle);
  }
  // copies of the selected pieces (not the ball or goal); returns their refs
  function copies(rs, each) {
    const out = [];
    for (const r of rs) {
      if (isFixed(r)) continue;
      const k = kindOf(r), c = deep(item(r));
      each(c);
      L()[k.list].push(c);
      out.push({ kind: r.kind, i: L()[k.list].length - 1 });
    }
    return out;
  }
  const isBeaten = () => !!st.beaten && st.beaten.hash === shapeHash(L());

  // snapping helpers handed to every kind's drag()
  const S = {
    get alt() { return alt; },
    v: (v) => (alt ? round1(v) : Math.round(v / GRID) * GRID),
    angle: (a) => (alt || !ANGLE_STEP ? a : Math.round(a / ANGLE_STEP) * ANGLE_STEP),
    len: (v) => clamp(alt ? round1(v) : Math.round(v / GRID) * GRID, 40, 3000),
    inBoard: (p) => ({ x: clamp(p.x, 0, L().size.w), y: clamp(p.y, 0, L().size.h) }),
  };

  function changed() {
    persist();
    refresh();
    onChange?.();
  }

  // ------------------------------------------------------------------------
  // panel

  const tools = $('edTools');
  KIND_ORDER.forEach((k, n) => {
    const b = document.createElement('button');
    b.dataset.tool = k.key;
    b.title = k.blurb;
    b.innerHTML = `<i style="background:${k.swatch}"></i><span>${k.label}</span>${n < 9 ? `<kbd>${n + 1}</kbd>` : ''}`;
    b.onclick = () => setTool(tool === k.key ? null : k.key);
    tools.append(b);
  });

  $('edName').oninput = (e) => { hist.begin(); L().name = e.target.value.slice(0, 45); persist(); refreshFile(); };
  // scenery: pick a place, or shuffle for another view of it
  $('edScene').replaceChildren(...PRESETS.map((p) => new Option(p.label, p.key)));
  $('edTime').replaceChildren(...TIMES.map((t) => new Option(t.label, t.key)));
  const setScene = (ch) => {
    hist.begin();
    const sc = { ...sceneOf(L()), ...ch };
    L().scene = sc.time === 'afternoon' ? { preset: sc.preset, seed: sc.seed } : sc;
    persist(); refreshFile(); refresh();
  };
  $('edScene').onchange = (e) => setScene({ preset: e.target.value });
  $('edTime').onchange = (e) => setScene({ time: e.target.value });
  $('edSceneShuffle').onclick = () => setScene({ seed: Math.floor(Math.random() * 2 ** 31) });
  $('edDup').onclick = () => duplicate();
  $('edMirrorCopy').onclick = () => mirrorCopy();
  $('edDel').onclick = () => remove();
  $('edSolve').onclick = () => findSolution();
  $('edWatchSolve').onclick = () => solveRun && startTest({ replay: { inputs: solveRun.inputs, label: 'Solver run' } });
  $('edSave').onclick = () => save();
  $('edPublish').onclick = () => publish();
  $('edShare').onclick = () => share();
  $('edOpen').onclick = () => onOpen();
  $('edNew').onclick = () => editor.loadLevel(blankLevel(''), { type: 'new' });
  $('edSaveOfficial').onclick = () => saveOff();
  $('edFit').onclick = () => fitCam();
  try { $('edScreen').value = localStorage.getItem(SCREEN_KEY) || ''; } catch {}
  const applySnap = () => {
    const a = +$('edSnapAngle').value, g = +$('edSnapGrid').value;
    ANGLE_STEP = a ? (a * Math.PI) / 180 : 0;
    GRID = g || 10;
  };
  try {
    const sv = JSON.parse(localStorage.getItem(SNAP_KEY) || '{}');
    if (sv.angle != null && $('edSnapAngle').querySelector(`option[value="${sv.angle}"]`)) $('edSnapAngle').value = String(sv.angle);
    if (sv.grid != null && $('edSnapGrid').querySelector(`option[value="${sv.grid}"]`)) $('edSnapGrid').value = String(sv.grid);
  } catch {}
  applySnap();
  for (const id of ['edSnapAngle', 'edSnapGrid']) {
    $(id).onchange = () => {
      applySnap();
      try { localStorage.setItem(SNAP_KEY, JSON.stringify({ angle: +$('edSnapAngle').value, grid: +$('edSnapGrid').value })); } catch {}
      $(id).blur(); // keep keyboard shortcuts working
    };
  }
  $('edScreen').onchange = (e) => { try { localStorage.setItem(SCREEN_KEY, e.target.value); } catch {} };
  $('edChecks').onclick = (e) => {
    const li = e.target.closest('li[data-ref]');
    if (!li) return;
    const ref = JSON.parse(li.dataset.ref);
    sel = ref.kind === 'ball' || ref.kind === 'goal' ? { kind: ref.kind } : ref;
    tool = null;
    refresh();
  };

  function setTool(k) {
    tool = k;
    if (k) sel = null; group = [];
    refresh();
  }

  // the selection panel is built from the kind's props/actions
  function buildSelPanel() {
    const o = item(), k = kindOf();
    const props = $('edProps');
    props.replaceChildren();
    const defs = sel.kind === 'goal'
      ? [...GOAL_KIND.props, ...(o.path ? [speedProp, loopProp] : [])]
      : (k?.props ?? []);
    for (const def of defs) {
      if (def.show && !def.show(o)) continue;
      const field = document.createElement('div');
      field.className = 'field';
      field.innerHTML = `<span class="flabel">${def.label}</span><div class="seg"></div>`;
      const seg = field.lastChild;
      const cur = def.key === '_moves' ? !!o.path : def.value ? def.value(o) : o[def.key];
      for (const opt of def.options) {
        const b = document.createElement('button');
        b.textContent = opt.label;
        b.classList.toggle('on', opt.key === cur);
        b.onclick = () => {
          hist.begin();
          if (def.key === '_moves') setGoalMoves(opt.key);
          else if (opt.clear) delete item()[def.key]; // the default is stored as no key
          else item()[def.key] = opt.key;
          changed();
        };
        seg.append(b);
      }
      props.append(field);
    }
    const acts = sel.kind === 'goal' ? (o.path ? routeActions : []) : (k?.actions ?? []);
    if (acts.length) {
      const row = document.createElement('div');
      row.className = 'row';
      for (const a of acts) {
        const b = document.createElement('button');
        b.className = 'small';
        b.textContent = a.label;
        b.disabled = !a.enabled(o);
        b.onclick = () => { hist.begin(); a.run(item()); changed(); };
        row.append(b);
      }
      props.append(row);
    }
  }
  function setGoalMoves(on) {
    const g = L().goal;
    if (on && !g.path) Object.assign(g, { path: [{ x: g.x > L().size.w - 180 ? -150 : 150, y: 0 }], start: 0, loop: false, speed: 'normal' });
    if (!on) { delete g.path; delete g.start; delete g.loop; delete g.speed; }
  }

  function refresh() {
    const o = item();
    if (sel && !o) sel = null;
    group = group.filter((r) => item(r));
    if (group.length === 1) { sel = group[0]; group = []; }
    if (sel) group = [];
    for (const b of tools.children) b.classList.toggle('on', b.dataset.tool === tool);
    $('undoBtn').disabled = !hist.past.length || testing;
    $('redoBtn').disabled = !hist.future.length || testing;
    $('testBtn').classList.toggle('on', testing);
    $('testBtnLbl').textContent = testing ? 'Edit' : 'Test';
    if (document.activeElement !== $('edName')) $('edName').value = L().name;
    $('edSize').textContent = `Boundary ${L().size.w} × ${L().size.h}`;
    { const sc = sceneOf(L()); $('edScene').value = sc.preset; $('edTime').value = sc.time; }

    const box = $('edSel');
    box.hidden = !sel && !group.length;
    if (group.length) {
      $('edSelTitle').textContent = `${group.length} selected`;
      $('edSelBlurb').textContent = 'Drag any of them to move them together. Ctrl+D duplicates, H mirrors, Shift+H adds a mirrored copy, Del deletes. Shift+click adds or removes one.';
      $('edProps').replaceChildren();
      $('edReadout').textContent = '';
      const some = group.some((r) => !isFixed(r));
      $('edDup').hidden = $('edDel').hidden = $('edMirrorCopy').hidden = !some;
    }
    if (sel) {
      const k = kindOf();
      $('edSelTitle').textContent = k ? `${k.label} ${sel.i + 1}` : sel.kind === 'ball' ? 'Ball' : 'Goal';
      $('edSelBlurb').textContent = k ? k.blurb : sel.kind === 'ball' ? 'Where the ball starts.' : GOAL_KIND.blurb;
      buildSelPanel();
      $('edDup').hidden = $('edDel').hidden = $('edMirrorCopy').hidden = !k;
      $('edReadout').textContent = readout(item(), k);
    }

    $('edBeaten').textContent = isBeaten()
      ? '✓ You have beaten this version.'
      : 'Not beaten yet. Test it (T) and win to prove it works.';
    $('edBeaten').classList.toggle('ok', isBeaten());

    const issues = lint(L());
    const ul = $('edChecks');
    ul.replaceChildren(
      ...issues.map((x) => {
        const li = document.createElement('li');
        li.className = x.sev;
        if (x.ref) li.dataset.ref = JSON.stringify(x.ref);
        li.innerHTML = '<span></span>';
        li.firstChild.textContent = x.msg;
        return li;
      }),
    );
    if (!issues.some((x) => x.sev !== 'note')) {
      const li = document.createElement('li');
      li.className = 'ok';
      li.textContent = 'No problems found.';
      ul.prepend(li);
    }
    if (solveRun && solveRun.hash !== shapeHash(L())) {
      solveRun = null;
      $('edSolveOut').textContent = '';
    }
    $('edWatchSolve').hidden = !solveRun;

    refreshFile();
  }

  function readout(o, k) {
    const deg = (a) => Math.round((wrapAngle(a) * 180) / Math.PI) + '°';
    const bits = [`x ${Math.round(o.x)}  y ${Math.round(o.y)}`];
    if (k) {
      if ('len' in o) bits.push(`length ${Math.round(o.len)}`);
      if ('angle' in o && !k.noAngle) bits.push(deg(o.angle));
      if (k.readout) bits.push(k.readout(o));
    } else if (o.path) bits.push(`route ${Math.round(routeLength(o))}`);
    return bits.join('  ·  ');
  }

  function refreshFile() {
    const s = st.source;
    const dirty = st.savedHash !== JSON.stringify(normalize(L()));
    const y = s.type === 'yours' ? findYours(s.id) : null;
    let text;
    if (s.type === 'official') text = `Official level #${s.number ?? '?'} (${s.slug})` + (canEditOfficial() ? '' : ': a copy, saving puts it in Your levels');
    else if (s.type === 'community') text = 'A copy of a community level';
    else if (y) text = 'One of your levels' + (y.published ? ' · published' : '');
    else text = 'New level';
    $('edSource').textContent = text + (dirty ? ' · unsaved changes' : ' · saved');
    $('edPublish').textContent = y?.published ? 'Update published level' : 'Publish to community';
    $('edPublish').disabled = !isBeaten();
    $('edPublish').title = isBeaten() ? 'Share it with everyone in Community' : 'Beat it in a test first';
    $('edDev').hidden = !canEditOfficial();
    if (canEditOfficial()) {
      const isOff = s.type === 'official', file = `${isOff ? s.slug : slugify(L().name || 'level')}.json`;
      const writes = DEV ? `Writes levels/${file}` : `Saves ${file} on the live site`;
      $('edSaveOfficial').textContent = isOff ? (DEV ? `Save levels/${s.slug}.json` : 'Save official level') : 'Add to the daily schedule';
      $('edDevNote').textContent = isOff
        ? `${writes}. Released levels change for everyone.`
        : `${writes} and adds it to the end of the schedule. Make it today's level from Archive.`;
    }
  }

  // ------------------------------------------------------------------------
  // editing actions

  function place(key, p) {
    hist.begin();
    const k = KINDS[key];
    const q = S.inBoard({ x: S.v(p.x), y: S.v(p.y) });
    const list = L()[k.list];
    list.push(k.norm(k.make(q.x, q.y)));
    sel = { kind: key, i: list.length - 1 };
    tool = null;
    changed();
  }
  function duplicate() {
    const rs = refs().filter((r) => !isFixed(r));
    if (!rs.length) return;
    hist.settle(); hist.begin(); // its own undo step, even right after another
    const { w, h } = L().size, down = rs.every((r) => item(r).y <= h - 60);
    setRefs(copies(rs, (c) => { c.x = clamp(c.x + 30, 0, w); c.y = clamp(c.y + (down ? 30 : -30), 0, h); }));
    changed();
  }
  // a mirror-image copy beside the selection, e.g. the other flipper of a pair:
  // reflected across a line just past its far end, so the two face each other
  function mirrorCopy() {
    const rs = refs().filter((r) => !isFixed(r));
    if (!rs.length) return;
    hist.settle(); hist.begin(); // its own undo step, even right after another
    const xs = rs.flatMap(xsOf), W = L().size.w, GAP = 20;
    let axis = Math.max(...xs) + GAP;
    if (rs.some((r) => 2 * axis - item(r).x > W)) axis = Math.min(...xs) - GAP; // no room on the right: the left
    const made = copies(rs, () => {});
    made.forEach((r) => flipX(r, axis));
    setRefs(made);
    changed();
  }
  function remove() {
    const rs = refs().filter((r) => !isFixed(r));
    if (!rs.length) return;
    hist.settle(); hist.begin(); // its own undo step, even right after another
    // highest index first, so earlier indices stay valid
    for (const r of [...rs].sort((a, b) => b.i - a.i)) L()[kindOf(r).list].splice(r.i, 1);
    sel = null; group = [];
    changed();
  }
  function turn(dir) {
    const o = item(), k = kindOf();
    if (!o || !k || !('angle' in o) || k.noAngle) return;
    hist.begin();
    const free = alt || !ANGLE_STEP, step = free ? Math.PI / 180 : ANGLE_STEP;
    o.angle = wrapAngle(free ? o.angle + dir * step : S.angle(o.angle) + dir * step);
    changed();
  }
  function mirror() {
    const rs = refs();
    if (!rs.length) return;
    hist.settle(); hist.begin(); // its own undo step, even right after another
    // one piece flips in place; a group flips around its middle
    const xs = rs.flatMap(xsOf), axis = rs.length > 1 ? (Math.min(...xs) + Math.max(...xs)) / 2 : item(rs[0]).x;
    rs.forEach((r) => flipX(r, axis));
    changed();
  }
  function nudge(dx, dy) {
    const rs = refs();
    if (!rs.length) return;
    hist.begin();
    moveBy(rs, dx, dy);
    changed();
  }
  // move pieces together, stopping at the boundary so none of them gets squashed against it
  function moveBy(rs, dx, dy, from = null) {
    const { w, h } = L().size, ps = from ?? rs.map((r) => ({ x: item(r).x, y: item(r).y }));
    dx = clamp(dx, -Math.min(...ps.map((p) => p.x)), w - Math.max(...ps.map((p) => p.x)));
    dy = clamp(dy, -Math.min(...ps.map((p) => p.y)), h - Math.max(...ps.map((p) => p.y)));
    rs.forEach((r, j) => { const o = item(r); o.x = ps[j].x + dx; o.y = ps[j].y + dy; });
  }

  function save() {
    const s = st.source;
    if (s.type === 'official' && canEditOfficial()) return saveOff();
    try {
      const keep = s.type === 'yours' && findYours(s.id);
      const id = saveYours(L(), keep ? s.id : null);
      st.source = { type: 'yours', id };
      st.savedHash = JSON.stringify(normalize(L()));
      fileMsg('Saved to Your levels.');
      changed();
    } catch (e) {
      fileMsg(e.message);
    }
  }
  async function publish() {
    if (!isBeaten()) return fileMsg('Beat it in a test first, so everyone knows it can be done.');
    const title = L().name.trim();
    if (title.length < 2) { $('edName').focus(); return fileMsg('Give it a name first.'); }
    if (lint(L()).some((x) => x.sev === 'error')) return fileMsg('Fix the errors in Checks first.');
    if (!(await ensurePlayer())) return fileMsg("Can't reach the server right now.");
    // publishing works from a saved copy in Your levels
    if (st.source.type !== 'yours' || !findYours(st.source.id)) save();
    const y = findYours(st.source.id);
    const wasPublished = !!y.published;
    try {
      const body = { title, level: compact(normalize(L())) };
      if (wasPublished) {
        await api(`/community/${y.published}`, { method: 'PUT', body });
        saveYours(L(), y.id);
      } else {
        const r = await api('/community', { method: 'POST', body });
        saveYours(L(), y.id, { published: r.id });
      }
      st.savedHash = JSON.stringify(normalize(L()));
      persist();
      fileMsg(wasPublished ? 'Published level updated.' : 'Published! It is now in Community.');
      refresh();
    } catch (e) {
      fileMsg('Could not publish: ' + e.message);
    }
  }
  async function saveOff() {
    const s = st.source;
    const worries = [];
    if (lint(L()).some((x) => x.sev === 'error')) worries.push('it has errors (see Checks)');
    if (!isBeaten()) worries.push("this version hasn't been beaten in a test");
    if (!L().name.trim()) worries.push('it has no name');
    if (worries.length && !confirm(`Save anyway? ${worries.join('; ')}.`)) return;
    try {
      const r = await saveOfficial(L(), s.type === 'official' ? s.slug : null, isBeaten() ? st.beaten.proof ?? null : null);
      st.source = { type: 'official', slug: r.slug, number: r.number };
      st.savedHash = JSON.stringify(normalize(L()));
      fileMsg(DEV ? `Wrote levels/${r.slug}.json (#${r.number})` : `Saved as official level #${r.number} (${r.slug}).`);
      changed();
    } catch (e) {
      fileMsg('Could not save: ' + e.message);
    }
  }
  async function share() {
    const url = `${location.origin}/#play=${encodeLevel(L())}`;
    try {
      await navigator.clipboard.writeText(url);
      fileMsg('Link copied. Anyone who opens it plays this level (nothing is recorded).');
    } catch {
      prompt('Copy this link:', url);
    }
  }
  let msgTimer = 0;
  function fileMsg(t) {
    $('edFileMsg').textContent = t;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => ($('edFileMsg').textContent = ''), 5000);
  }

  function findSolution() {
    worker?.terminate();
    const hash = shapeHash(L());
    solveRun = null;
    $('edSolve').disabled = true;
    $('edSolveOut').textContent = 'Searching…';
    worker = new Worker(new URL('./solver.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.progress) {
        const p = data.progress;
        $('edSolveOut').textContent = `Searching… pass ${p.pass}/${p.passes}, ${p.explored.toLocaleString()} runs tried`;
        return;
      }
      const r = data.done;
      $('edSolve').disabled = false;
      worker.terminate();
      worker = null;
      if (shapeHash(L()) !== hash) { $('edSolveOut').textContent = 'The level changed while searching. Try again.'; return; }
      if (r.found) {
        solveRun = { hash, inputs: r.inputs };
        const t = r.trivial;
        $('edSolveOut').textContent = t.includes('idle')
          ? 'Too easy: the ball rolls into the goal without any input.'
          : 'Beatable: the solver found a way through' + (t.length ? `, and simply ${t.join(' or ')} also wins.` : '.');
      } else {
        $('edSolveOut').textContent = `No solution found (${r.reason}, ${r.explored.toLocaleString()} runs). It may still be beatable: try it yourself.`;
      }
      refresh();
    };
    worker.postMessage({ level: deep(L()) });
  }

  // ------------------------------------------------------------------------
  // testing, in place

  function startTest(extra = {}) {
    if (testing) stopTest();
    testing = true;
    sel = null; group = []; tool = null; drag = null;
    document.body.classList.add('testing');
    $('edTestNote').textContent = '';
    const lvl = normalize(deep(L()));
    const hash = shapeHash(lvl);
    tester.load(lvl, {
      ...extra,
      onWin: ({ attempt, inputs }) => {
        // keep the winning run: it is the level's proof when saved to the schedule
        if (hash === shapeHash(L()) && inputs) { st.beaten = { hash, proof: rle(inputs) }; persist(); }
        $('edTestNote').textContent = `✓ Beaten on attempt ${attempt}. Esc to keep editing, or go again.`;
        tester.restart();
        refresh();
      },
      onStart: () => { $('edTestNote').textContent = ''; },
      onReplayEnd: (won) => { $('edTestNote').textContent = won ? 'The run reached the goal. Esc to keep editing.' : 'The run ended.'; },
    });
    refresh();
  }
  function stopTest() {
    if (!testing) return;
    testing = false;
    tester.leave();
    document.body.classList.remove('testing');
    $('edBadge').hidden = true;
    $('edTestNote').textContent = '';
    refresh();
  }

  // ------------------------------------------------------------------------
  // pointer

  function pointerPos(e) {
    const rc = canvas.getBoundingClientRect();
    const r = canvas.width / rc.width;
    return toDesign(view, (e.clientX - rc.left) * r, (e.clientY - rc.top) * r);
  }

  const HIT_ORDER = [...KIND_ORDER].sort((a, b) => b.layer - a.layer); // topmost first
  // every piece, plus the ball and goal
  function allRefs() {
    const out = [{ kind: 'ball' }, { kind: 'goal' }];
    for (const k of KIND_ORDER) L()[k.list].forEach((_, i) => out.push({ kind: k.key, i }));
    return out;
  }
  function hitPiece(p, slop) {
    if (Math.hypot(p.x - L().ball.x, p.y - L().ball.y) < BALL_R + slop) return { kind: 'ball' };
    for (const k of HIT_ORDER) {
      const list = L()[k.list];
      for (let i = list.length - 1; i >= 0; i--) if (k.hit(list[i], p, slop)) return { kind: k.key, i };
    }
    const g = goalStart(L());
    if (Math.hypot(p.x - g.x, p.y - g.y) < GOAL_R + slop) return { kind: 'goal' };
    return null;
  }

  // ------------------------------------------------------------------------
  // the boundary: white tabs on each edge and the bottom-right corner. Dragging
  // the right or bottom edge just resizes; dragging the left or top edge moves
  // everything so the origin stays at the top-left corner.

  function boundHandles() {
    const { w, h } = L().size;
    return [
      { side: 'l', x: 0, y: h / 2, cur: 'ew' }, { side: 'r', x: w, y: h / 2, cur: 'ew' },
      { side: 't', x: w / 2, y: 0, cur: 'ns' }, { side: 'b', x: w / 2, y: h, cur: 'ns' },
      { side: 'rb', x: w, y: h, cur: 'nwse' },
    ];
  }
  const snapB = (v) => (alt ? Math.round(v) : Math.round(v / 50) * 50);
  function dragBound(side, p) {
    const sz = L().size;
    if (side.includes('r')) sz.w = clamp(Math.round(snapB(p.x) / 10) * 10, SIZE_MIN.w, SIZE_MAX.w);
    if (side.includes('b')) sz.h = clamp(Math.round(snapB(p.y) / 10) * 10, SIZE_MIN.h, SIZE_MAX.h);
    if (side === 'l' || side === 't') {
      const horiz = side === 'l';
      const edge = Math.round(snapB(horiz ? p.x : p.y) / 10) * 10; // where the edge goes, in current coordinates
      const cur = horiz ? sz.w : sz.h;
      const d = clamp(-edge, (horiz ? SIZE_MIN.w : SIZE_MIN.h) - cur, (horiz ? SIZE_MAX.w : SIZE_MAX.h) - cur);
      if (!d) return;
      shiftLevel(L(), horiz ? d : 0, horiz ? 0 : d);
      if (horiz) sz.w += d; else sz.h += d;
      // keep the picture still on screen while the coordinates move under it
      if (horiz) cam.cx += d; else cam.cy += d;
      if (view) view = viewAt(canvas.width, canvas.height, cam.cx, cam.cy, cam.scale);
    }
  }
  // What play shows first: the play camera's own framing (render.js camView,
  // the same function play uses) on a typical screen, centred on the ball's
  // start. If the outline holds the whole level, the camera never moves.
  function screenFrame() {
    const key = $('edScreen').value, scr = SCREENS[key];
    if (!scr) { $('edScreenNote').textContent = ''; return null; }
    const lvl = L(), size = lvl.size;
    const v = camView(scr.w, scr.h, { x: lvl.ball.x, y: lvl.ball.y }, 1, size);
    $('edScreenNote').textContent = v.cropped
      ? `On ${scr.label} the camera follows the ball: the level is bigger than the screen at play zoom.`
      : `On ${scr.label} the whole level is on screen; the camera won't move.`;
    return { ...v, label: scr.name };
  }
  function drawScreenFrame() {
    const f = screenFrame();
    if (!f) return;
    const u = unit;
    ctx.save();
    ctx.setTransform(view.scale, 0, 0, view.scale, -view.left * view.scale, -view.top * view.scale);
    // dim what that screen won't show at the start
    ctx.fillStyle = 'rgba(41,30,27,0.16)';
    ctx.beginPath();
    ctx.rect(view.left - 1e4, view.top - 1e4, 3e4, 3e4);
    ctx.rect(f.left, f.top, f.spanX, f.spanY);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#315f87';
    ctx.lineWidth = 2 * u;
    ctx.setLineDash([10 * u, 6 * u]);
    ctx.strokeRect(f.left, f.top, f.spanX, f.spanY);
    ctx.setLineDash([]);
    ctx.font = `600 ${12 * u}px system-ui`;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#315f87';
    ctx.fillText(f.label + (f.cropped ? ' · follows the ball' : ' · whole level fits'), f.left + 8 * u, f.top + 18 * u);
    ctx.restore();
  }
  function drawBoundary() {
    const { w, h } = L().size, u = unit;
    ctx.save();
    ctx.setTransform(view.scale, 0, 0, view.scale, -view.left * view.scale, -view.top * view.scale);
    ctx.strokeStyle = 'rgba(59,46,38,.35)';
    ctx.setLineDash([8 * u, 8 * u]);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeRect(0, 0, w, h);
    ctx.setLineDash([]);
    for (const b of boundHandles()) {
      const long = 26 * u, short = 8 * u;
      const [bw, bh] = b.side === 'l' || b.side === 'r' ? [short, long] : b.side === 'rb' ? [short * 1.6, short * 1.6] : [long, short];
      ctx.fillStyle = COL.hub;
      ctx.beginPath();
      ctx.roundRect(b.x - bw / 2, b.y - bh / 2, bw, bh, 3 * u);
      ctx.fill();
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2 * u;
      ctx.stroke();
    }
    ctx.font = `600 ${12 * u}px system-ui`;
    ctx.fillStyle = 'rgba(59,46,38,.6)';
    ctx.textAlign = 'right';
    ctx.fillText(`${w} × ${h}`, w - 14 * u, h + 22 * u);
    ctx.restore();
  }

  // ------------------------------------------------------------------------
  // camera: fit, zoom about a point, pan

  function fitScale(w, h) {
    const { w: lw, h: lh } = L().size, pad = 50;
    return Math.min(w / (lw + pad * 2), h / (lh + pad * 2));
  }
  function fitCam() {
    cam = { cx: L().size.w / 2, cy: L().size.h / 2, scale: cam.scale, fit: true };
    if (canvas.width) cam.scale = fitScale(canvas.width, canvas.height);
  }
  function zoomAt(sx, sy, factor) {
    if (!view) return;
    const r = Math.min(devicePixelRatio || 1, 2);
    const lo = Math.min(fitScale(canvas.width, canvas.height) * 0.5, 0.2 * r), hi = 4 * r;
    const ns = clamp(cam.scale * factor, lo, hi);
    const p = toDesign(view, sx, sy);
    // keep the design point under the cursor where it is
    cam.cx = p.x - (sx - canvas.width / 2) / ns;
    cam.cy = p.y - (sy - canvas.height / 2) / ns;
    cam.scale = ns;
    cam.fit = false;
  }
  const devXY = (e) => {
    const rc = canvas.getBoundingClientRect(), r = canvas.width / rc.width;
    return [(e.clientX - rc.left) * r, (e.clientY - rc.top) * r];
  };
  canvas.addEventListener('wheel', (e) => {
    if (testing) return;
    e.preventDefault();
    const [sx, sy] = devXY(e);
    // trackpads: pinch arrives as ctrl+wheel, two-finger scroll as plain wheel
    if (e.ctrlKey || e.deltaMode === 1 || Math.abs(e.deltaY) >= 40 && !e.deltaX) zoomAt(sx, sy, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    else { cam.cx += e.deltaX / cam.scale; cam.cy += e.deltaY / cam.scale; cam.fit = false; }
  }, { passive: false });

  canvas.addEventListener('pointerdown', (e) => {
    if (testing) return;
    if (e.pointerType === 'touch') {
      pointers.set(e.pointerId, devXY(e));
      if (pointers.size === 2) {
        // second finger: pinch. Whatever the first finger was doing stops.
        if (drag?.started) hist.settle();
        drag = null;
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
        return;
      }
    }
    if (drag || pinch) return;
    alt = e.altKey;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    const [sx, sy] = devXY(e);
    // middle button or Space + drag always pans
    if (e.button === 1 || (e.button === 0 && spaceHeld)) { drag = { id: e.pointerId, pan: true, sx, sy, cx: cam.cx, cy: cam.cy, moved: true }; return; }
    if (e.button > 0) return;
    const p = pointerPos(e);
    const slop = (e.pointerType === 'touch' ? 14 : 6) * unit;
    if (tool) { place(tool, p); return; }
    if (e.shiftKey) {
      // Shift+click adds or removes a piece; Shift+drag on empty space draws a box around pieces
      const hit = hitPiece(p, slop);
      if (hit) {
        const cur = refs();
        setRefs(cur.some((r) => sameRef(r, hit)) ? cur.filter((r) => !sameRef(r, hit)) : [...cur, hit]);
        refresh();
      } else drag = { id: e.pointerId, box: true, x0: p.x, y0: p.y, x1: p.x, y1: p.y, base: refs() };
      return;
    }
    const grab = (e.pointerType === 'touch' ? 22 : 13) * unit;
    const h = handlesOf(L(), sel).find((h) => Math.hypot(h.x - p.x, h.y - p.y) < grab);
    if (h) { drag = { id: e.pointerId, handle: h, started: false }; return; }
    const hit = hitPiece(p, slop);
    if (hit && group.some((r) => sameRef(r, hit))) {
      // grabbing one of a group moves them all; the grabbed one snaps, the rest keep their spacing
      const o = item(hit);
      drag = { id: e.pointerId, group: group.slice(), hit, from: group.map((r) => ({ x: item(r).x, y: item(r).y })), ox: o.x, oy: o.y, dx: o.x - p.x, dy: o.y - p.y, started: false };
      return;
    }
    if (hit) {
      sel = hit; group = [];
      const o = item();
      drag = { id: e.pointerId, move: true, dx: o.x - p.x, dy: o.y - p.y, started: false };
      refresh();
      return;
    }
    const b = boundHandles().find((b) => Math.hypot(b.x - p.x, b.y - p.y) < grab * 1.3);
    // resizing under a view that refits itself would chase the pointer, so the view holds still
    if (b) { drag = { id: e.pointerId, bound: b.side, started: false }; cam.fit = false; return; }
    // empty space: pan; a click without moving deselects
    drag = { id: e.pointerId, pan: true, sx, sy, cx: cam.cx, cy: cam.cy, moved: false };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (testing || !view) return;
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, devXY(e));
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      cam.cx -= (mx - pinch.mx) / cam.scale;
      cam.cy -= (my - pinch.my) / cam.scale;
      cam.fit = false;
      view = viewAt(canvas.width, canvas.height, cam.cx, cam.cy, cam.scale);
      zoomAt(mx, my, d / pinch.d);
      pinch = { d, mx, my };
      return;
    }
    const p = pointerPos(e);
    if (!drag || drag.id !== e.pointerId) {
      if (tool) canvas.className = 'place';
      else if (spaceHeld) canvas.className = 'pan';
      else {
        const grab = 13 * unit;
        const over = handlesOf(L(), sel).some((h) => Math.hypot(h.x - p.x, h.y - p.y) < grab) || hitPiece(p, 6 * unit);
        const b = !over && boundHandles().find((b) => Math.hypot(b.x - p.x, b.y - p.y) < grab * 1.3);
        canvas.className = over ? 'grab' : b ? b.cur : '';
      }
      return;
    }
    alt = e.altKey;
    if (drag.pan) {
      const [sx, sy] = devXY(e);
      if (!drag.moved && Math.hypot(sx - drag.sx, sy - drag.sy) > 6) drag.moved = true;
      if (drag.moved) {
        cam.cx = drag.cx - (sx - drag.sx) / cam.scale;
        cam.cy = drag.cy - (sy - drag.sy) / cam.scale;
        cam.fit = false;
        canvas.className = 'pan';
      }
      return;
    }
    if (drag.box) {
      drag.x1 = p.x; drag.y1 = p.y;
      const [x0, x1] = [Math.min(drag.x0, p.x), Math.max(drag.x0, p.x)], [y0, y1] = [Math.min(drag.y0, p.y), Math.max(drag.y0, p.y)];
      const inside = allRefs().filter((r) => { const o = item(r); return o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1; });
      setRefs([...drag.base, ...inside.filter((r) => !drag.base.some((b) => sameRef(b, r)))]);
      refresh();
      return;
    }
    if (!drag.started) { hist.begin(); drag.started = true; }
    if (drag.group) {
      canvas.className = 'grabbing';
      moveBy(drag.group, S.v(p.x + drag.dx) - drag.ox, S.v(p.y + drag.dy) - drag.oy, drag.from);
      persist();
      refresh();
      return;
    }
    if (drag.bound) {
      dragBound(drag.bound, p);
      persist();
      refresh();
      return;
    }
    canvas.className = 'grabbing';
    const o = item();
    if (drag.move) {
      const q = S.inBoard({ x: S.v(p.x + drag.dx), y: S.v(p.y + drag.dy) });
      o.x = q.x; o.y = q.y;
    } else if (sel.kind === 'goal') dragRoute(o, drag.handle, p, S);
    else kindOf().drag(o, drag.handle, p, S);
    persist();
    refresh();
  });

  const endDrag = (e) => {
    pointers.delete(e.pointerId);
    if (pinch && pointers.size < 2) { pinch = null; return; }
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.box) { drag = null; refresh(); return; }
    // a click on one of a group, without dragging, picks just that one
    if (drag.group && !drag.started && e.type === 'pointerup') { sel = drag.hit; group = []; drag = null; refresh(); return; }
    if (drag.pan) {
      if (!drag.moved && e.type === 'pointerup') { sel = null; group = []; refresh(); }
      drag = null;
      canvas.className = '';
      return;
    }
    drag = null; hist.settle(); canvas.className = ''; onChange?.();
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(ev, endDrag);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ------------------------------------------------------------------------

  const editor = {
    get level() { return L(); },
    get source() { return st.source; },
    get testing() { return testing; },
    setMarble(spec) { tester.setMarble(spec); },
    open() { refresh(); },
    close() { stopTest(); },
    // explicit load (Open… / New / "Edit" from somewhere): replaces the draft,
    // but as an undoable step so nothing is ever lost by a misclick
    loadLevel(level, source) {
      stopTest();
      hist.begin();
      hist.settle();
      st = { level: normalize(level), source, beaten: null, savedHash: source.type === 'new' ? null : JSON.stringify(normalize(level)) };
      sel = null; group = []; tool = null; solveRun = null;
      $('edSolveOut').textContent = '';
      fitCam();
      changed();
    },
    undo() { if (!testing) { hist.undo(); refresh(); } },
    redo() { if (!testing) { hist.redo(); refresh(); } },
    toggleTest() { testing ? stopTest() : startTest(); },

    keydown(e) {
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      alt = e.altKey;
      if (testing) {
        if (k === 'escape' || k === 't') { e.preventDefault(); stopTest(); return true; }
        if (k === 'r' && !mod) { tester.restart(); $('edTestNote').textContent = ''; return true; }
        if (k === ' ') e.preventDefault();
        return tester.key(e, true);
      }
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? editor.redo() : editor.undo(); return true; }
      if (mod && k === 'y') { e.preventDefault(); editor.redo(); return true; }
      if (mod && k === 'd') { e.preventDefault(); duplicate(); return true; }
      if (mod && k === 'a') { e.preventDefault(); tool = null; setRefs(allRefs()); refresh(); return true; }
      if (mod && k === 's') { e.preventDefault(); save(); return true; }
      if (mod) return false;
      if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); return true; }
      if (k === 'escape') { tool = null; sel = null; group = []; refresh(); return true; }
      if (k === ' ') { e.preventDefault(); spaceHeld = true; canvas.className = 'pan'; return true; }
      if (k === 'f') { fitCam(); return true; }
      if (k === '=' || k === '+' || k === '-') { zoomAt(canvas.width / 2, canvas.height / 2, k === '-' ? 1 / 1.25 : 1.25); return true; }
      if (k === 't') { startTest(); return true; }
      if (k === 'a') { if (!group.length) turn(-1); return true; }
      if (k === 'd') { if (!group.length) turn(1); return true; }
      if (k === 'h') { e.shiftKey ? mirrorCopy() : mirror(); return true; }
      if (k >= '1' && k <= '9' && KIND_ORDER[+k - 1]) { setTool(KIND_ORDER[+k - 1].key); return true; }
      const step = e.shiftKey ? 10 : 1;
      const arrows = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
      if (arrows[k] && refs().length) { e.preventDefault(); nudge(...arrows[k]); return true; }
      return false;
    },
    keyup(e) {
      alt = e.altKey;
      if (e.key === ' ') { spaceHeld = false; if (canvas.className === 'pan') canvas.className = ''; }
      if (testing) tester.key(e, false);
    },

    frame(dt) {
      if (testing) { tester.frame(dt); return; }
      const r = Math.min(devicePixelRatio || 1, 2);
      const w = Math.round(canvas.clientWidth * r), h = Math.round(canvas.clientHeight * r);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (cam.fit) { cam.cx = L().size.w / 2; cam.cy = L().size.h / 2; cam.scale = fitScale(w, h); }
      view = viewAt(w, h, cam.cx, cam.cy, cam.scale);
      unit = r / view.scale;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawWorld(ctx, L(), restPoses(L()), view, { editor: true, sel, group, unit, snapGrid: alt ? 0 : GRID, t: performance.now() / 1000 });
      if (drag?.box) {
        ctx.save();
        ctx.setTransform(view.scale, 0, 0, view.scale, -view.left * view.scale, -view.top * view.scale);
        ctx.fillStyle = 'rgba(70,102,143,.08)';
        ctx.strokeStyle = 'rgba(70,102,143,.7)';
        ctx.lineWidth = 1.5 * unit;
        ctx.setLineDash([6 * unit, 4 * unit]);
        const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1), w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
      drawBoundary();
      drawScreenFrame();
    },
  };
  return editor;
}
