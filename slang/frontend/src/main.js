import RAPIER from '@dimforge/rapier2d-compat';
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
import { cv, ctx, W, H, S, mx, my, setViewSize, DT, START, CAM_LINE, SPIKE_H, FLY, GROUPS, PORTAL_R, trunksFor } from './core.js';
import { trackEvent, levelRefFor, ownedRecordForWin, coreSig, cleanLevel, apiPublishRecord, syncLevelToApi } from './net/tracking.js';
import { progressFor, syncServerProgress } from './game/progress.js';
import {
  cancelAim, surfaceAnchor, nearSurface, followAnchor, release, clampAim,
  puff, burst, attach, reachedExit, win, showPublishOnWin,
  patrolOffset, portalHop,
} from './game/mechanics.js';
import { genPegsUpTo, genFlyUpTo, reset, manualReset } from './game/generate.js';
import { startReplay, endReplay, currentReplay, loadReplay } from './game/replay.js';
import { exportReplayVideo, abortExport, videoSupported } from './game/videoExport.js';
import { startAutoShot, setAuto, autoBtn } from './game/autoclimb.js';
import { CONTINUOUS_MODES, continuousMode } from './game/modes.js';
import { frame } from './game/loop.js';
import { buildLevelSelect, registerBrowserRefresh, createLevelBrowser } from './ui/levelBrowser.js';
import { createWatchView } from './ui/watch.js';
import { createNextSlide } from './ui/nextSlide.js';
import { isWallMode, initWallMode } from './ui/wall.js';
import { registerWinButtons, setVideoSupported } from './ui/winScreen.js';
import { loadWordBank } from './ui/nameBuilder.js';
import { showAdminStats } from './ui/adminStats.js';
import { hydrateIcons, icon } from './ui/icons.js';
import { hydrateSprites, spriteImg } from './ui/sprites.js';
import { clearTouches } from './input/pointer.js';   // side-effect: pointer/keyboard/reset/again wiring
await RAPIER.init();


// PARAMS/P/DEFAULTS live in config/params.js; P is the live tuning table the
// game reads at use-site, mutated in place by the sliders below.
// MATERIALS comes from art.js: shared with the level designer.
//
// All the mutable game state (levels, world contents, climb/camera, run stats,
// physics handles, launch state machine) lives in state.js as the `G` object.
// See there for the field-by-field notes on what each holds. Comments below stay
// with the code that reads/writes each field.

// The shipped campaign is NOT hardcoded, it lives as one JSON file per level in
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
const VIEW_LABELS = { levels: 'Levels', modes: 'Continuous', watch: 'Watch replays', settings: 'Settings' };
// what the bar names while playing: the loaded level (whatever its source),
// or the continuous mode's name on an endless run
function playLabel(){
  if(G.gameMode==='endless') return continuousMode(G.endlessKind).name;
  if(G.testing) return (G.testLevel && G.testLevel.name) || 'Test';
  if(G.communityLevel) return G.communityLevel.title || '';
  const L = ALL()[G.level];
  return (L && L.name) || '';
}
function setView(v){
  document.body.dataset.view = v;
  document.getElementById('barLabel').textContent =
    v==='play' ? playLabel() : (VIEW_LABELS[v] || '');
  if(v === 'home') document.getElementById('homeBest').textContent = G.bestH;  // refresh the menu stat
}
function goPlay(){ setView('play'); }
// leaving Play discards an in-flight video and ends any running replay,
// G.replaying must never outlive the run it belongs to, or the next level
// (any mode) starts with the old replay still injecting input
function goHome(){ abortExport(); endReplay(); setView('home'); }
// Back steps to the next more fundamental area, not always the front door:
// from Play it returns to the selector you launched from (the level browser
// for level play, the Continuous selector for endless), except while
// playtesting a level you're designing, where "back" means back to the
// editor you came from (reopening it restores the level under test). Every
// other view sits one step off Home.
document.getElementById('barBack').onclick = ()=>{
  // the watch feed cleans up after itself (returns the canvas, restores tuning)
  if(document.body.dataset.view === 'watch'){ watchView.close(); goHome(); return; }
  endReplay();   // backing out of a replayed test run must not leak replay mode
  if(G.testing){ editBtn.click(); return; }
  if(document.body.dataset.view === 'play'){
    abortExport();                            // leaving Play discards an in-flight video
    if(G.gameMode === 'levels') cmOpen();
    else setView('modes');
    return;
  }
  goHome();
};
document.addEventListener('keydown', e=>{
  const v = document.body.dataset.view;
  if(e.key==='Escape' && (v==='levels' || v==='modes' || v==='settings')) goHome();
  if(e.key==='Escape' && v==='watch'){ watchView.close(); goHome(); }
});

