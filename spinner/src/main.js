// Entry: the app shell (one app bar over swappable views, tabs for the five
// sections), routing, the level lists, the end card, keyboard routing and the
// frame loop. Rules live in sim.js + pieces/, play in game.js, building in
// editor.js, the server in net.js.
//
// Routes (hash based, so Back works and links can be shared):
//   #today  #archive  #community  #you  #make
//   #play/o/<slug>   an official level       (attempts + stars recorded)
//   #play/c/<id>     a community level       (attempts recorded, hearts)
//   #c/<code>        a challenge: someone's winning attempt on a level
//   #play=<data>     a level carried inside the link (nothing recorded)
import '@fontsource-variable/fraunces/wght.css';
import '@fontsource-variable/fraunces/wght-italic.css';
import '@fontsource-variable/source-sans-3/index.css';
import R from '@dimforge/rapier2d-compat';
import { initDecor, brandLeaf, restingLeaves } from './decor.js';
import { normalize, decodeLevel } from './level.js';
import { createGame, cycleZoom, onZoom, zoomStep } from './game.js';
import { createEditor } from './editor.js';
import { drawThumb } from './render.js';
import { icon } from './icons.js';
import { isMuted, setMuted, unlockAudio, sfx } from './sfx.js';
import { DEV, canEditOfficial, setAdmin, yours, onStoreChange, deleteYours, moveOfficial, makeToday, unschedule } from './store.js';
import { api, ensurePlayer, player, onMe, logAttempt, updateMe } from './net.js';
import { rle, unrle } from './sim.js';
import { marbleDesign, marbleThumb, rarityOf, rarityRank, RARITIES, SWATCHES, slotsUsed, CONKER_NAME } from './marbles.js';

await R.init();
const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const starsText = (n, of = 3) => '★'.repeat(n) + '☆'.repeat(Math.max(0, of - n));
const starsHtml = (n) => '★'.repeat(n) + `<span class="off">${'★'.repeat(3 - n)}</span>`;
// stars drawn as stars: gold with an ochre edge and a lit upper left; empty
// ones are just an outline. One accessible label for the set.
const STAR_D = 'M12 2.4l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.2l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z';
const starSvg = (on) => `<svg class="st ${on ? 'on' : 'off'}" viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_D}"/>${on ? '<path class="lit" d="M12 2.4l2.9 6.1 6.6.8-4.9 4.6L12 12z"/>' : ''}</svg>`;
const starRow = (n, of = 3) => `<span class="starRow${n >= of ? ' full' : ''}" role="img" aria-label="${n} of ${of} stars">${Array.from({ length: of }, (_, i) => starSvg(i < n)).join('')}</span>`;
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const coarse = matchMedia('(pointer: coarse)').matches;

// ---------------------------------------------------------------------------
// data from the server

const data = {
  official: [], // [{number, slug, date, released, level, progress}]
  today: null, // New York date string
  nextReset: null,
  loaded: false,
  offline: false,
};
const todays = () => [...data.official].reverse().find((e) => e.released) ?? null;
const officialBySlug = (slug) => data.official.find((e) => e.slug === slug);

async function loadOfficial() {
  try {
    const r = await api('/official');
    data.official = r.levels.map((e) => ({ ...e, level: normalize(e.level) }));
    data.today = r.today;
    data.nextReset = r.next_reset;
    data.offline = false;
  } catch {
    data.offline = true;
  }
  data.loaded = true;
}
// patch the cached progress after a result, so lists are right without a refetch
function patchProgress(ref, r, n) {
  if (!ref?.startsWith('o:')) return;
  const e = officialBySlug(ref.slice(2));
  if (!e) return;
  const p = (e.progress ??= { stars: 0, wins: 0, best_attempts: null, today: null });
  p.today = { attempts: Math.max(n, p.today?.attempts ?? 0), won_at: r?.won_at ?? p.today?.won_at ?? null, stars: r?.day_stars ?? p.today?.stars ?? 0 };
  if (r?.stars != null) p.stars = r.stars;
  if (r?.outcome === 'won') {
    p.wins++;
    if (r.first_win_today) p.best_attempts = Math.min(p.best_attempts ?? Infinity, r.n);
  }
}

// ---------------------------------------------------------------------------
// shell

const TABS = [['today', 'Today'], ['archive', 'Archive'], ['community', 'Community'], ['make', 'Make'], ['you', 'You']];
for (const nav of [$('tabs'), $('tabbar')])
  for (const [k, label] of TABS) {
    const a = el('a', '', label);
    a.href = '#' + k;
    a.dataset.tab = k;
    nav.append(a);
  }

$('barBack').innerHTML = icon('back');
$('restartBtn').innerHTML = icon('restart');
$('zoomIcon').innerHTML = icon('zoom');
const paintZoom = (z) => { $('zoomLbl').textContent = z.label; $('zoomBtn').setAttribute('aria-label', `Camera: ${z.label} (Z)`); };
paintZoom(zoomStep());
onZoom(paintZoom);
$('zoomBtn').onclick = () => cycleZoom();
$('undoBtn').innerHTML = icon('undo');
$('redoBtn').innerHTML = icon('redo');
$('testBtnIcon').innerHTML = icon('play');
const paintMute = () => {
  $('muteBtn').innerHTML = icon(isMuted() ? 'mute' : 'sound');
  $('muteBtn').setAttribute('aria-label', isMuted() ? 'Sound off' : 'Sound on');
};
paintMute();
$('muteBtn').onclick = () => { setMuted(!isMuted()); unlockAudio(); paintMute(); };

