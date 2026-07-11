import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { SlangAPI } from './net/api.js';
import { Tree, BIOMES } from './render/tree.js';
import {
  MATERIALS, PORTAL_COLS,
  drawSpikeFringe, drawAxolotl, drawWoodPeg, drawWindApple,
  drawCoin, drawWindCoin, drawPortalRing, drawEnemyBall, drawAppleSprite,
} from './render/art.js';
import { Designer } from './designer.js';
import { polyCentroid, pointInPoly, triangulate, polyWorldVerts, distToSeg } from './game/geometry.js';
import { PARAMS, P, DEFAULTS } from './config/params.js';
import { STYLE, PRESETS } from './config/theme.js';
import { sfx, toggleMute } from './audio/sfx.js';
import { G, persistCustom, ALL } from './state.js';
import { cv, ctx, W, H, S, mx, my, DT, START, CAM_LINE, SPIKE_H, FLY, GROUPS, PORTAL_R, trunksFor } from './core.js';
import { trackEvent, ownedRecordForWin, coreSig, cleanLevel, apiPublishRecord, syncLevelToApi } from './net/tracking.js';
import {
  cancelAim, surfaceAnchor, nearSurface, followAnchor, release, clampAim,
  puff, burst, attach, reachedExit, win, showPublishOnWin,
  patrolOffset, portalHop,
} from './game/mechanics.js';
import { genPegsUpTo, genFlyUpTo, reset, manualReset } from './game/generate.js';
import { startReplay } from './game/replay.js';
import { exportReplayVideo, abortExport, videoSupported } from './game/videoExport.js';
import { startAutoShot, setAuto, autoBtn } from './game/autoclimb.js';
import { frame } from './game/loop.js';
import { buildLevelSelect, registerBrowserRefresh } from './ui/levelBrowser.js';
import { registerWinButtons, setVideoSupported } from './ui/winScreen.js';
import { hydrateIcons, icon } from './ui/icons.js';
import { hydrateSprites } from './ui/sprites.js';
import './input/pointer.js';   // side-effect: pointer/keyboard/reset/again wiring
await RAPIER.init();


// PARAMS/P/DEFAULTS live in config/params.js; P is the live tuning table the
// game reads at use-site, mutated in place by the sliders below.
// MATERIALS comes from art.js — shared with the level designer.
//
// All the mutable game state (levels, world contents, climb/camera, run stats,
// physics handles, launch state machine) lives in state.js as the `G` object.
// See there for the field-by-field notes on what each holds. Comments below stay
// with the code that reads/writes each field.

// The shipped campaign is NOT hardcoded — it lives as one JSON file per level in
// the API's game_levels/ dir, fetched on load by loadGameLevels() into G.LEVELS.
// Each level carries a `slug` (its filename) used as its interaction-tracking id.

// G.customLevels, persistCustom(), and ALL() all live in state.js.




// Interaction tracking + publishing (slugify, currentLevelRef, trackEvent,
// coreSig, ownedRecordForWin, cleanLevel, apiPublishRecord, syncLevelToApi) live
// in net/tracking.js.


// -------------------------------------------------------------------
// App-shell navigation: four full-screen views (home / play / levels /
// settings) live under one persistent app bar and are swapped by
// body[data-view]. The bar shows a Back arrow on every view except Home,
// a context title/tally in the middle, and the fullscreen toggle always.
// The game loop pauses itself unless Play is showing (see frame() in
// game/loop.js), so the world stays warm without simulating.
// -------------------------------------------------------------------
const VIEW_LABELS = { levels: 'Levels', settings: 'Settings' };
function setView(v){
  document.body.dataset.view = v;
  document.getElementById('barLabel').textContent = VIEW_LABELS[v] || '';
  if(v === 'home') document.getElementById('homeBest').textContent = G.bestH;  // refresh the menu stat
}
function goPlay(){ setView('play'); }
function goHome(){ abortExport(); setView('home'); }   // leaving Play discards an in-flight video
// Back returns to the front door — every non-home view sits one level in —
// except while playtesting a level you're designing, where "back" means back
// to the editor you came from (reopening it restores the level under test).
document.getElementById('barBack').onclick = ()=>{
  if(G.testing){ editBtn.click(); return; }
  goHome();
};
document.addEventListener('keydown', e=>{
  const v = document.body.dataset.view;
  if(e.key==='Escape' && (v==='levels' || v==='settings')) goHome();
});