// The shared-link id, read ONCE at boot: the mode UI below syncs the address
// bar during setup (clearing ?level=), which would otherwise wipe the deep link
// before loadSharedLevel() ever gets to look at it.
const SHARED_LEVEL_ID = new URLSearchParams(location.search).get('level');
let sharedPending = !!SHARED_LEVEL_ID;

// Keep the address bar shareable: while a server-hosted community level is
// loaded the URL carries ?level=<id>: the exact link the win screen's Share
// button hands out, so copying from the navbar works too. Cleared for every
// other mode. replaceState, so none of this pollutes Back-button history.
function syncLevelUrl(id){
  // don't drop a deep link that's still being fetched, the link stays in the
  // address bar (and survives a reload) until the level loads or fails
  if(!id && sharedPending) return;
  const u = new URL(location.href);
  if(id) u.searchParams.set('level', id);
  else u.searchParams.delete('level');
  history.replaceState(null, '', u);
}

// A "mode key" is either 'levels' or one of the CONTINUOUS_MODES keys (which are
// exactly the G.endlessKind values), so setMode/pickMode take any mode uniformly.
function modeKey(){ return G.gameMode==='levels' ? 'levels' : G.endlessKind; }
function syncModeUI(){
  syncLevelUrl(G.communityLevel ? G.communityLevel.apiId : null);
  const lv = G.gameMode==='levels';
  const key = modeKey();
  // the Continuous selector cards reflect the CURRENT mode (harmless off-screen)
  for(const b of document.querySelectorAll('#modeList [data-mode]'))
    b.classList.toggle('on', b.dataset.mode === key);
  document.getElementById('pegBox').style.display = lv ? '' : 'none';
  document.getElementById('endlessBox').style.display = lv ? 'none' : '';
  // the auto-climber only applies to modes that opt into it (fling-style)
  autoBtn.style.display = (!lv && continuousMode(G.endlessKind).auto) ? '' : 'none';
}
function setMode(mode){
  const nextGame = mode==='levels' ? 'levels' : 'endless';
  // for a continuous mode the key IS the endlessKind, so new modes need no mapping
  const nextKind = mode==='levels' ? G.endlessKind : mode;
  // already exactly here (and nothing overriding) → no-op
  if(nextGame===G.gameMode && (nextGame==='levels' || nextKind===G.endlessKind)
     && !G.testing && !G.communityLevel) return;
  G.gameMode = nextGame;
  G.endlessKind = nextKind;
  G.testing = false;
  G.communityLevel = null;
  if(G.designing){ Designer.close(); G.designing = false; }
  if(G.gameMode!=='endless' || !continuousMode(G.endlessKind).auto) setAuto(false);
  syncModeUI();
  reset();
}
// Pick a mode and enter the Play screen. Picking the mode you were already in
// restarts it fresh (setMode no-ops when the mode is unchanged), so leaving and
// re-entering always begins a new attempt rather than resuming.
function pickMode(mode){
  const fresh = mode !== modeKey();
  setMode(mode);              // rebuilds the world when the mode actually changes
  if(!fresh) manualReset();   // same mode → force a clean restart
  goPlay();
}
// Build the Continuous selector's cards from the mode registry, so adding a mode
// in game/modes.js surfaces here automatically. Same .modeCard look as home.
function buildModeCards(){
  const list = document.getElementById('modeList');
  list.innerHTML = '';
  for(const m of CONTINUOUS_MODES){
    const card = document.createElement('button');
    card.className = 'modeCard';
    card.dataset.mode = m.key;
    card.setAttribute('aria-label', `Play ${m.name}: ${m.desc}`);
    card.innerHTML =
      `<span class="mcIcon">${spriteImg(m.sprite, 30)}</span>` +
      `<span class="mcText"><span class="mcName">${m.name}</span>` +
      `<span class="mcDesc">${m.desc}</span></span>` +
      `<span class="mcGo" aria-hidden="true">▶</span>`;
    card.onclick = ()=> pickMode(m.key);
    list.appendChild(card);
  }
  syncModeUI();               // mark the active mode
}
buildModeCards();
// Home cards open a selector; choosing an entry enters Play. Continuous lists the
// endless modes; Levels opens the level browser (see playIndex). The Continuous
// card is commented out of index.html for now, so bind it only if it's there.
document.getElementById('continuousCard')?.addEventListener('click', ()=> setView('modes'));
document.getElementById('levelsCard').onclick = ()=> cmOpen();