function paintTotals(me = player()) {
  $('starTotal').innerHTML = `${starSvg(true)}<span>${me?.stars ?? 0}</span>`;
  $('starTotal').setAttribute('aria-label', `${me?.stars ?? 0} stars`);
  $('heartTotal').textContent = `♥ ${me?.hearts ?? 0}`;
  $('heartTotal').hidden = !(me?.hearts > 0);
}
onMe(paintTotals);
paintTotals();
// your marble rolls in play and in editor tests
const useMarble = (me = player()) => { game.setMarble(me?.marble ?? null); editor.setMarble(me?.marble ?? null); };
onMe(useMarble);
// a small marble icon, for names (community cards, challenge banners)
function miniMarble(spec, title) {
  const cv = el('canvas', 'mini');
  cv.title = title ?? (spec ? marbleDesign(spec).name : CONKER_NAME);
  requestAnimationFrame(() => marbleThumb(cv, spec, 16));
  return cv;
}

let view = 'today';
function setView(v, label = '', sub = '') {
  if (view === 'play' && v !== 'play') leavePlay();
  if (view === 'edit' && v !== 'edit') editor.close();
  view = v;
  document.body.dataset.view = v;
  $('barLabel').textContent = label;
  $('barSub').textContent = sub;
  const tab = v === 'edit' ? 'make' : v;
  for (const a of document.querySelectorAll('[data-tab]')) a.classList.toggle('on', a.dataset.tab === tab);
  game.clearInput();
}

// Back from play: to wherever the level was opened from
let playFrom = '#today';
$('barBack').onclick = () => back();
function back() {
  if (view === 'play') location.hash = playFrom;
}

// ---------------------------------------------------------------------------
// router

async function route() {
  // challenge links arrive as ?c=<code>; turn them into a route
  const q = new URLSearchParams(location.search);
  if (q.get('c')) history.replaceState(null, '', location.pathname + '#c/' + q.get('c'));
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('play=')) {
    const lvl = decodeLevel(h.slice(5));
    if (lvl) return play({ type: 'shared', level: lvl, name: lvl.name });
  }
  const m = h.match(/^play\/(o|c)\/([\w-]+)$/);
  if (m) return m[1] === 'o' ? playOfficial(m[2]) : playCommunity(m[2]);
  const c = h.match(/^c\/(\w+)$/);
  if (c) return playChallenge(c[1]);
  const v = ['archive', 'community', 'you', 'make'].includes(h) ? h : 'today';
  if (v !== 'you') picking = false;
  if (v === 'make') return openEditor();
  if (v === 'archive') return showArchive();
  if (v === 'community') return showCommunity();
  if (v === 'you') return showYou();
  return showToday();
}
window.addEventListener('hashchange', route);


// ---------------------------------------------------------------------------
// thumbnails: drawn when they scroll into view

// drawn a few per frame (each paints its landscape once), so a page of them
// never holds up scrolling or input
const thumbQueue = [];
let thumbRaf = 0;
function pumpThumbs() {
  thumbRaf = 0;
  const until = performance.now() + 10;
  while (thumbQueue.length && performance.now() < until) {
    const c = thumbQueue.shift();
    if (c.isConnected) drawThumb(c, c._level);
  }
  if (thumbQueue.length) thumbRaf = requestAnimationFrame(pumpThumbs);
}
const thumbIO = new IntersectionObserver((entries) => {
  for (const en of entries)
    if (en.isIntersecting) {
      thumbIO.unobserve(en.target);
      thumbQueue.push(en.target);
    }
  if (thumbQueue.length && !thumbRaf) thumbRaf = requestAnimationFrame(pumpThumbs);
}, { rootMargin: '200px' });
function thumb(canvas, level) {
  canvas._level = level;
  thumbIO.observe(canvas);
}
function button(label, fn, cls = '') {
  const b = el('button', cls, label);
  b.onclick = (ev) => { ev.stopPropagation(); fn(b); };
  return b;
}

// ---------------------------------------------------------------------------
// TODAY