// the toggle's three keys map onto (gameMode, endlessKind)
function modeKey(){ return G.gameMode==='levels' ? 'levels' : G.endlessKind; }
function syncModeUI(){
  const lv = G.gameMode==='levels';
  const key = modeKey();                       // 'fling' | 'fly' | 'levels'
  // home mode cards reflect the CURRENT mode (harmless while Play is showing)
  for(const b of document.querySelectorAll('#modeCards [data-mode]')){
    const on = b.dataset.mode === key;
    b.classList.toggle('on', on);
  }
  document.getElementById('pegBox').style.display = lv ? '' : 'none';
  document.getElementById('endlessBox').style.display = lv ? 'none' : '';
  // the auto-climber only understands apple-fling; hide it in fly & levels
  autoBtn.style.display = (!lv && G.endlessKind==='fling') ? '' : 'none';
}
function setMode(mode){
  const nextGame = mode==='levels' ? 'levels' : 'endless';
  const nextKind = mode==='fly' ? 'fly' : 'fling';
  // already exactly here (and nothing overriding) → no-op
  if(nextGame===G.gameMode && (nextGame==='levels' || nextKind===G.endlessKind)
     && !G.testing && !G.communityLevel) return;
  G.gameMode = nextGame;
  G.endlessKind = nextKind;
  G.testing = false;
  G.communityLevel = null;
  if(G.designing){ Designer.close(); G.designing = false; }
  if(G.gameMode!=='endless' || G.endlessKind!=='fling') setAuto(false);   // auto is fling-only
  syncModeUI();
  reset();
}
// Home mode cards: pick a mode and enter the Play screen. Picking the mode you
// were already in restarts it fresh (setMode no-ops when the mode is unchanged),
// so leaving and re-entering always begins a new attempt rather than resuming.
function pickMode(mode){
  const fresh = mode !== modeKey();
  setMode(mode);              // rebuilds the world when the mode actually changes
  if(!fresh) manualReset();   // same mode → force a clean restart
  goPlay();
}
for(const b of document.querySelectorAll('#modeCards [data-mode]'))
  b.onclick = ()=> pickMode(b.dataset.mode);
// the Levels card opens the browser; choosing a level enters Play (see playIndex)
document.getElementById('levelsCard').onclick = ()=> cmOpen();

// Sound (sfx table + mute state) lives in audio/sfx.js.
document.getElementById('mute').onclick = (e)=>{
  const m = toggleMute();
  e.currentTarget.innerHTML = (m ? icon('volume-x') : icon('volume-2')) + (m ? ' Muted' : ' Sound');
};