// Sound (sfx table + mute state) lives in audio/sfx.js.
document.getElementById('mute').onclick = (e)=>{
  const m = toggleMute();
  e.currentTarget.innerHTML = (m ? icon('volume-x') : icon('volume-2')) + (m ? ' Muted' : ' Sound');
};

// Fullscreen: the game plays best without the mobile browser chrome eating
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

// Wide view (desktop experiment): the canvas fills the whole area under the
// bar and core.js resizes its backing store to match, so everything draws at
// the phone-format size but the viewport shows more world. The world itself is
// still generated at phone size (core baseMX/baseMY), desktop sees more, it
// doesn't get more.
const wideBtn = document.getElementById('wideBtn');
const playArea = document.getElementById('playArea');
let wideView = false;
function applyWideView(){
  document.body.classList.toggle('wide', wideView);
  wideBtn.classList.toggle('on', wideView);
  wideBtn.innerHTML = icon(wideView ? 'shrink' : 'expand');
  const om = {x: mx(), y: my()};
  if(wideView && document.body.dataset.view === 'play'){
    const r = playArea.getBoundingClientRect();
    // ignore hidden/degenerate layouts: the observer fires again when visible
    if(r.width > 100 && r.height > 100) setViewSize(Math.round(r.width), Math.round(r.height));
  } else {
    setViewSize(480, 800);   // phone format everywhere else (incl. the watch feed)
  }
  // anchor the camera through the size change: the horizontal centre and the
  // bottom edge keep the same world points, so toggling reveals/hides the world
  // around the current framing instead of snapping, the per-tick clamps in
  // loop.js then glide the camera the short rest of the way
  const dx = (mx() - om.x)/2, dy = my() - om.y;
  if(dx || dy){
    G.camX -= dx; G.camTargetX -= dx;
    G.camY -= dy; G.camTarget  -= dy;
  }
}
wideBtn.onclick = ()=>{ wideView = !wideView; applyWideView(); };
new ResizeObserver(()=>{ if(wideView) applyWideView(); }).observe(playArea);
// leaving the play view must hand the shared canvas back at phone size
new MutationObserver(()=>{ if(wideView) applyWideView(); })
  .observe(document.body, {attributes:true, attributeFilter:['data-view']});

// Settings view: the peripheral utilities (sound, profile) live here, reached
// from the Home screen's Settings button. Fullscreen moved to the app bar.
document.getElementById('settingsBtn').onclick = ()=> setView('settings');