let resetTimer = 0;
async function showToday() {
  setView('today');
  if (!data.loaded) await loadOfficial();
  if (view !== 'today') return;
  const e = todays();
  $('offline').hidden = !data.offline;
  if (!e) {
    $('todayKicker').textContent = '';
    $('todayName').textContent = data.offline ? 'Offline' : 'No level yet';
    $('todayStatus').textContent = data.offline ? "Can't reach the server." : 'Check back soon.';
    $('todayPlay').hidden = true;
    $('catchup').hidden = true;
    return;
  }
  $('todayPlay').hidden = false;
  const date = new Date(e.date + 'T12:00:00');
  $('todayKicker').textContent = `Spinner #${e.number} · ${date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}`;
  $('todayName').textContent = e.level.name || 'Untitled';
  const p = e.progress, t = p?.today;
  $('todayMark').innerHTML = p?.stars ? starRow(p.stars) : '';
  let status;
  if (t?.won_at) status = `${starsText(t.stars)}  Beaten on your ${ord(t.won_at)} attempt today.`;
  else if (t?.attempts) status = `${t.attempts} attempt${t.attempts > 1 ? 's' : ''} so far today. A win now is worth ${starsText(t.attempts + 1 <= 5 ? 2 : 1)}.`;
  else status = 'Not played yet. Win on your first attempt for ★★★.';
  $('todayStatus').textContent = status;
  $('todayPlay').textContent = t?.won_at ? 'Play again' : t?.attempts ? 'Keep going' : 'Play';
  const c = $('todayCard').querySelector('canvas');
  requestAnimationFrame(() => drawThumb(c, e.level));
  $('todayCard').onclick = $('todayPlay').onclick = () => (location.hash = `#play/o/${e.slug}`);

  // catch up: earlier levels without 3 stars
  const behind = data.official.filter((x) => x.released && x !== e && (x.progress?.stars ?? 0) < 3);
  const unbeaten = behind.filter((x) => !(x.progress?.stars > 0));
  $('catchup').hidden = !behind.length;
  if (behind.length) {
    $('catchupSub').textContent = unbeaten.length
      ? `${unbeaten.length} earlier level${unbeaten.length > 1 ? 's' : ''} not beaten yet`
      : `${behind.length} earlier level${behind.length > 1 ? 's' : ''} under ★★★`;
    $('catchupBtn').onclick = () => { const n = nextCatchUp(); if (n) location.hash = `#play/o/${n.slug}`; };
  }
  paintReset();
  clearInterval(resetTimer);
  resetTimer = setInterval(paintReset, 20000);
}
function paintReset() {
  if (!data.nextReset) return;
  const ms = Date.parse(data.nextReset) - Date.now();
  if (ms <= 0) { data.loaded = false; if (view === 'today') showToday(); return; }
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  $('todayReset').textContent = `Next level in ${h ? `${h} h ` : ''}${m} min. Attempt counts reset then.`;
}
// oldest unbeaten first, then oldest under 3 stars, then today's if not won today
function nextCatchUp(exceptSlug) {
  const t = todays();
  const rel = data.official.filter((x) => x.released && x.slug !== exceptSlug && x !== t);
  return rel.find((x) => !(x.progress?.stars > 0))
    ?? rel.find((x) => (x.progress?.stars ?? 0) < 3)
    ?? (t && t.slug !== exceptSlug && !t.progress?.today?.won_at ? t : null);
}

// ---------------------------------------------------------------------------
// ARCHIVE

let archiveFilter = 'all';
for (const b of $('archiveFilter').children)
  b.onclick = () => { archiveFilter = b.dataset.f; showArchive(); };

async function showArchive() {
  setView('archive');
  if (!data.loaded) await loadOfficial();
  if (view !== 'archive') return;
  for (const b of $('archiveFilter').children) b.classList.toggle('on', b.dataset.f === archiveFilter);
  const grid = $('archiveGrid');
  grid.replaceChildren();
  let list = [...data.official].reverse();
  if (archiveFilter === 'todo') list = list.filter((e) => e.released && !(e.progress?.stars > 0));
  if (archiveFilter === 'improve') list = list.filter((e) => e.released && (e.progress?.stars ?? 0) < 3);
  const released = data.official.filter((e) => e.released);
  const got = released.reduce((s, e) => s + (e.progress?.stars ?? 0), 0);
  $('archiveNote').innerHTML = data.offline
    ? "Can't reach the server."
    : `<b>${released.length}</b> level${released.length === 1 ? '' : 's'} · ${starSvg(true)} <b>${got}</b> of ${released.length * 3} stars`;
  $('archiveDev').hidden = !canEditOfficial() || data.offline;
  $('archiveDev').textContent = DEV ? 'Dev server: upcoming levels are shown too, with Edit and ordering.' : 'Admin: upcoming levels are shown too (only to you), with Edit, ordering and Make today’s.';
  if (!list.length) grid.append(el('p', 'empty', archiveFilter === 'all' ? 'No levels yet.' : 'Nothing here. Nice.'));
  for (const e of list) {
    const card = el('div', 'lv' + (e.released ? '' : ' upcoming') + (e.progress?.stars >= 3 ? ' perfect' : ''));
    const btn = el('button', 'lv');
    btn.style.cssText = 'border:0;border-radius:0;background:none;';
    const cv = el('canvas');
    btn.append(cv);
    const p = e.progress, t = p?.today;
    const sub = !e.released ? `Upcoming · ${e.date}`
      : t?.won_at ? `Today: beaten on attempt ${t.won_at}`
      : t?.attempts ? `Today: ${t.attempts} attempt${t.attempts > 1 ? 's' : ''}`
      : p?.wins ? `Best: won on attempt ${p.best_attempts}` : e.date;
    const cal = e.released ? '' : '<svg class="cal" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 7h12M5 1.5v3M11 1.5v3"/></svg>';
    btn.append(el('div', 'meta', `<b>${esc(e.level.name || e.slug)}</b><small>${cal}${esc(sub)}</small>`));
    btn.append(el('span', 'num', '#' + e.number));
    btn.append(el('span', 'mark', e.released ? starRow(p?.stars ?? 0) : ''));
    btn.onclick = () => (location.hash = `#play/o/${e.slug}`);
    card.append(btn);
    if (canEditOfficial()) {
      const tools = el('div', 'lvTools');
      const run = (p) => p.then(refreshOfficial).catch((x) => alert(x.message));
      tools.append(button('Edit', () => editOfficial(e)));
      if (!e.released) {
        const today = data.official.filter((x) => x.released).at(-1);
        tools.append(
          button('↑ earlier', () => run(moveOfficial(e.slug, -1))),
          button('↓ later', () => run(moveOfficial(e.slug, 1))),
          button('Make today’s', () => confirm(`Make “${e.level.name || e.slug}” today's level for everyone?${today ? ` “${today.level.name || today.slug}” moves to tomorrow.` : ''}`) && run(makeToday(e.slug))),
          button('Unschedule', () => confirm(`Take “${e.level.name || e.slug}” out of the schedule? Its file stays.`) && run(unschedule(e.slug))),
        );
      }
      card.append(tools);
    }
    grid.append(card);
    thumb(cv, e.level);
  }
}
async function refreshOfficial() {
  await loadOfficial();
  if (view === 'archive') showArchive();
  if (view === 'today') showToday();
}
// dev: a level file changed on disk
onStoreChange(() => { if (canEditOfficial()) refreshOfficial(); if (view === 'you') renderYours(); });
// admins (the server's ADMIN_IDS) see upcoming levels and the tools to change the official set
onMe((me) => setAdmin(me?.admin));

