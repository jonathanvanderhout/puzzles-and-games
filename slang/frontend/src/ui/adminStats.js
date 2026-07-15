// adminStats.js — the admin's read-only statistics modal (Settings → Statistics).
// Purely a viewer over GET /admin/{secret}/stats; the server 403s anyone who
// isn't the admin, so this whole surface is inert for normal accounts.
import { SlangAPI } from '../net/api.js';
import { escapeHtml } from './levelBrowser.js';

let modal = null;

function buildModal(){
  modal = document.createElement('div');
  modal.id = 'adminStatsModal';
  modal.style.cssText = `position:fixed;inset:0;z-index:10000;display:none;
    align-items:center;justify-content:center;background:var(--scrim-modal);
    font-family:system-ui,Segoe UI,Roboto,sans-serif`;
  modal.innerHTML = `
    <div style="background:var(--card-bg);border:var(--card-bw) solid var(--card-border);
      border-radius:var(--card-radius);padding:22px 24px;max-width:520px;width:94%;
      color:var(--ink);max-height:90vh;overflow-y:auto;box-shadow:var(--shadow-card)">
      <h2 style="margin:0 0 14px;font-size:18px;color:var(--accent);display:flex;
        justify-content:space-between;align-items:center">Statistics
        <button id="asClose" style="padding:4px 10px;background:var(--btn-bg);color:var(--ink);
          border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);
          cursor:pointer;font-size:13px">✕</button></h2>
      <div id="asBody" style="font-size:13px"></div>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('#asClose').onclick = ()=>{ modal.style.display = 'none'; };
  modal.addEventListener('click', e=>{ if(e.target === modal) modal.style.display = 'none'; });
}

// a row of big-number tiles: [{n, lbl}]
function tiles(items){
  return `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px">` +
    items.map(t=>`<div style="flex:1;min-width:90px;background:var(--bg2);
      border:1px solid var(--line);border-radius:var(--r-md);padding:10px;text-align:center">
      <div style="font-size:20px;font-weight:700;color:var(--accent);font-variant-numeric:tabular-nums">${t.n}</div>
      <div style="font-size:10.5px;opacity:.6;margin-top:2px">${t.lbl}</div></div>`).join('') +
    `</div>`;
}
function table(rows, cols){
  if(!rows.length) return `<div style="opacity:.55;margin:4px 0 14px">Nothing yet.</div>`;
  return `<table style="width:100%;border-collapse:collapse;margin:4px 0 14px;font-size:12px">
    <tr>${cols.map(c=>`<th style="text-align:left;padding:4px 6px;opacity:.55;
      font-weight:600;border-bottom:1px solid var(--line)">${c.h}</th>`).join('')}</tr>` +
    rows.map(r=>`<tr>${cols.map(c=>`<td style="padding:4px 6px;border-bottom:1px solid var(--line)">
      ${c.f(r)}</td>`).join('')}</tr>`).join('') + `</table>`;
}
const label = (s)=>`<div style="font-size:11px;text-transform:uppercase;letter-spacing:.5px;
  opacity:.6;margin-top:4px">${s}</div>`;

export async function showAdminStats(){
  if(!modal) buildModal();
  const body = modal.querySelector('#asBody');
  body.innerHTML = '<div style="opacity:.6;padding:20px 0">Loading…</div>';
  modal.style.display = 'flex';
  let d;
  try{ d = await SlangAPI.getAdminStats(); }
  catch(e){
    body.innerHTML = `<div style="color:#ff9a9a;padding:12px 0">${escapeHtml(e.message || 'Could not load stats')}</div>`;
    return;
  }
  const ev = d.interactions.by_event || {};
  body.innerHTML =
    label('Players') +
    tiles([{n:d.users.total, lbl:'total'}, {n:d.users.active_7d, lbl:'active (7d)'},
           {n:d.users.new_7d, lbl:'new (7d)'}]) +
    label('Levels') +
    tiles([{n:d.levels.total, lbl:'total'}, {n:d.levels.published, lbl:'published'},
           {n:d.levels.featured, lbl:'featured'}, {n:d.levels.new_7d, lbl:'new (7d)'}]) +
    label('Plays') +
    tiles([{n:d.interactions.total, lbl:'events'}, {n:d.interactions.last_7d, lbl:'events (7d)'},
           {n:ev.complete||0, lbl:'wins'}, {n:ev.death||0, lbl:'deaths'}]) +
    label('Most played levels') +
    table(d.top_levels, [
      {h:'Level',   f:r=>escapeHtml(r.title || 'Untitled') + (r.featured ? ' ✦' : '')},
      {h:'By',      f:r=>escapeHtml(r.creator_name || '?')},
      {h:'Plays',   f:r=>r.plays ?? 0},
      {h:'Wins',    f:r=>r.completes ?? 0},
    ]) +
    label('Most active players') +
    table(d.top_players, [
      {h:'Player',      f:r=>escapeHtml(r.public_name || '?')},
      {h:'Plays',       f:r=>r.plays ?? 0},
      {h:'Wins',        f:r=>r.completes ?? 0},
      {h:'Last played', f:r=>escapeHtml((r.last_played_at || '').slice(0, 10))},
    ]);
}