// player identity: the clickable name (shown on levels they share). Falls back
// to a local "Guest" label if the API is unreachable, the game never blocks.
const nameBtn = document.getElementById('nameBtn');
function refreshNameBtn(){
  const name = SlangAPI && SlangAPI.getPublicName();
  // icon is trusted markup; the name is user-set, so keep it a text node
  nameBtn.innerHTML = icon('user') + ' ';
  nameBtn.append(name || 'Guest');
}
nameBtn.onclick = ()=>{
  if(!SlangAPI) return;
  if(!SlangAPI.getPublicName()){        // offline / not yet initialised, retry
    SlangAPI.initUser().then(refreshNameBtn);
    return;
  }
  // switching accounts in the profile modal can gain/lose admin, re-check both
  SlangAPI.showNameChanger(()=>{ refreshNameBtn(); refreshAdminUI(); });
};
refreshNameBtn();
// admin-only surfaces (the server re-checks every call; this is just visibility)
const adminBtn = document.getElementById('adminBtn');
adminBtn.onclick = ()=> showAdminStats();
function refreshAdminUI(){
  adminBtn.style.display = SlangAPI && SlangAPI.isAdmin() ? '' : 'none';
}
if(SlangAPI) SlangAPI.initUser().then(()=>{
  refreshNameBtn();
  refreshAdminUI();
  // pull this account's played/★ history into the local store, then repaint
  // the level browser in case it's already showing
  syncServerProgress().then(buildLevelSelect);
}).catch(()=>{});
// the words a level may be named from, server-owned, so fetch before the
// designer needs them (the picker also falls back to the cached copy)
loadWordBank();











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
// custom property on :root, colours get a native swatch, numbers a slider,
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

// Levels are browsed through the "☰ Levels" modal (Campaign / Community / Yours).
// buildLevelSelect() (in ui/levelBrowser.js) refreshes that browser if it happens
// to be open (e.g. after saving/removing a custom level): we register how here,
// once the levelBrowser instance below exists.
registerBrowserRefresh(() => {
  if(document.body.dataset.view === 'levels') levelBrowser.renderSource();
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
      slug: l.slug,
      // campaign title, for the browser's section headers; the flat list is
      // already ordered campaign-by-campaign server-side
      campaign: l.campaign_title || ''}));
    buildLevelSelect();
    // refresh if already in levels mode, but never yank a replay-driven view
    if(G.gameMode==='levels' && !G.testing && !G.watching) reset();
  }catch(e){ /* offline: no campaign, game still fully playable */ }
}
loadGameLevels();

// ===================================================================
// Level browser, one modal, three sources of levels:
//   Campaign: the shipped LEVELS (played by index into ALL())
//   Community: other players' published levels (SlangAPI.getLevels + getLevel,
//               played via communityLevel so stats land on the server level_id)
//   Yours: your own local custom levels (also indices into ALL())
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
  prefetchNeighbors();   // warm the queue's neighbours for the next-level slide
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