// Fullscreen — the game plays best without the mobile browser chrome eating
// screen space and hijacking edge swipes. Toggling must happen inside the tap.
const fsBtn = document.getElementById('fsBtn');
const fsTarget = document.documentElement;
fsBtn.onclick = ()=>{
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if(fsEl){
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else {
    (fsTarget.requestFullscreen || fsTarget.webkitRequestFullscreen)?.call(fsTarget);
  }
};
document.addEventListener('fullscreenchange', ()=>{
  const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
  fsBtn.innerHTML = icon(on ? 'minimize' : 'maximize');   // icon-only button in the bar
  fsBtn.title = on ? 'Exit fullscreen' : 'Fullscreen';
});

// Settings view — the peripheral utilities (sound, profile) live here, reached
// from the Home screen's Settings button. Fullscreen moved to the app bar.
document.getElementById('settingsBtn').onclick = ()=> setView('settings');

// player identity: the clickable name (shown on levels they share). Falls back
// to a local "Guest" label if the API is unreachable — the game never blocks.
const nameBtn = document.getElementById('nameBtn');
function refreshNameBtn(){
  const name = SlangAPI && SlangAPI.getPublicName();
  // icon is trusted markup; the name is user-set, so keep it a text node
  nameBtn.innerHTML = icon('user') + ' ';
  nameBtn.append(name || 'Guest');
}
nameBtn.onclick = ()=>{
  if(!SlangAPI) return;
  if(!SlangAPI.getPublicName()){        // offline / not yet initialised — retry
    SlangAPI.initUser().then(refreshNameBtn);
    return;
  }
  SlangAPI.showNameChanger(()=> refreshNameBtn());
};
refreshNameBtn();
if(SlangAPI) SlangAPI.initUser().then(refreshNameBtn).catch(()=>{});











// -------------------------------------------------------------------
// Tuning panel wiring
// -------------------------------------------------------------------
function applyLive(k){
  // apply parameters that can change without rebuilding the world
  if(!G.world) return;
  if(k.startsWith('mat_')){
    // write back into MATERIALS, then retouch every live collider of that
    // material (walls with a mat, and all designer polygons)
    const [, mk, prop] = k.split('_');
    MATERIALS[mk][prop] = P[k];
    const M = MATERIALS[mk];
    for(const w of G.wallColliders){
      if(w.mat !== mk) continue;
      w.col.setFriction(M.friction);
      w.col.setRestitution(M.restitution);
    }
    for(const pb of G.polyBodies){
      if((pb.def.mat || 'stone') !== mk) continue;
      for(let i=0;i<pb.body.numColliders();i++){
        const c = pb.body.collider(i);
        c.setFriction(M.friction);
        c.setRestitution(M.restitution);
        c.setDensity(M.density);   // recomputes mass on dynamic bodies
      }
    }
    return;
  }
  switch(k){
    case 'restitution':
      G.headCollider.setRestitution(P.restitution);
      G.wallColliders.forEach(w=>{ if(!w.mat) w.col.setRestitution(P.restitution); }); break;
    case 'friction':
      G.headCollider.setFriction(P.friction); break;
    case 'floorFriction':
      G.wallColliders.forEach(w=>{ if(!w.mat) w.col.setFriction(P.floorFriction); }); break;
    case 'rollResist':
      G.head.setAngularDamping(P.rollResist); break;
    case 'airDrag':
      if(G.state.mode==='flying' || G.state.mode==='grounded') G.head.setLinearDamping(P.airDrag); break;
    case 'ropeDamp':
      if(G.state.mode==='resting') G.head.setLinearDamping(P.ropeDamp); break;
    case 'headRadius':
      G.world.removeCollider(G.headCollider, true);
      G.headCollider = G.world.createCollider(
        RAPIER.ColliderDesc.ball(P.headRadius).setRestitution(P.restitution).setFriction(P.friction), G.head);
      break;
    // gravity handled per-frame; launch/stretch/hang/grab/etc read live at use-site
  }
}

function buildSliders(){
  for(const [grp, list] of Object.entries(PARAMS)){
    const host = document.getElementById('grp-'+grp);
    for(const p of list){
      const row = document.createElement('div'); row.className='row';
      const lab = document.createElement('label'); lab.textContent = p.label;
      const val = document.createElement('span'); val.className='val';
      const inp = document.createElement('input');
      inp.type='range'; inp.min=p.min; inp.max=p.max; inp.step=p.step; inp.value=P[p.k];
      const fmt = x => (p.step<1 ? Number(x).toFixed(2) : String(x));
      val.textContent = fmt(P[p.k]);
      inp.addEventListener('input', ()=>{
        P[p.k] = parseFloat(inp.value);
        val.textContent = fmt(P[p.k]);
        applyLive(p.k);
      });
      p._inp = inp; p._val = val; p._fmt = fmt;
      row.append(lab, val, inp);
      host.appendChild(row);
    }
  }
  document.getElementById('defBtn').onclick = ()=>{
    for(const g of Object.values(PARAMS)) for(const p of g){
      P[p.k] = DEFAULTS[p.k]; p._inp.value = DEFAULTS[p.k]; p._val.textContent = p._fmt(DEFAULTS[p.k]);
      // sync MATERIALS before the world rebuild bakes them into colliders
      if(p.k.startsWith('mat_')){
        const [, mk, prop] = p.k.split('_');
        MATERIALS[mk][prop] = P[p.k];
      }
    }
    reset();
  };
  document.getElementById('copyBtn').onclick = ()=>{
    const lines = Object.entries(P).map(([k,v])=>`  ${k}: ${v},`).join('\n');
    navigator.clipboard?.writeText(`const P = {\n${lines}\n};`);
    const b = document.getElementById('copyBtn'); const o=b.textContent;
    b.textContent='Copied!'; setTimeout(()=>b.textContent=o, 900);
  };
}

// The Style tab: the visual twin of buildSliders(). Each STYLE entry is a CSS
// custom property on :root — colours get a native swatch, numbers a slider —
// and editing writes straight to documentElement.style so the whole app
// re-themes live. Defaults are snapshotted from the authored :root values here.
const root = document.documentElement;
function buildStyleControls(){
  const host = document.getElementById('styleGroups');
  const css = getComputedStyle(root);
  const defaults = {};
  for(const [grp, list] of Object.entries(STYLE)){
    const h = document.createElement('h2'); h.textContent = grp; host.appendChild(h);
    for(const s of list){
      const cur = css.getPropertyValue(s.k).trim();
      defaults[s.k] = cur;
      const row = document.createElement('div'); row.className = 'row';
      const lab = document.createElement('label'); lab.textContent = s.label;
      if(s.type === 'color'){
        row.classList.add('rowC');
        const inp = document.createElement('input');
        inp.type = 'color'; inp.value = cur;
        inp.addEventListener('input', ()=> root.style.setProperty(s.k, inp.value));
        s._inp = inp;
        row.append(lab, inp);
      } else {
        const unit = s.unit || '';
        const val = document.createElement('span'); val.className = 'val';
        const inp = document.createElement('input');
        inp.type='range'; inp.min=s.min; inp.max=s.max; inp.step=s.step;
        inp.value = parseFloat(cur);
        val.textContent = inp.value + unit;
        inp.addEventListener('input', ()=>{
          val.textContent = inp.value + unit;
          root.style.setProperty(s.k, inp.value + unit);
        });
        s._inp = inp; s._val = val; s._unit = unit;
        row.append(lab, val, inp);
      }
      host.appendChild(row);
    }
  }
  document.getElementById('defStyleBtn').onclick = ()=>{
    for(const list of Object.values(STYLE)) for(const s of list){
      root.style.setProperty(s.k, defaults[s.k]);
      if(s.type === 'color') s._inp.value = defaults[s.k];
      else { s._inp.value = parseFloat(defaults[s.k]); s._val.textContent = s._inp.value + s._unit; }
    }
  };
  // Presets: apply a whole look at once, keeping the controls above in sync
  // so any preset can be used as a starting point for further tweaking.
  const presetHost = document.getElementById('stylePresets');
  for(const p of PRESETS){
    const b = document.createElement('button');
    b.textContent = p.name;
    b.onclick = ()=>{
      for(const list of Object.values(STYLE)) for(const s of list){
        const v = p.values[s.k];
        if(v === undefined) continue;
        root.style.setProperty(s.k, v);
        if(s.type === 'color') s._inp.value = v;
        else { s._inp.value = parseFloat(v); s._val.textContent = s._inp.value + s._unit; }
      }
    };
    presetHost.appendChild(b);
  }
  document.getElementById('copyStyleBtn').onclick = ()=>{
    const cs = getComputedStyle(root);
    const lines = Object.values(STYLE).flat()
      .map(s => `  ${s.k}: ${cs.getPropertyValue(s.k).trim()};`).join('\n');
    navigator.clipboard?.writeText(`:root{\n${lines}\n}`);
    const b = document.getElementById('copyStyleBtn'); const o=b.textContent;
    b.textContent='Copied!'; setTimeout(()=>b.textContent=o, 900);
  };
}

// Physics ⇄ Style switch: show one pane, highlight its tab
function wirePanelTabs(){
  const tabP = document.getElementById('tabPhysics'), tabS = document.getElementById('tabStyle');
  const paneP = document.getElementById('panelPhysics'), paneS = document.getElementById('panelStyle');
  const show = style => {
    paneP.style.display = style ? 'none' : '';
    paneS.style.display = style ? '' : 'none';
    tabP.classList.toggle('on', !style);
    tabS.classList.toggle('on', style);
  };
  tabP.onclick = ()=> show(false);
  tabS.onclick = ()=> show(true);
}

// Levels are now browsed through the "☰ Levels" modal (Campaign / Community /
// Yours) rather than a dropdown. buildLevelSelect() (in ui/levelBrowser.js) just
// refreshes that browser if it happens to be open (e.g. after saving/removing a
// custom level). We own the render (cmRenderSource), so we register it there.
registerBrowserRefresh(() => {
  if(document.body.dataset.view === 'levels') cmRenderSource();
});

// Pull the shipped campaign from the API (one JSON file per level, server-side).
// Best-effort: if the server is unreachable the campaign is just empty and the
// game still plays endless + local custom levels.
async function loadGameLevels(){
  if(!SlangAPI) return;
  try{
    const r = await SlangAPI.getGameLevels();
    G.LEVELS = (r.levels || []).map(l => ({...(l.level_data || {}),
      name: (l.level_data && l.level_data.name) || l.title || l.slug,
      slug: l.slug}));
    buildLevelSelect();
    if(G.gameMode==='levels' && !G.testing) reset();   // refresh if already in levels mode
  }catch(e){ /* offline — no campaign, game still fully playable */ }
}
loadGameLevels();

// ===================================================================
// Level browser — one modal, three sources of levels:
//   Campaign  — the shipped LEVELS (played by index into ALL())
//   Community — other players' published levels (SlangAPI.getLevels + getLevel,
//               played via communityLevel so stats land on the server level_id)
//   Yours     — your own local custom levels (also indices into ALL())
// ===================================================================
function playCommunityLevel(rec){        // rec: {apiId, data, title, creator}
  if(G.designing){ Designer.close(); G.designing = false; }
  G.communityLevel = rec;
  G.testing = false;
  G.gameMode = 'levels';
  setAuto(false);
  syncModeUI();
  reset();
  goPlay();
}
// play a level that lives in ALL() (a campaign level or one of your customs)
function playIndex(idx){
  G.communityLevel = null;
  G.testing = false;
  if(G.designing){ Designer.close(); G.designing = false; }
  G.gameMode = 'levels';
  setAuto(false);
  G.level = Math.max(0, Math.min(idx, ALL().length - 1));
  syncModeUI();
  reset();
  goPlay();
}

const cmList  = document.getElementById('cmList');
const cmMsg   = document.getElementById('cmMsg');
const cmSorts = document.getElementById('cmSorts');
let cmSource = 'campaign';               // 'campaign' | 'community' | 'mine'
let cmSort = 'new', cmReqToken = 0;
let cmLevels = [];                        // the community list currently rendered (for "Next level")

function escapeHtml(s){
  return String(s==null ? '' : s).replace(/[&<>"']/g,
    c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function cmPct(rate){ return rate==null ? '—' : Math.round(rate*100)+'%'; }
function cmShowMsg(text){
  cmMsg.textContent = text;
  cmMsg.style.display = text ? '' : 'none';
  if(text) cmList.innerHTML = '';
}
// is ALL()[idx] the level currently loaded? (used to mark the active card)
function cmIsCurrent(idx){
  return G.gameMode==='levels' && !G.testing && !G.communityLevel && G.level===idx;
}
// a lightweight card for campaign / your levels: title + optional badge + play
function cmSimpleCard({title, badge, current, onPlay, ariaLabel}){
  const card = document.createElement('button');
  card.className = 'cmCard' + (current ? ' current' : '');
  card.setAttribute('aria-label', ariaLabel || ('Play ' + title));
  const badgeHtml = badge ? ` <span class="cmBadge ${badge.cls}">${escapeHtml(badge.text)}</span>` : '';
  card.innerHTML =
    `<div class="meta"><div class="title">${escapeHtml(title)}${badgeHtml}</div></div>` +
    `<div class="cmGo" aria-hidden="true">${icon('chevron-right')}</div>`;
  card.onclick = ()=> onPlay();   // onPlay (playIndex) switches to the Play view
  return card;
}

// --- source: Campaign ---
function cmRenderCampaign(){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  if(!G.LEVELS.length){
    cmShowMsg(SlangAPI ? 'Loading campaign…' : 'Campaign is unavailable offline.');
    return;
  }
  G.LEVELS.forEach((L,i)=>{
    const current = cmIsCurrent(i);
    cmList.appendChild(cmSimpleCard({
      title: `${i+1}. ${L.name || 'Level'}`,
      badge: current ? {cls:'now', text:'Now'} : null,
      current, onPlay: ()=> playIndex(i),
    }));
  });
}

// --- source: Yours (local custom levels) ---
function cmRenderMine(){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  if(!G.customLevels.length){
    cmShowMsg('You haven’t made any levels yet — tap “Make a level” to build one.');
    return;
  }
  G.customLevels.forEach((L,i)=>{
    const idx = G.LEVELS.length + i;
    const current = cmIsCurrent(idx);
    cmList.appendChild(cmSimpleCard({
      title: L.name || 'Untitled',
      badge: L.published ? {cls:'pub', text:'Published'} : {cls:'draft', text:'Draft'},
      current, onPlay: ()=> playIndex(idx),
      ariaLabel: `Play your level ${L.name || 'Untitled'} (${L.published ? 'published' : 'draft'})`,
    }));
  });
}

// --- source: Community (published by other players, with stats) ---
function cmRenderCommunity(levels){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  cmLevels = levels;                        // remember the list so "Next level" can walk it
  if(!levels.length){ cmShowMsg('No published levels yet — be the first to publish one!'); return; }
  levels.forEach((lv, i)=>{
    const card = document.createElement('button');
    card.className = 'cmCard';
    card.setAttribute('aria-label',
      `Play ${lv.title || 'Untitled'} by ${lv.creator_name || 'Unknown'} — `
      + `${lv.plays||0} plays, ${cmPct(lv.win_rate)} win rate`);
    card.innerHTML = `
      <div class="meta">
        <div class="title">${escapeHtml(lv.title || 'Untitled')}</div>
        <div class="by">by ${escapeHtml(lv.creator_name || 'Unknown')}</div>
      </div>
      <div class="stats">
        <div><span class="n">${lv.plays||0}</span><span class="lbl">plays</span></div>
        <div><span class="n">${cmPct(lv.win_rate)}</span><span class="lbl">win rate</span></div>
        <div><span class="n">${lv.failures||0}</span><span class="lbl">failures</span></div>
      </div>`;
    card.onclick = ()=> cmPlayCommunity(i);
    cmList.appendChild(card);
  });
}
async function cmLoadCommunity(sort){
  cmSort = sort;
  for(const b of cmSorts.querySelectorAll('button')){
    const on = b.dataset.sort===sort;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  if(!SlangAPI){ cmShowMsg('Community levels need a connection.'); return; }
  cmShowMsg('Loading…');
  const token = ++cmReqToken;
  try{
    const r = await SlangAPI.getLevels({sort, limit:50});
    if(token!==cmReqToken) return;             // superseded by a newer request/tab switch
    cmRenderCommunity(r.levels || []);
  }catch(e){
    if(token!==cmReqToken) return;
    cmShowMsg('Could not reach the server — try again later.');
  }
}
async function cmPlayCommunity(idx){
  const lv = cmLevels[idx];
  if(!lv) return;
  cmShowMsg('Loading level…');
  const token = ++cmReqToken;
  try{
    const full = await SlangAPI.getLevel(lv.level_id);
    if(token!==cmReqToken) return;
    // snapshot the list you launched from so the win screen can walk it
    G.communityList = cmLevels.map(l=>({level_id:l.level_id, title:l.title}));
    G.communityIdx = idx;
    playCommunityLevel({ apiId: full.level_id, data: full.level_data,
      title: full.title || lv.title, creator: full.creator_name });
  }catch(e){
    if(token!==cmReqToken) return;
    cmShowMsg('Could not load that level — try again.');
  }
}
// win-screen "Next level" for community play: advance through the snapshotted list
async function playNextCommunity(){
  const nx = G.communityIdx + 1;
  const entry = G.communityList[nx];
  if(!entry) return;
  try{
    const full = await SlangAPI.getLevel(entry.level_id);
    G.communityIdx = nx;
    playCommunityLevel({ apiId: full.level_id, data: full.level_data,
      title: full.title || entry.title, creator: full.creator_name });
  }catch(e){ /* couldn't load the next one — leave the win screen up */ }
}

// render whichever source is active; only Community shows the sort tabs
function cmRenderSource(){
  cmSorts.style.display = cmSource==='community' ? 'flex' : 'none';
  if(cmSource==='campaign') cmRenderCampaign();
  else if(cmSource==='mine') cmRenderMine();
  else cmLoadCommunity(cmSort);
}
function cmSelectSource(src){
  cmSource = src;
  for(const b of document.querySelectorAll('#cmTabs button')){
    const on = b.dataset.src===src;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  cmReqToken++;                                  // cancel any in-flight community fetch
  cmRenderSource();
}
function cmOpen(){
  setView('levels');
  cmSelectSource(cmSource);                       // re-render the last-used source
}
// Win-screen actions. "Next level" depends on which list you're playing: a
// community level walks the browsed community list; campaign / your-own levels
// advance by index through ALL(). win() only shows the button when a next exists.
registerWinButtons({
  tryAgain: () => reset(),                    // replay the level you just beat
  next: () => { G.communityLevel ? playNextCommunity() : playIndex(G.level + 1); },
  browse: cmOpen,
  editLevel: () => editBtn.click(),           // testing → jump back to the editor
  watchReplay: startReplay,                   // re-simulate the recorded attempt
  shareVideo: exportReplayVideo,              // …and render that re-simulation to an mp4
});
setVideoSupported(videoSupported());          // gates the Share video button

for(const b of document.querySelectorAll('#cmTabs button'))
  b.onclick = ()=> cmSelectSource(b.dataset.src);
for(const b of cmSorts.querySelectorAll('button')){
  b.setAttribute('role', 'tab');
  b.onclick = ()=> cmLoadCommunity(b.dataset.sort);
}
// note: the Levels view is opened from the Home card and the win screen
// (registerWinButtons.browse); Back/Escape leave it (see setView wiring above).

// ===================================================================
// Designer wiring — the rich editor itself lives in designer.js
// ===================================================================
function finalizeLevel(lvl){
  return {
    name: (lvl.name||'').trim() || 'Untitled',
    w: lvl.w, h: lvl.h,
    biome: lvl.biome || 'orchard',
    trunks: trunksFor(lvl.w),
    custom: true,
    pegs: lvl.pegs.map(p=>({
      x:p.x, y:p.y,
      type: (p.type==='wood' || p.type==='wind') ? p.type : undefined,
      patrol: keepPatrol(p.patrol),
    })),
    exit: {...lvl.exit},
    polys: (lvl.polys||[]).map(pl=>({
      verts: pl.verts.map(v=>({x:v.x, y:v.y})),
      mat: pl.mat, body: pl.body||'static',
      patrol: keepPatrol(pl.patrol),
      pin: keepPin(pl), motor: keepMotor(pl),
      att: keepAtt(pl), attMotor: keepAttMotor(pl),
    })),
    balls: (lvl.balls||[]).map(b=>({
      x:b.x, y:b.y, r:b.r||0.6,
      mat: b.mat, body: b.body||'static',
      patrol: keepPatrol(b.patrol),
      pin: keepPin(b), motor: keepMotor(b),
      att: keepAtt(b), attMotor: keepAttMotor(b),
    })),
    circles: (lvl.circles||[]).map(c=>({x:c.x, y:c.y, r:c.r||0.45})),
    portals: (lvl.portals||[]).map(q=>({a:{x:q.a.x, y:q.a.y}, b:{x:q.b.x, y:q.b.y}})),
    coins: (lvl.coins||[]).map(c=>({
      x:c.x, y:c.y,
      type: c.type==='wind' ? 'wind' : undefined,   // red is the default
      patrol: keepPatrol(c.patrol),
    })),
  };
}
// keep a patrol if it actually goes anywhere (waypoint list or legacy dx/dy)
function keepPatrol(p){
  if(!p) return undefined;
  if(p.pts && p.pts.length) return {pts:p.pts.map(q=>({...q})), speed:p.speed, loop:!!p.loop};
  return (p.dx || p.dy) ? {...p} : undefined;
}
// a spinner pin (and its motor) only mean anything on a dynamic body
function keepPin(o){
  return (o.body==='dynamic' && o.pin) ? {x:o.pin.x, y:o.pin.y} : undefined;
}
function keepMotor(o){
  return (o.body==='dynamic' && o.pin && o.motor && o.motor.speed)
    ? {speed:o.motor.speed} : undefined;
}
// an attachment point (the arm's shape-side joint) needs a pin to hang from
function keepAtt(o){
  return (o.body==='dynamic' && o.pin && o.att) ? {x:o.att.x, y:o.att.y} : undefined;
}
function keepAttMotor(o){
  return (o.body==='dynamic' && o.pin && o.att && o.attMotor && o.attMotor.speed)
    ? {speed:o.attMotor.speed} : undefined;
}
const editBtn = document.getElementById('editBtn');
editBtn.onclick = ()=>{
  if(G.designing){ Designer.close(); G.designing = false; syncModeUI(); return; }
  G.designing = true;
  G.communityLevel = null;   // leave community-play when opening the editor
  Designer.open({
    // No `level` is passed: opening the editor always resumes your in-progress
    // draft (kept in-memory and mirrored to localStorage). Pulling in a
    // different level is an explicit choice made through the editor's own level
    // importer (see `browse` below) — playing a level no longer clobbers your work.
    store: {
      list: ()=> G.customLevels,
      save(lvl){
        const clean = finalizeLevel(lvl);          // pure level_data, no bookkeeping
        const i = G.customLevels.findIndex(c=>c.name===clean.name);
        const prev = i>=0 ? G.customLevels[i] : null;
        // a fresh save means the level may have changed → must be re-won before
        // it can be (re)published; keep the apiId/published from the prior save
        const rec = {...clean, apiId: prev && prev.apiId,
                     published: prev ? !!prev.published : false, beaten:false};
        if(i>=0) G.customLevels[i] = rec; else G.customLevels.push(rec);
        persistCustom();
        buildLevelSelect();
        syncLevelToApi(rec, clean);                // every save goes to the API
        return rec.name;
      },
      // flip a saved+beaten draft to published; returns a promise
      publish(name){
        return apiPublishRecord(G.customLevels.find(c=>c.name===name));
      },
      // publish status for the designer's button (by level name)
      status(name){
        const rec = G.customLevels.find(c=>c.name===name);
        if(!rec) return {saved:false, beaten:false, published:false};
        return {saved:!!rec.apiId, beaten:!!rec.beaten, published:!!rec.published};
      },
      remove(name){
        const i = G.customLevels.findIndex(c=>c.name===name);
        if(i>=0){
          G.customLevels.splice(i,1);
          persistCustom();
          G.level = Math.min(G.level, ALL().length-1);
          buildLevelSelect();
        }
      },
    },
    // Feeds the editor's level importer — the same three sources as the main
    // level selector (Campaign / Community / Yours). "Yours" reuses store.list()
    // above; these expose the two that live outside the local custom store.
    browse: {
      campaign: ()=> G.LEVELS.map((L,i)=>({ title:`${i+1}. ${L.name||'Level'}`, data:L })),
      // list published community levels for the given sort ('new'|'played'|…)
      async community(sort){
        if(!SlangAPI) throw new Error('offline');
        const r = await SlangAPI.getLevels({ sort, limit:50 });
        return (r.levels||[]).map(lv=>({
          id: lv.level_id, title: lv.title||'Untitled', by: lv.creator_name||'Unknown',
          stats: { plays: lv.plays||0, win: cmPct(lv.win_rate), fail: lv.failures||0 },
        }));
      },
      // community cards carry only metadata; fetch the full level_data on click
      async communityData(id){
        const full = await SlangAPI.getLevel(id);
        return full.level_data;
      },
    },
    onTest(lvl){
      G.designing = false;
      G.testLevel = finalizeLevel(lvl);
      G.testing = true;
      G.communityLevel = null;
      G.gameMode = 'levels';
      setAuto(false);
      syncModeUI();
      reset();
      goPlay();               // testing a level drops you straight into Play
    },
    onExit(){ G.designing = false; goHome(); },
  });
};

// the tuning-slider panel is a developer tool, not part of the casual UX —
// it only appears when the URL carries ?dev (or #dev)
if(/\bdev\b/.test(location.search) || location.hash==='#dev')
  document.body.classList.add('dev');

hydrateIcons();        // fill <span data-icon> chrome placeholders with Lucide SVG
hydrateSprites();      // fill <span data-sprite> placeholders with game-art canvases
buildLevelSelect();
buildSliders();
buildStyleControls();  // the dev panel's Style tab (colours + button/panel shape)
wirePanelTabs();       // Physics ⇄ Style switch
syncModeUI();          // reflect the starting mode on the home cards
reset();               // build the default (fling) world so Play is ready to enter
goHome();              // ...but the app opens on the Home menu
requestAnimationFrame(frame);