// ---------------------------------------------------------------------------
// COMMUNITY

let communitySort = 'new', communityOffset = 0;
for (const b of $('communitySort').children)
  b.onclick = () => { communitySort = b.dataset.s; showCommunity(); };
$('communityMore').onclick = () => loadCommunity(true);

async function showCommunity() {
  setView('community');
  for (const b of $('communitySort').children) b.classList.toggle('on', b.dataset.s === communitySort);
  await loadCommunity(false);
}
async function loadCommunity(more) {
  const grid = $('communityGrid');
  if (!more) { communityOffset = 0; grid.replaceChildren(); }
  let r;
  try {
    r = await api(`/community?sort=${communitySort}&offset=${communityOffset}`);
  } catch {
    grid.replaceChildren(el('p', 'empty', "Can't reach the server."));
    return;
  }
  communityOffset += r.levels.length;
  if (!more && !r.levels.length)
    grid.append(el('p', 'empty', communitySort === 'mine' ? "You haven't published anything yet. Make a level, beat it, then publish it." : 'No community levels yet. Be the first: make one in Make.'));
  for (const c of r.levels) {
    const lvl = normalize(c.level);
    const btn = el('button', 'lv');
    const cv = el('canvas');
    btn.append(cv);
    const beaten = c.progress?.wins > 0;
    const meta = el('div', 'meta', `<b>${esc(c.title)}</b><small>by <span class="who"></span>${esc(c.author)} · ${c.winners} of ${c.players} beat it${beaten ? ' · ✓ you' : ''}</small>`);
    meta.querySelector('.who').append(miniMarble(c.author_marble));
    btn.append(meta);
    btn.append(el('span', 'mark heart', c.hearts ? `♥ ${c.hearts}` : ''));
    btn.onclick = () => (location.hash = `#play/c/${c.id}`);
    grid.append(btn);
    thumb(cv, lvl);
  }
  $('communityMore').hidden = !r.more;
}

// ---------------------------------------------------------------------------
// YOU

let picking = false; // the editor's Open… shows your levels to pick from
let historyBefore = null;
$('youRename').onclick = async () => {
  const me = player();
  if (!me) return;
  const name = prompt('Your name, as others see it on challenges and levels:', me.name);
  if (!name || name === me.name) return;
  try {
    const r = await api('/me/name', { method: 'PUT', body: { name } });
    updateMe({ name: r.name });
    showYou();
  } catch (e) { alert(e.message); }
};
$('historyMore').onclick = () => loadHistory(true);