// is ALL()[idx] the level currently loaded? (used to mark the active card)
function cmIsCurrent(idx){
  return G.gameMode==='levels' && !G.testing && !G.communityLevel && G.level===idx;
}
// The list UI is the shared LevelBrowser component (src/ui/levelBrowser.js); here
// we just feed it the three data sources and say what a pick does, play the
// chosen level. The editor reuses the same component to *load* levels instead.
const levelBrowser = createLevelBrowser({
  els: {
    tabs:  document.getElementById('cmTabs'),
    sorts: document.getElementById('cmSorts'),
    list:  document.getElementById('cmList'),
    msg:   document.getElementById('cmMsg'),
  },
  sources: {
    campaign: ()=> G.LEVELS,
    mine: ()=> G.customLevels,
    communityList: (sort)=> SlangAPI.getLevels({sort, limit:50}).then(r=> r.levels || []),
    featuredList: (sort)=> SlangAPI.getLevels({sort, limit:50, featured:true}).then(r=> r.levels || []),
    communityLevel: (id)=> SlangAPI.getLevel(id),
  },
  hasApi: ()=> !!SlangAPI,
  // admin curation: community cards get a ✦ toggle that features/unfeatures the
  // level. Server-enforced; for everyone else the control simply isn't there.
  decorateCard: (card, info)=>{
    if(info.kind!=='community' || !SlangAPI || !SlangAPI.isAdmin()) return;
    const on = !!info.item.featured;
    const b = document.createElement('button');
    b.className = 'cmFeat' + (on ? ' on' : '');
    b.title = on ? 'Unfeature this level' : 'Feature this level';
    b.innerHTML = icon('sparkles');
    b.onclick = async (e)=>{
      e.stopPropagation();                 // don't also play the level
      b.disabled = true;
      try{
        await SlangAPI.setFeatured(info.item.level_id, !on);
        levelBrowser.renderSource();       // re-pull so every card reflects it
      }catch(err){ b.disabled = false; }
    };
    card.appendChild(b);
    // …and a takedown button: unpublish someone's level (they keep the draft).
    // The moderation lever for level GEOMETRY, names are word-bank-safe, but
    // what's drawn with pegs isn't. Confirm first; this hides a live level.
    const d = document.createElement('button');
    d.className = 'cmFeat down';
    d.title = 'Unpublish this level (moderation)';
    d.innerHTML = icon('x');
    d.onclick = async (e)=>{
      e.stopPropagation();                 // don't also play the level
      if(!confirm(`Unpublish “${info.item.title || 'Untitled'}”? It goes back to a private draft.`)) return;
      d.disabled = true;
      try{
        await SlangAPI.unpublishLevel(info.item.level_id);
        levelBrowser.renderSource();       // re-pull; the card disappears
      }catch(err){ d.disabled = false; }
    };
    card.appendChild(d);
  },
  // campaign levels are ALL()[i]; your own levels sit right after them
  isCurrent: (kind, i)=>
    kind==='campaign' ? cmIsCurrent(i) :
    kind==='mine'     ? cmIsCurrent(G.LEVELS.length + i) : false,
  // played/★ marks: local progress is keyed by the same refs tracking logs
  // under (campaign slugs, custom-<name>, community server ids)
  progressFor: (kind, item, i)=>
    kind==='community' ? progressFor({id:item.level_id, type:'user'})
                       : progressFor(levelRefFor(item, kind==='mine' ? G.LEVELS.length + i : i)),
  onSelect: (info)=>{
    if(info.kind==='campaign') playIndex(info.index);           // switches to Play
    else if(info.kind==='mine') playIndex(G.LEVELS.length + info.index);
    else {
      const full = info.level, lv = info.meta;
      // snapshot the list you launched from so the win screen can walk it
      G.communityList = info.levels.map(l=>({level_id:l.level_id, title:l.title}));
      G.communityIdx = info.index;
      playCommunityLevel({ apiId: full.level_id, data: full.level_data,
        title: full.title || lv.title, creator: full.creator_name });
    }
  },
});

// The win screen's queue: the neighbouring level in whatever list you're
// playing through (dir = +1 next / -1 previous). Community play walks the
// snapshotted browse list; campaign / your-own levels step by index through
// ALL(), each staying within its own segment (mirroring win()'s hasNext).
function levelStep(dir){
  if(G.testing) return null;
  if(G.communityLevel){
    const i = G.communityIdx + dir;
    if(G.communityIdx < 0 || !G.communityList[i]) return null;
    return {community: i, title: G.communityList[i].title};
  }
  const n = G.level + dir;
  if(G.level < G.LEVELS.length)
    return (n >= 0 && n < G.LEVELS.length) ? {index: n, title: G.LEVELS[n].name} : null;
  const ci = n - G.LEVELS.length;
  return (ci >= 0 && ci < G.customLevels.length)
    ? {index: n, title: G.customLevels[ci].name} : null;
}
// Stage a step's level right now, no network: campaign/your levels live in
// ALL(); a community neighbour needs its json already prefetched into the
// list entry (.full). Returns false when that json isn't in state yet.
function stageStep(step){
  if(step.community === undefined){ playIndex(step.index); return true; }
  const entry = G.communityList[step.community];
  const full = entry && entry.full;
  if(!full) return false;
  G.communityIdx = step.community;
  playCommunityLevel({ apiId: full.level_id, data: full.level_data,
    title: full.title || entry.title, creator: full.creator_name });
  return true;
}
// pull a community step's full level json into state (G.communityList[i].full)
async function ensureStepData(step){
  if(step.community === undefined) return true;
  const entry = G.communityList[step.community];
  if(!entry) return false;
  if(!entry.full){
    try{ entry.full = await SlangAPI.getLevel(entry.level_id); }
    catch(e){ return false; }
  }
  return true;
}
// warm both neighbours' json whenever a community level loads, so the
// next-level slide can stage them synchronously (real level art, no cover)
function prefetchNeighbors(){
  for(const dir of [1, -1]){
    const s = levelStep(dir);
    if(s && s.community !== undefined) ensureStepData(s);
  }
}

