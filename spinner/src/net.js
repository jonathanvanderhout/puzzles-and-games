// Talking to the API. A player is a random key the server hands out on the
// first visit (no logins). It lives in localStorage and rides along as the
// X-Player header. Everything here fails soft: offline, the game still plays,
// it just can't record attempts or stars.
const KEY = 'spinner-player';
const BASE = import.meta.env.VITE_API ?? '/api';

let me = load();
function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
const listeners = new Set();
export const onMe = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn(me));
export const player = () => me;

export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth && me?.secret) headers['X-Player'] = me.secret;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(out.detail || r.statusText || 'Request failed');
    err.status = r.status;
    throw err;
  }
  return out;
}

// make sure we have a player key; returns the player or null when offline
let pending = null;
export function ensurePlayer() {
  if (pending) return pending;
  pending = (async () => {
    try {
      if (me?.secret) {
        try {
          Object.assign(me, await api('/me'));
        } catch (e) {
          if (e.status !== 401) throw e;
          me = null; // the server doesn't know this key (fresh database): start over
        }
      }
      if (!me?.secret) me = await api('/players', { method: 'POST', auth: false });
      save();
      emit();
      return me;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ secret: me.secret, name: me.name, stars: me.stars, hearts: me.hearts, marble: me.marble ?? null })); } catch {}
}
export function updateMe(fields) {
  if (!me) return;
  Object.assign(me, fields);
  save();
  emit();
}

// An attempt is logged when it starts, so closing the tab mid-run still counts
// it. end() waits for the start to land first.
export function logAttempt(ref) {
  const started = api('/attempts', { method: 'POST', body: { level: ref } }).catch(() => null);
  return {
    started,
    async end(outcome, ticks, inputs) {
      const s = await started;
      if (!s) return null;
      try {
        const r = await api(`/attempts/${s.id}/end`, { method: 'POST', body: { outcome, ticks, inputs } });
        if (r.totals) updateMe(r.totals);
        return r;
      } catch {
        return null;
      }
    },
  };
}