async function showYou() {
  setView('you');
  const me = (await ensurePlayer()) ?? player();
  $('youName').textContent = picking ? 'Pick a level to edit' : me?.name ?? 'Offline';
  // the id is what goes in the server's ADMIN_IDS
  $('youId').textContent = !picking && me?.id ? `Player id ${me.id}${me.admin ? ' · admin' : ''}` : '';
  $('youRename').hidden = picking || !me;
  renderYours();
  $('marblesBox').hidden = picking || !me;
  if (picking) { $('youTiles').replaceChildren(); $('history').replaceChildren(); $('historyMore').hidden = true; return; }
  loadMarbles();
  await loadHistory(false);
}
function renderYours() {
  const grid = $('yoursGrid');
  grid.replaceChildren();
  if (!yours.length) grid.append(el('p', 'empty', 'Levels you save in Make show up here.'));
  for (const y of yours) {
    const card = el('div', 'lv');
    const cv = el('canvas');
    card.append(cv);
    card.append(el('div', 'meta', `<b>${esc(y.level.name || 'Untitled')}</b><small>${y.published ? 'Published' : 'On this device'} · ${new Date(y.updated).toLocaleDateString()}</small>`));
    const tools = el('div', 'lvTools');
    tools.append(button('Edit', () => { editor.loadLevel(y.level, { type: 'yours', id: y.id }); picking = false; location.hash = '#make'; }));
    if (!picking) {
      if (y.published) tools.append(button('Open', () => (location.hash = `#play/c/${y.published}`)));
      tools.append(button('Delete', async () => {
        if (!confirm(`Delete "${y.level.name || 'Untitled'}" from this device?`)) return;
        if (y.published && confirm('Also remove it from Community?')) await api(`/community/${y.published}`, { method: 'DELETE' }).catch(() => {});
        deleteYours(y.id);
      }, 'danger'));
    }
    card.append(tools);
    grid.append(card);
    thumb(cv, y.level);
  }
  if (picking && canEditOfficial()) grid.append(el('p', 'fine empty', 'Official levels have Edit buttons in Archive.'));
}
async function loadHistory(more) {
  const box = $('history');
  if (!more) { box.replaceChildren(); historyBefore = null; }
  let r;
  try {
    r = await api('/history' + (historyBefore ? `?before=${historyBefore}` : ''));
  } catch {
    box.replaceChildren(el('p', 'fine', "Can't reach the server."));
    return;
  }
  if (!more) {
    const t = r.totals;
    $('youTiles').replaceChildren(
      ...[[`★ ${t.stars}`, 'stars'], [`♥ ${t.hearts}`, 'hearts'], [t.attempts, 'attempts'], [t.wins, 'wins'], [t.days, 'days played']]
        .map(([v, k]) => el('div', 'tile', `<b>${v}</b><small>${k}</small>`)),
    );
    if (!r.days.length) box.append(el('p', 'fine', 'Nothing yet. Every attempt you make shows up here.'));
  }
  for (const d of r.days) {
    const day = el('div', 'day');
    day.append(el('h4', '', new Date(d.day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })));
    for (const l of d.levels) {
      const row = el('div', 'hrow');
      const name = (l.number ? `#${l.number} ` : '') + l.name;
      const res = l.won_at
        ? `won on attempt ${l.won_at}${l.attempts > l.won_at ? ` · ${l.attempts} played` : ''}`
        : `${l.attempts} attempt${l.attempts > 1 ? 's' : ''}, not won`;
      row.innerHTML = `<span class="name">${esc(name)}</span><span class="res">${res}</span><span class="st">${l.level.startsWith('o:') && l.won_at ? starsText(l.stars) : ''}</span>`;
      const detail = el('div', 'hatt');
      detail.hidden = true;
      row.onclick = async () => {
        detail.hidden = !detail.hidden;
        if (detail.hidden || detail.childElementCount) return;
        const a = await api(`/history/attempts?level=${encodeURIComponent(l.level)}&day=${d.day}`).catch(() => ({ attempts: [] }));
        for (const x of a.attempts) {
          const label = `${x.n}: ${x.outcome ?? 'unfinished'}`;
          if (x.has_replay) detail.append(button(`${label} · watch`, () => watchMine(x.id)));
          else detail.append(el('span', x.outcome === 'won' ? 'won' : '', esc(label)));
        }
        const ref = l.level;
        detail.append(button('Play this level', () => (location.hash = ref.startsWith('o:') ? `#play/o/${ref.slice(2)}` : `#play/c/${ref.slice(2)}`)));
      };
      day.append(row, detail);
    }
    box.append(day);
    historyBefore = d.day;
  }
  $('historyMore').hidden = !r.more;
}
// ---------------------------------------------------------------------------
// MARBLES: your collection on the You page, and drops on the win card