function cmOpen(){
  setView('levels');
  levelBrowser.selectSource(levelBrowser.source());   // re-render the last-used source
}

// ===================================================================
// Watch replays: the shorts-style feed of stored runs (ui/watch.js).
// Opening it borrows the game canvas; "Play this level" drops the viewer
// into the level the replay was recorded on.
// ===================================================================
const watchView = createWatchView({
  els: {
    area:  document.getElementById('watchArea'),
    stage: document.getElementById('watchStage'),
    dock:  document.getElementById('watchDock'),
    info:  document.getElementById('watchInfo'),
    msg:   document.getElementById('watchMsg'),
    prev:  document.getElementById('watchPrev'),
    next:  document.getElementById('watchNext'),
  },
  onTryLevel: (r)=>{
    watchView.close();
    // a campaign replay plays the shipped level (so progress/next-level work);
    // anything else plays the level snapshot the replay carries
    if(r.level_type === 'game'){
      const i = G.LEVELS.findIndex(l => l.slug === r.level_id);
      if(i >= 0){ playIndex(i); return; }
    }
    G.communityList = []; G.communityIdx = -1;   // not browsing a list
    playCommunityLevel({ apiId: r.level_type==='user' ? r.level_id : null,
      data: r.level_data, title: r.title, creator: null });
  },
});
document.getElementById('watchCard').onclick = ()=>{ setView('watch'); watchView.open(); };

// Deep link: a shared ?level=<id> URL (the win screen's "Share level" button)
// drops the visitor straight into that community level. Best-effort like the
// rest of the API surface: a dead or unpublished link just leaves them on Home.
async function loadSharedLevel(){
  const id = SHARED_LEVEL_ID;
  const giveUp = ()=>{                 // dead link / offline, drop it and open Home
    sharedPending = false;
    syncLevelUrl(null);
    if(document.body.dataset.view === 'loading') goHome();
  };
  if(!id || !SlangAPI){ giveUp(); return; }
  try{
    const full = await SlangAPI.getLevel(id);
    sharedPending = false;
    playCommunityLevel({ apiId: full.level_id, data: full.level_data,
      title: full.title, creator: full.creator_name });
  }catch(e){ giveUp(); }
}
loadSharedLevel();
// From the win screen the whole pane can also be pulled away shorts-style
// (wheel / drag / arrows, exactly like the watch feed) to slide the queue's
// neighbouring level in: see ui/nextSlide.js for the transition itself.
const nextSlide = createNextSlide({
  // both neighbours resolved up front: staging one moves G, so steps can't be
  // derived mid-gesture. ctx (incl. the won run's recording) is what restage
  // needs to put a cancelled gesture back exactly as it was.
  begin: ()=>{
    const steps = {1: levelStep(1), '-1': levelStep(-1)};
    if(!steps[1] && !steps[-1]) return null;
    return { steps, ctx: {level: G.level, communityLevel: G.communityLevel,
                          communityIdx: G.communityIdx, replay: currentReplay()} };
  },
  stage: stageStep,
  ensureData: ensureStepData,
  restage: (ctx)=>{
    G.communityLevel = ctx.communityLevel;
    G.communityIdx = ctx.communityIdx;
    G.level = ctx.level;
    syncModeUI();
    reset();
    // reset() re-armed the recorder and dropped the won run's replay, hand it
    // back so Watch replay / Share video on the restored win screen still work
    if(ctx.replay) loadReplay(ctx.replay);
    setView('play');                          // refresh the bar label
  },
});
// Win-screen actions. "Next level" depends on which list you're playing: a
// community level walks the browsed community list; campaign / your-own levels
// advance by index through ALL(). win() only shows the button when a next
// exists; the button rides the same slide as the gesture.
registerWinButtons({
  tryAgain: () => reset(),                    // replay the level you just beat
  next: () => nextSlide.slideTo(1),
  browse: cmOpen,
  editLevel: () => editBtn.click(),           // testing → jump back to the editor
  watchReplay: startReplay,                   // re-simulate the recorded attempt
  shareVideo: exportReplayVideo,              // …and render that re-simulation to an mp4
});
setVideoSupported(videoSupported());          // gates the Share video button
// note: the Levels view is opened from the Home card and the win screen
// (registerWinButtons.browse); Back/Escape leave it (see setView wiring above).

