// Things that live on this device: levels you've made ("Yours"), and the
// hooks that change the official set: on the dev server they write the repo's
// level files (tools/levels-plugin.js); on the live site an admin's go through
// the API (/admin/..., see api/main.py).
//
// Official levels, community levels, attempts and stars live on the server
// (net.js). A level is referred to by a ref string, the same one the server
// uses: 'o:<slug>' official, 'c:<id>' community. Levels being tested in the
// editor or opened from a link have no ref and record nothing.
import { normalize, formatLevel } from './level.js';
import { api } from './net.js';

export const DEV = import.meta.env.DEV;
const listeners = new Set();
export const onStoreChange = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

// dev: level files changed on disk (editor save or a hand edit) → refresh
if (import.meta.hot) import.meta.hot.on('spinner:levels', () => changed());

async function devPost(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}
// admin: set from /me (players whose id is in the server's ADMIN_IDS)
let admin = false;
export const setAdmin = (v) => { if (admin !== !!v) { admin = !!v; changed(); } };
export const canEditOfficial = () => DEV || admin;
const adminPost = async (path, body) => { const r = await api('/admin' + path, { method: 'POST', body }); changed(); return r; };

// write levels/<slug>.json (slug null = new file named after the level) and
// make sure the schedule lists it; resolves to {slug, number}
export const saveOfficial = (level, slug = null, proof = null) => DEV
  ? devPost('/__levels/save', { slug, level: normalize(level), proof })
  : adminPost('/levels', { slug, text: formatLevel(normalize(level)), proof });
// upcoming levels only: swap with a neighbour, make it today's, or take it out of the schedule
export const moveOfficial = (slug, delta) => DEV ? devPost('/__levels/move', { slug, delta }) : adminPost('/schedule/move', { slug, delta });
export const makeToday = (slug) => DEV ? devPost('/__levels/today', { slug }) : adminPost('/schedule/today', { slug });
export const unschedule = (slug) => DEV ? devPost('/__levels/remove', { slug }) : adminPost('/schedule/remove', { slug });

// ---------------------------------------------------------------------------
// Your levels (this device). Each: {id, level, updated, published?: community id}

const YOURS = 'spinner-yours';
function load(key, d) {
  try { return JSON.parse(localStorage.getItem(key)) ?? d; } catch { return d; }
}
function persist(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}
export let yours = load(YOURS, null) ?? migrateV1();
yours.forEach((y) => (y.level = normalize(y.level)));

function migrateV1() {
  const old = load('spinner-library', null) ?? (load('spinner-course', null) ? [load('spinner-course')] : []);
  const out = (Array.isArray(old) ? old : []).map((l, i) => ({ id: newId(i), level: normalize(l), updated: Date.now() }));
  persist(YOURS, out);
  return out;
}
function newId(salt = 0) {
  return Date.now().toString(36) + salt.toString(36) + Math.random().toString(36).slice(2, 6);
}

export function saveYours(level, id = null, extra = {}) {
  const lvl = normalize(level);
  let entry = id && yours.find((y) => y.id === id);
  if (entry) Object.assign(entry, { level: lvl, updated: Date.now() }, extra);
  else yours.unshift((entry = { id: newId(), level: lvl, updated: Date.now(), ...extra }));
  if (!persist(YOURS, yours)) throw new Error('Storage is unavailable');
  changed();
  return entry.id;
}
export function deleteYours(id) {
  yours = yours.filter((y) => y.id !== id);
  persist(YOURS, yours);
  changed();
}
export const findYours = (id) => yours.find((y) => y.id === id);