let marbles = null; // {selected, marbles: [...], odds}
const specOf = (m) => (m ? { rarity: m.rarity, seed: m.seed, colors: m.colors ?? null } : null);
const pct = (x) => `${x}%`;
async function loadMarbles() {
  let r;
  try { r = await api('/marbles'); } catch { $('marbleNote').textContent = "Can't reach the server."; $('marbleGrid').replaceChildren(); return; }
  marbles = r;
  const n = r.marbles.length;
  const counts = RARITIES.map((t) => [t, r.marbles.filter((m) => m.rarity === t.key).length]).filter(([, k]) => k).reverse();
  $('marbleNote').textContent = n
    ? `${n} marble${n > 1 ? 's' : ''}: ` + counts.map(([t, k]) => `${k} ${t.label.toLowerCase()}`).join(', ') + '. Pick one to roll with it or recolour it.'
    : 'Beat an official level for the first time on a day to win a marble. A first-try win improves the odds.';
  const o = r.odds;
  $('marbleOdds').textContent = `Odds per drop: ${RARITIES.map((t, i) => `${t.label.toLowerCase()} ${pct(o.normal[i])}`).join(', ')}. `
    + `On a first-try win: ${RARITIES.map((t, i) => `${t.label.toLowerCase()} ${pct(o.first_try[i])}`).join(', ')}.`;
  renderMarbles();
  $('marblePanel').hidden = true;
}
function renderMarbles() {
  const grid = $('marbleGrid');
  grid.replaceChildren();
  const list = [null, ...marbles.marbles.slice().sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || b.id - a.id)];
  for (const m of list) {
    const d = marbleDesign(specOf(m));
    const b = el('button', 'mtile' + ((m?.id ?? null) === marbles.selected ? ' on' : ''));
    const cv = el('canvas');
    b.append(cv, el('b', '', esc(d?.name ?? CONKER_NAME)), el('small', 'r-' + (m?.rarity ?? 'starter'), m ? rarityOf(m.rarity).label : 'Starter'));
    b.onclick = () => openMarble(m);
    grid.append(b);
    requestAnimationFrame(() => marbleThumb(cv, specOf(m), 52));
  }
}
async function selectMarble(m) {
  const r = await api('/me/marble', { method: 'PUT', body: { id: m?.id ?? null } });
  if (marbles) marbles.selected = r.selected;
  updateMe({ marble: r.marble });
}
function openMarble(m) {
  const panel = $('marblePanel');
  const paint = () => {
    const spec = specOf(m), d = marbleDesign(spec);
    const on = (m?.id ?? null) === marbles.selected;
    panel.replaceChildren();
    const cv = el('canvas', 'big');
    const head = el('div', 'mhead');
    const from = m?.from ? `Won on ${m.from.number ? `#${m.from.number} ` : ''}${esc(m.from.name)}, ${new Date(m.day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.` : 'Everyone starts with one.';
    head.append(cv, el('div', '', `<b>${esc(d?.name ?? CONKER_NAME)}</b><small class="r-${m?.rarity ?? 'starter'}">${m ? rarityOf(m.rarity).label : 'Starter'}</small><small>${from}</small>`));
    const use = button(on ? 'Rolling with this' : 'Roll with this', async (b) => {
      b.disabled = true;
      try { await selectMarble(m); paint(); renderMarbles(); } catch (x) { b.textContent = x.message; }
    }, on ? '' : 'pri');
    use.disabled = on;
    head.append(use);
    panel.append(head);
    if (m) {
      // recolour: named swatches per colour the design uses; the pattern stays
      for (const slot of slotsUsed(d)) {
        const row = el('div', 'swrow');
        row.append(el('span', 'fine', slot.label));
        for (const hex of SWATCHES) {
          const sw = el('button', 'sw' + (d.colors[slot.key] === hex ? ' on' : ''));
          sw.style.background = hex;
          sw.title = hex;
          sw.onclick = () => recolor(m, { ...(m.colors ?? {}), [slot.key]: hex }).then(paint);
          row.append(sw);
        }
        panel.append(row);
      }
      if (m.colors) panel.append(button('Original colours', () => recolor(m, null).then(paint), 'small'));
    }
    panel.hidden = false;
    requestAnimationFrame(() => marbleThumb(cv, spec, 96));
  };
  paint();
}
async function recolor(m, colors) {
  try {
    const r = await api(`/marbles/${m.id}`, { method: 'PUT', body: { colors } });
    m.colors = r.colors;
    if (marbles.selected === m.id) updateMe({ marble: specOf(m) });
    renderMarbles();
  } catch {}
}
// the win card's "new marble" line
function showDrop(m) {
  const box = $('msgDrop');
  box.hidden = !m;
  if (!m) return;
  const d = marbleDesign(specOf(m));
  const cv = el('canvas');
  box.replaceChildren(cv, el('div', 'dtext', `<small class="r-${m.rarity}">New marble · ${rarityOf(m.rarity).label}</small><b>${esc(d.name)}</b>`));
  box.append(button('Roll with it', async (b) => {
    b.disabled = true;
    try { await selectMarble(m); b.textContent = 'Rolling with it'; } catch { b.disabled = false; }
  }, 'small'));
  requestAnimationFrame(() => marbleThumb(cv, specOf(m), 40));
}

async function watchMine(id) {
  try {
    const r = await api(`/replays/${id}`);
    const lvl = await levelFor(r.level);
    if (lvl) watch(lvl, unrle(r.inputs), 'Your run', '#you', r.marble);
  } catch {}
}
async function levelFor(ref) {
  if (ref.startsWith('o:')) {
    const e = officialBySlug(ref.slice(2)) ?? (await api(`/official/${ref.slice(2)}`).catch(() => null));
    return e ? normalize(e.level) : null;
  }
  const c = await api(`/community/${ref.slice(2)}`).catch(() => null);
  return c ? normalize(c.level) : null;
}

// ---------------------------------------------------------------------------
// PLAY

const game = createGame(R, $('playCanvas'), $('playArea'), { badge: $('badge') });
let ctx = null; // what is being played: {type, ref?, level, name, number?, entry?, challenge?}
let att = null; // the attempt being logged

async function playOfficial(slug) {
  if (!data.loaded) await loadOfficial();
  let e = officialBySlug(slug);
  if (!e) {
    try { e = await api(`/official/${slug}`); e.level = normalize(e.level); } catch { location.hash = '#today'; return; }
  }
  play({ type: 'official', ref: 'o:' + slug, entry: e, level: e.level, name: e.level.name, number: e.number });
}
async function playCommunity(id) {
  try {
    const c = await api(`/community/${id}`);
    play({ type: 'community', ref: 'c:' + id, entry: c, level: normalize(c.level), name: c.title });
  } catch {
    location.hash = '#community';
  }
}
async function playChallenge(code) {
  try {
    const ch = await api(`/challenges/${code}`);
    const official = ch.ref.startsWith('o:');
    if (official && !data.loaded) await loadOfficial();
    const entry = official ? officialBySlug(ch.ref.slice(2)) : await api(`/community/${ch.ref.slice(2)}`).catch(() => null);
    play({ type: official ? 'official' : 'community', ref: ch.ref, challenge: { ...ch, code }, entry, level: normalize(ch.level), name: ch.title, number: ch.number });
  } catch {
    location.hash = '#today';
  }
}