// ===================================================================
// Designer wiring: the rich editor itself lives in designer.js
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
      cost: keepCost(pl),
    })),
    balls: (lvl.balls||[]).map(b=>({
      x:b.x, y:b.y, r:b.r||0.6,
      mat: b.mat, body: b.body||'static',
      patrol: keepPatrol(b.patrol),
      pin: keepPin(b), motor: keepMotor(b),
      att: keepAtt(b), attMotor: keepAttMotor(b),
      cost: keepCost(b),
    })),
    circles: (lvl.circles||[]).map(c=>({x:c.x, y:c.y, r:c.r||0.45,
      kind: (c.kind && c.kind!=='passive') ? c.kind : undefined,   // passive is the default
      cost: keepCost(c)})),
    portals: (lvl.portals||[]).map(q=>({a:{x:q.a.x, y:q.a.y}, b:{x:q.b.x, y:q.b.y}})),
    coins: (lvl.coins||[]).map(c=>({
      x:c.x, y:c.y,
      type: c.type==='wind' ? 'wind' : undefined,   // red is the default
      patrol: keepPatrol(c.patrol),
    })),
    // tutorial labels: admin-only server-side (anyone else's save loses them)
    texts: (lvl.texts||[]).length
      ? lvl.texts.map(t=>({x:t.x, y:t.y, text:t.text, size:t.size || undefined}))
      : undefined,
  };
}
// an unlock-gate cost only means anything as a positive whole number
function keepCost(o){
  const c = Math.round(o.cost || 0);
  return c > 0 ? c : undefined;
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
  clearTouches();            // a held finger must not survive into the editor
  G.communityLevel = null;   // leave community-play when opening the editor
  syncLevelUrl(null);
  Designer.open({
    // No `level` is passed: opening the editor always resumes your in-progress
    // draft (kept in-memory and mirrored to localStorage). Pulling in a
    // different level is an explicit choice made through the editor's own level
    // importer (see `browse` below): playing a level no longer clobbers your work.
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
    // Feeds the editor's level importer, which is the same shared LevelBrowser
    // component the main menu uses, so these are exactly the `sources` it expects
    // (Campaign / Community / Yours + server availability).
    browse: {
      campaign: ()=> G.LEVELS,
      mine: ()=> G.customLevels,
      communityList: (sort)=> SlangAPI.getLevels({sort, limit:50}).then(r=> r.levels || []),
      communityLevel: (id)=> SlangAPI.getLevel(id),
      hasApi: ()=> !!SlangAPI,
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

// the tuning-slider panel is a developer tool, not part of the casual UX,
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
// ...and the app opens on the Home menu, unless a shared ?level= link is still
// resolving, in which case the loading view (claimed pre-paint in index.html)
// holds until loadSharedLevel lands on Play or falls back Home
if(!sharedPending) goHome();
// ?wall=1, the replay-wall stress test (wall.html tiles 20 of these): skip the
// menu entirely and autoplay random replays on a chromeless canvas
if(isWallMode()) initWallMode();
requestAnimationFrame(frame);
