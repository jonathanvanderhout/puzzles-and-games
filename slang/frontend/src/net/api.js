// api.js — talks to the Slang API (see ./api). Loaded as a classic script
// before the game module; exposes a single global `SlangAPI`.
//
// Everything here is best-effort: if the server is down the game must play on,
// so initUser and interaction logs swallow their errors. Only the explicit
// name-change flow surfaces failures (the user is waiting on it).
export const SlangAPI = (function () {
  'use strict';

  // Always same-origin under /api. In production a reverse proxy forwards
  // /api → the API server; in dev the Vite dev server proxies it to the local
  // uvicorn process (see frontend/vite.config.js). Either way the port lives in
  // one place (the proxy config), never here.
  const API_BASE = '/api';

  // Curated word lists — MUST stay in sync with api/main.py so every name the
  // client generates passes the server's validator.
  const ADJECTIVES = [
    'Swift', 'Quick', 'Brave', 'Clever', 'Lucky', 'Mighty', 'Jolly', 'Wild',
    'Cosmic', 'Golden', 'Crystal', 'Shadow', 'Neon', 'Frosty', 'Blazing',
    'Zesty', 'Plucky', 'Radiant', 'Mystic', 'Turbo', 'Sunny', 'Bold',
  ];
  const NOUNS = [
    'Axolotl', 'Newt', 'Otter', 'Frog', 'Gecko', 'Salamander', 'Tadpole',
    'Wolf', 'Falcon', 'Fox', 'Panda', 'Dragon', 'Sprite', 'Comet', 'Pixel',
    'Phoenix', 'Lynx', 'Raven', 'Koi', 'Heron', 'Marmot', 'Wren',
  ];
  const rand = arr => arr[Math.floor(Math.random() * arr.length)];

  // last word bank the server gave us (see getWordBank) — cached so the name
  // picker still opens on a flaky connection
  const BANK_KEY = 'slang_word_bank';

  class SlangAPIClient {
    constructor() {
      this.secretId = this._getOrCreateSecretId();
      this.user = null;          // {public_name, created_at} once init'd
    }

    _getOrCreateSecretId() {
      const KEY = 'slang_secret_id';
      let id = null;
      try { id = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
      if (!id) {
        id = (crypto.randomUUID && crypto.randomUUID()) ||
             (Date.now() + '-' + Math.random().toString(36).slice(2));
        try { localStorage.setItem(KEY, id); } catch (e) { /* ignore */ }
      }
      return id;
    }

    async _fetch(endpoint, options = {}) {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        headers: { 'Content-Type': 'application/json' },
        ...options,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      return res.json();
    }

    // --- identity ---
    generateName() {
      return `${rand(ADJECTIVES)}${rand(NOUNS)}${Math.floor(Math.random() * 999) + 1}`;
    }
    getPublicName() { return this.user && this.user.public_name; }
    // whether this account is the admin (server-verified on every privileged
    // call — this flag only decides which buttons to render)
    isAdmin() { return !!(this.user && this.user.is_admin); }

    async initUser() {
      try {
        this.user = await this._fetch('/users', {
          method: 'POST',
          body: JSON.stringify({ secret_id: this.secretId }),
        });
      } catch (e) {
        this.user = null;        // offline — game still fully playable
      }
      return this.user;
    }

    async updateName(newName) {
      const result = await this._fetch('/users/name', {
        method: 'PUT',
        body: JSON.stringify({ secret_id: this.secretId, public_name: newName }),
      });
      if (this.user) this.user.public_name = newName;
      return result;
    }

    // --- interaction tracking (fire-and-forget) ---
    // extra: { timeMs, stats } — attempt duration + a small free-form blob
    // (apples collected, shots, endless height, …) stored alongside the event
    logInteraction(levelId, levelType, event, extra) {
      if (!levelId) return;
      const body = {
        secret_id: this.secretId, level_id: levelId,
        level_type: levelType, event,
      };
      if (extra && extra.timeMs != null) body.time_ms = Math.round(extra.timeMs);
      if (extra && extra.stats) body.stats = extra.stats;
      this._fetch('/interactions', {
        method: 'POST',
        body: JSON.stringify(body),
      }).catch(() => { /* tracking is best-effort */ });
    }
    // per-level played/star/best-time summary for this account
    getProgress() { return this._fetch(`/users/${this.secretId}/progress`); }

    // --- replays (the Watch Replays feed) ---
    // Upload one finished attempt's recording. Fire-and-forget like tracking:
    // the server may have storage switched off (returns stored:false) and the
    // caller swallows failures — a replay is never worth interrupting play.
    saveReplay(payload) {
      return this._fetch('/replays', {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId, ...payload }),
      });
    }
    // replay metadata listing; the full record is fetched per watch.
    // level_id/level_type scope to one level's runs; sort: 'new' | 'best'
    getReplays({ limit = 50, offset = 0, level_id, level_type, sort } = {}) {
      const q = new URLSearchParams({ limit, offset });
      if (level_id) q.set('level_id', level_id);
      if (level_type) q.set('level_type', level_type);
      if (sort) q.set('sort', sort);
      return this._fetch(`/replays?${q}`);
    }
    // the Watch feed: one card per level (featured first, then recent
    // activity), each carrying its hero run's metadata
    getFeed({ limit = 20, offset = 0 } = {}) {
      return this._fetch(`/feed?${new URLSearchParams({ limit, offset })}`);
    }
    getReplay(id) { return this._fetch(`/replays/${id}`); }

    // --- levels ---
    // Save a new level as a DRAFT; returns { level_id, published:false }.
    createLevel(levelData, title) {
      return this._fetch('/levels', {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId, title, level_data: levelData }),
      });
    }
    // Overwrite an existing level's data (re-saving from the designer).
    updateLevel(levelId, levelData, title) {
      return this._fetch(`/levels/${levelId}`, {
        method: 'PUT',
        body: JSON.stringify({ secret_id: this.secretId, title, level_data: levelData }),
      });
    }
    // Flip a saved draft to published (gated on winning, client-side; the
    // server additionally refuses to publish a level without a word-bank name).
    publishLevel(levelId, title) {
      return this._fetch(`/levels/${levelId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId, title }),
      });
    }
    // The level-name word bank. The server owns this list — it validates every
    // title against it — so we never hard-code a copy; we just cache the last
    // one we were served, which is what lets the name picker open offline.
    async getWordBank() {
      const bank = await this._fetch('/word-bank');
      try { localStorage.setItem(BANK_KEY, JSON.stringify(bank)); } catch (e) { /* private mode */ }
      return bank;
    }
    cachedWordBank() {
      try { return JSON.parse(localStorage.getItem(BANK_KEY)) || null; } catch (e) { return null; }
    }
    // Thumbs-up a published community level (vote:false takes it back).
    // Idempotent server-side — the (user, level) pair can only ever count once.
    voteLevel(levelId, vote = true) {
      return this._fetch(`/levels/${levelId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId, vote: !!vote }),
      });
    }
    // level_ids this account has upvoted (for rendering voted state)
    getMyVotes() { return this._fetch(`/users/${this.secretId}/votes`); }
    getLevels({ sort = 'new', limit = 20, offset = 0, featured = false } = {}) {
      const q = new URLSearchParams({ sort, limit, offset });
      if (featured) q.set('featured', 'true');
      return this._fetch(`/levels?${q}`);
    }
    // --- admin (the server 403s these for anyone but the admin account) ---
    setFeatured(levelId, featured) {
      return this._fetch(`/levels/${levelId}/feature`, {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId, featured: !!featured }),
      });
    }
    // moderation takedown: flips someone's published level back to a draft
    // (they keep it; it just leaves public browsing). Admin only, server-enforced.
    unpublishLevel(levelId) {
      return this._fetch(`/levels/${levelId}/unpublish`, {
        method: 'POST',
        body: JSON.stringify({ secret_id: this.secretId }),
      });
    }
    getAdminStats() { return this._fetch(`/admin/${this.secretId}/stats`); }
    // The shipped campaign (game levels). full=true so each entry carries its
    // level_data — everything the game needs to build the level.
    getGameLevels() { return this._fetch('/game-levels?full=true'); }
    getLevel(levelId) { return this._fetch(`/levels/${levelId}`); }
    getMyLevels() { return this._fetch(`/users/${this.secretId}/levels`); }

    // --- ID (the secret that IS your account; paste one to sign in elsewhere) ---
    getSecretId() { return this.secretId; }
    async setSecretId(newId) {
      newId = (newId || '').trim();
      if (!newId) throw new Error('ID cannot be empty');
      const prev = this.secretId;
      this.secretId = newId;
      try { localStorage.setItem('slang_secret_id', newId); } catch (e) { /* ignore */ }
      this.user = null;
      await this.initUser();       // load whatever account that id maps to
      if (!this.user) {            // couldn't reach the server — roll back so we don't strand them
        this.secretId = prev;
        try { localStorage.setItem('slang_secret_id', prev); } catch (e) { /* ignore */ }
        throw new Error('Could not reach the server');
      }
      return this.user;
    }

    // --- profile modal: change your name, and view/switch your ID ---
    showNameChanger(onChanged) {
      if (!this._modal) this._buildModal();
      this._onChanged = onChanged;
      this._roll();
      this._setMsg('');
      this._setMsg('', true, '#nmIdMsg');
      this._refreshCurrent();
      this._modal.querySelector('#nmNewId').value = '';
      this._modal.style.display = 'flex';
    }

    _buildModal() {
      // Chrome derives from the app design tokens (see :root in index.html) so the
      // dev "Style" tab retunes this modal alongside everything else.
      const inputCss = `flex:1;min-width:0;padding:9px;background:var(--bg2);border:var(--btn-bw) solid var(--btn-border);
        border-radius:var(--r-sm);color:var(--ink);font-size:12.5px;font-family:inherit`;
      const smallBtn = `padding:9px 12px;background:var(--btn-bg);border:var(--btn-bw) solid var(--btn-border);border-radius:var(--r-sm);
        color:var(--ink);font-size:12.5px;cursor:pointer;white-space:nowrap`;
      const m = document.createElement('div');
      m.id = 'nameModal';
      m.style.cssText = `position:fixed;inset:0;z-index:10000;display:none;
        align-items:center;justify-content:center;background:var(--scrim-modal);
        font-family:system-ui,Segoe UI,Roboto,sans-serif`;
      m.innerHTML = `
        <div style="background:var(--card-bg);border:var(--card-bw) solid var(--card-border);border-radius:var(--card-radius);
          padding:24px 26px;max-width:400px;width:92%;box-shadow:var(--shadow-card);
          text-align:center;color:var(--ink);max-height:90vh;overflow-y:auto">
          <h2 style="margin:0 0 4px;font-size:20px;color:var(--accent)">Your profile</h2>
          <div id="nmCurrent" style="font-size:12.5px;opacity:.75;margin-bottom:16px"></div>

          <div style="text-align:left;font-size:11px;opacity:.6;margin-bottom:4px">
            Display name — shown on levels you share</div>
          <div id="nmName" style="font-size:22px;font-weight:700;color:var(--blue);
            background:var(--blue-bg);border:var(--card-bw) solid var(--card-border);border-radius:var(--r-md);
            padding:14px;margin-bottom:8px;letter-spacing:.5px;word-break:break-word"></div>
          <div style="display:flex;gap:8px">
            <button id="nmRoll" style="flex:1;padding:9px;background:var(--btn-bg);border:var(--btn-bw) solid var(--btn-border);
              border-radius:var(--r-sm);color:var(--ink);font-size:12.5px;cursor:pointer">🎲 Roll</button>
            <button id="nmSave" style="flex:1;padding:9px;background:var(--accent-bg);border:var(--btn-bw) solid var(--accent-line);
              border-radius:var(--r-sm);color:var(--accent);font-size:12.5px;font-weight:700;cursor:pointer">✓ Use this name</button>
          </div>
          <div id="nmMsg" style="display:none;font-size:12px;margin-top:10px;padding:8px;border-radius:6px"></div>

          <div style="border-top:1px solid var(--line);margin:18px 0 14px"></div>

          <div style="text-align:left;font-size:11px;opacity:.6;margin-bottom:5px">
            Your ID — this is your account. Save it to sign in on another device,
            or paste an ID here to switch.</div>
          <div style="display:flex;gap:6px;margin-bottom:10px">
            <input id="nmId" readonly style="${inputCss}">
            <button id="nmCopy" style="${smallBtn}">Copy</button>
          </div>
          <div style="display:flex;gap:6px">
            <input id="nmNewId" placeholder="paste an ID to switch to" style="${inputCss}">
            <button id="nmSwitch" style="${smallBtn}">Switch</button>
          </div>
          <div id="nmIdMsg" style="display:none;font-size:12px;margin-top:10px;padding:8px;border-radius:6px"></div>

          <button id="nmClose" style="width:100%;margin-top:18px;padding:10px;background:var(--bg2);
            border:var(--btn-bw) solid var(--btn-border);border-radius:var(--r-sm);color:var(--muted);font-size:13px;cursor:pointer">Close</button>
        </div>`;
      document.body.appendChild(m);
      this._modal = m;
      this._nameEl = m.querySelector('#nmName');
      this._msgEl = m.querySelector('#nmMsg');
      const close = () => { m.style.display = 'none'; };
      m.querySelector('#nmRoll').onclick = () => { this._roll(); this._setMsg(''); };
      m.querySelector('#nmSave').onclick = () => this._saveName();
      m.querySelector('#nmCopy').onclick = () => this._copyId();
      m.querySelector('#nmSwitch').onclick = () => this._switchId();
      m.querySelector('#nmClose').onclick = close;
      m.addEventListener('click', e => { if (e.target === m) close(); });
    }

    _refreshCurrent() {
      const name = this.getPublicName();
      this._modal.querySelector('#nmCurrent').innerHTML =
        'Currently <b style="color:var(--blue)">' + (name || 'Guest') + '</b>';
      this._modal.querySelector('#nmId').value = this.secretId;
    }

    _roll() { this._nameEl.textContent = this.generateName(); }

    // shared little status-message renderer (name section by default, id section via selector)
    _setMsg(text, ok, sel) {
      const el = this._modal ? this._modal.querySelector(sel || '#nmMsg') : this._msgEl;
      if (!el) return;
      if (!text) { el.style.display = 'none'; return; }
      el.textContent = text;
      el.style.display = 'block';
      el.style.background = ok ? 'var(--accent-bg)' : 'color-mix(in srgb, var(--c-danger) 15%, var(--c-bg))';
      el.style.border = `1px solid ${ok ? 'var(--accent-line)' : 'var(--danger-line)'}`;
      el.style.color = ok ? 'var(--accent)' : 'color-mix(in srgb, var(--c-danger) 55%, #fff)';
    }

    async _saveName() {
      const name = this._nameEl.textContent;
      const save = this._modal.querySelector('#nmSave');
      const old = save.textContent;
      save.textContent = '…'; save.disabled = true;
      try {
        await this.updateName(name);
        if (this._onChanged) this._onChanged(name);
        this._refreshCurrent();
        this._setMsg(`Name set to ${name} ✓`, true);
      } catch (e) {
        const taken = /taken/i.test(e.message);
        this._setMsg(taken ? 'That one’s taken — roll again!' : (e.message || 'Could not save'), false);
      } finally {
        save.textContent = old; save.disabled = false;
      }
    }

    async _copyId() {
      const btn = this._modal.querySelector('#nmCopy');
      try {
        await navigator.clipboard.writeText(this.secretId);
        const o = btn.textContent; btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = o; }, 1200);
      } catch (e) {
        this._modal.querySelector('#nmId').select();  // fallback: let them copy manually
      }
    }

    async _switchId() {
      const input = this._modal.querySelector('#nmNewId');
      const btn = this._modal.querySelector('#nmSwitch');
      const target = input.value.trim();
      if (!target) { this._setMsg('Paste an ID first', false, '#nmIdMsg'); return; }
      if (target === this.secretId) { this._setMsg('That’s already your ID', false, '#nmIdMsg'); return; }
      const o = btn.textContent; btn.textContent = '…'; btn.disabled = true;
      try {
        await this.setSecretId(target);
        this._refreshCurrent();
        input.value = '';
        if (this._onChanged) this._onChanged(this.getPublicName());
        this._setMsg(`Switched — you’re now ${this.getPublicName()}`, true, '#nmIdMsg');
      } catch (e) {
        this._setMsg(e.message || 'Could not switch', false, '#nmIdMsg');
      } finally {
        btn.textContent = o; btn.disabled = false;
      }
    }
  }

  return new SlangAPIClient();
})();