function play(c) {
  // remember where Back goes (never to another play screen)
  if (view !== 'play') playFrom = c.from ?? (view === 'edit' ? '#make' : '#' + (view === 'play' ? 'today' : view));
  ctx = c;
  const label = c.type === 'official' ? `#${c.number} · ${c.name}` : c.name || 'Shared level';
  setView('play', label);
  $('msg').hidden = true;
  const banner = $('playBanner');
  banner.hidden = !c.challenge && c.type !== 'shared';
  if (c.challenge) banner.replaceChildren(miniMarble(c.challenge.marble), ` ${c.challenge.name} beat this on their ${ord(c.challenge.attempts)} attempt. Your turn.`);
  else if (c.type === 'shared') banner.textContent = 'A shared level: attempts here are not recorded.';
  const p = c.entry?.progress?.today;
  game.load(c.level, {
    attempt: (p?.attempts ?? 0) + 1,
    onStart(n) {
      if (!c.ref) return;
      att = logAttempt(c.ref);
      att.started.then((s) => {
        if (!s) return;
        if (s.n !== n && ctx === c && game.phase === 'running') { game.setAttempt(s.n); paintBar(); }
        patchProgress(c.ref, null, s.n);
      });
    },
    onFail({ outcome, ticks }) {
      att?.end(outcome, ticks);
      att = null;
    },
    async onWin({ attempt, ticks, inputs }) {
      const a = att;
      att = null;
      const r = a ? await a.end('won', ticks, rle(inputs)) : null;
      if (r) patchProgress(c.ref, r, r.n);
      if (ctx === c && view === 'play') showWin(c, { attempt: r?.n ?? attempt, inputs, r, recorded: !!a });
    },
    onPhase: () => paintBar(),
  });
  paintBar();
}
function paintBar() {
  if (view !== 'play') return;
  $('barSub').textContent = game.replaying ? 'Replay' : `Attempt ${game.attempt}${game.phase === 'won' ? ' ✓' : ''}`;
}
function leavePlay() {
  game.leave();
  $('msg').hidden = true;
  $('playBanner').hidden = true;
}
function watch(level, inputs, label, from, marble = player()?.marble ?? null) {
  if (view !== 'play') playFrom = from ?? '#' + view;
  ctx = { type: 'replay', level, inputs, label, back: from, marble };
  setView('play', label);
  $('msg').hidden = true;
  $('playBanner').hidden = true;
  game.load(level, {
    replay: { inputs, label, marble },
    onReplayEnd: (won) => card({
      title: won ? 'Replay finished' : 'Replay ended',
      actions: [['Watch again', () => watch(level, inputs, label, from, marble)], ['Back', () => back(), true]],
    }),
  });
  $('barSub').textContent = 'Replay';
}
$('restartBtn').onclick = () => restart();
function restart() {
  if (ctx?.type === 'replay') return watch(ctx.level, ctx.inputs, ctx.label, ctx.back, ctx.marble);
  $('msg').hidden = true;
  game.restart();
  paintBar();
}

// --- end card ---------------------------------------------------------------

let primary = null;
function card({ stars = null, title, sub = '', stats = [], actions = [], more = [], drop = null }) {
  $('msgStars').innerHTML = stars == null ? '' : starsHtml(stars);
  showDrop(drop);
  $('msgTitle').textContent = title;
  $('msgSub').textContent = sub;
  $('msgStats').replaceChildren(...stats.map(([v, k, cls]) => el('div', 'tile' + (cls ? ' ' + cls : ''), `<b>${v}</b><small>${k}</small>`)));
  primary = null;
  $('msgActions').replaceChildren(...actions.map(([label, fn, pri]) => {
    const b = el('button', pri ? 'pri' : '', label);
    b.onclick = () => fn(b);
    if (pri && !primary) primary = b;
    return b;
  }));
  $('msgMore').replaceChildren(...more.map(([label, fn, cls]) => {
    const b = el('button', 'small' + (cls ? ' ' + cls : ''), label);
    b.onclick = () => fn(b);
    return b;
  }));
  $('msg').hidden = false;
}

function showWin(c, { attempt, inputs, r, recorded }) {
  const here = location.hash;
  const more = [['Watch replay', () => watch(c.level, inputs, 'Your run', here)]];
  if (c.challenge?.inputs) more.push([`Watch ${c.challenge.name}'s run`, () => watch(c.level, unrle(c.challenge.inputs), `${c.challenge.name}'s run`, here, c.challenge.marble ?? null)]);
  const vs = c.challenge
    ? `${attempt < c.challenge.attempts ? 'You beat' : attempt === c.challenge.attempts ? 'You tied with' : 'Not quite,'} ${c.challenge.name}: your ${ord(attempt)} attempt against their ${ord(c.challenge.attempts)}. `
    : '';

  if (c.type === 'shared' || !r) {
    card({
      title: 'Beaten!',
      sub: `On attempt ${attempt}.` + (recorded ? " Couldn't reach the server, so this wasn't recorded." : ''),
      actions: [['Play again', () => restart()], c.type === 'shared' ? ['Make your own', () => (location.hash = '#make'), true] : ['Back', () => back(), true]],
      more,
    });
    return;
  }
  const share = (b) => shareResult(c, r, attempt, b);
  if (c.type === 'official') {
    const first = r.first_win_today;
    let sub = vs + (first ? `On your ${ord(attempt)} attempt today.` : `You already beat this today on attempt ${r.won_at}, so today's result stands.`);
    if (first && r.gained > 0) sub += ` +${r.gained} ★`;
    else if (first && r.stars > r.day_stars) sub += ` Your best day here is still ${starsText(r.stars)}.`;
    if (first) { sfx.stars(r.day_stars); game.celebrate(r.day_stars); }
    const next = nextCatchUp(c.ref.slice(2));
    card({
      stars: r.day_stars,
      title: first ? (attempt === 1 ? 'First try!' : 'Beaten!') : 'Beaten again',
      sub,
      stats: [[ord(r.won_at ?? attempt), 'attempt today'], [starsText(r.stars), 'level best', 'good'], [`★ ${r.totals.stars}`, 'total']],
      drop: r.marble,
      actions: [['Share', share, true], next ? ['Next level', () => (location.hash = `#play/o/${next.slug}`)] : ['Archive', () => (location.hash = '#archive')]],
      more: [...more, ['Archive', () => (location.hash = '#archive')]],
    });
    return;
  }
  // community
  const e = c.entry;
  const heart = e && !e.mine ? [[e.hearted ? '♥ Hearted' : '♡ Give a heart', (b) => toggleHeart(e, b), e.hearted ? 'hearted' : '']] : [];
  card({
    title: attempt === 1 ? 'First try!' : 'Beaten!',
    sub: vs + `On your ${ord(attempt)} attempt today.` + (e?.author ? ` Made by ${e.author}.` : ''),
    actions: [['Share', share, true], ['More levels', () => (location.hash = '#community')]],
    more: [...heart, ...more, ['Edit a copy', () => { editor.loadLevel(c.level, { type: 'community' }); location.hash = '#make'; }]],
  });
}

async function toggleHeart(e, b) {
  try {
    const r = await api(`/community/${e.id}/heart`, { method: 'POST', body: { on: !e.hearted } });
    e.hearted = r.hearted;
    e.hearts = r.hearts;
    if (r.hearted) sfx.heart();
    b.textContent = e.hearted ? '♥ Hearted' : '♡ Give a heart';
    b.classList.toggle('hearted', e.hearted);
  } catch (x) {
    b.textContent = x.message;
  }
}

async function shareResult(c, r, attempt, btn) {
  const url = r.code ? `${location.origin}/?c=${r.code}` : location.href;
  const head = c.type === 'official' ? `Spinner #${c.number} ${starsText(r.day_stars)}` : `"${c.name}" on Spinner`;
  const text = `${head}\nBeaten on my ${ord(attempt)} attempt. Can you do better?`;
  try {
    if (navigator.share && coarse) { await navigator.share({ text, url }); return; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    if (btn) { const t = btn.textContent; btn.textContent = 'Copied!'; setTimeout(() => (btn.textContent = t), 1600); }
  } catch {
    prompt('Copy this:', `${text}\n${url}`);
  }
}

// ---------------------------------------------------------------------------
// MAKE

const editor = createEditor({
  R,
  canvas: $('edCanvas'),
  testCanvas: $('edTestCanvas'),
  stage: $('edCanvasWrap'),
  onOpen: () => { picking = true; if (location.hash === '#you') showYou(); else location.hash = '#you'; },
});
$('undoBtn').onclick = () => editor.undo();
$('redoBtn').onclick = () => editor.redo();
$('testBtn').onclick = () => editor.toggleTest();
function openEditor() {
  setView('edit');
  editor.open();
}
function editOfficial(e) {
  editor.loadLevel(e.level, { type: 'official', slug: e.slug, number: e.number });
  location.hash = '#make';
}

// ---------------------------------------------------------------------------
// keyboard

addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (view === 'edit') { editor.keydown(e); return; }
  if (view !== 'play') return;
  if (!$('msg').hidden) {
    if (k === 'enter' && primary) { e.preventDefault(); primary.click(); }
    else if (k === 'r') restart();
    else if (k === 'escape') back();
    return;
  }
  if (k === 'r' && !e.ctrlKey && !e.metaKey) { restart(); return; }
  if (k === 'escape') { back(); return; }
  if (k === ' ') e.preventDefault();
  if (game.key(e, true)) { paintBar(); e.preventDefault(); }
  // dev: E edits the level being played
  if (canEditOfficial() && k === 'e' && ctx?.type === 'official') editOfficial(ctx.entry);
});
addEventListener('keyup', (e) => {
  if (view === 'play') game.key(e, false);
  if (view === 'edit') editor.keyup(e);
});
addEventListener('blur', () => game.clearInput());

// ---------------------------------------------------------------------------
// frame loop

let last = performance.now();
function frame(now) {
  const dt = Math.min(now - last, 100);
  last = now;
  if (view === 'play') game.frame(dt);
  if (view === 'edit') editor.frame(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// start: get (or make) the player key first, so the first lists carry progress

// the escarpment around the menu pages (decor.js)
initDecor($('app'));
$('brand').append(brandLeaf());
document.querySelector('#archive .head h2').append(restingLeaves());

await ensurePlayer();
route();

if (DEV) window.spinner = { R, game, editor, data, api, player, card };
