// watch.js — the "Watch replays" feed: shorts-style playback of stored runs.
//
// The server keeps every finished attempt's input recording (see replay.js /
// POST /replays); this view pulls the feed and plays one replay after another
// on the real game canvas — each record carries the level exactly as it was
// played plus the physics snapshot, so playback is the same deterministic
// re-simulation as the end screen's "Watch replay" button.
//
// There is only one canvas and one physics world, so watching works like a
// TV: opening the feed borrows #canvasWrap into this view's dock and drives
// it via replay playback; closing hands the canvas back and rebuilds whatever
// the player had loaded. G.watching gates all the end-of-run UI (win/death
// screens stay away; the feed advances itself instead).
import { G } from '../state.js';
import { P } from '../config/params.js';
import { MATERIALS } from '../render/art.js';
import { SlangAPI } from '../net/api.js';
import { loadReplay, startReplay, endReplay, onReplayEnd } from '../game/replay.js';
import { reset } from '../game/generate.js';
import { icon } from './icons.js';
import { spriteImg } from './sprites.js';
import { escapeHtml } from './levelBrowser.js';

const NEXT_DELAY = 1600;      // ms between a replay ending and the next starting
                              // (lets the win/death outro beat play out on canvas)

function fmtTime(ms){
  if(ms == null) return null;
  const s = ms/1000;
  if(s < 60) return s.toFixed(1) + 's';
  const m = Math.floor(s/60), r = Math.round(s%60);
  return `${m}:${String(r).padStart(2,'0')}`;
}

// cfg:
//   els: { area, stage, dock, info, msg, prev, next }
//   onTryLevel(fullRecord) → void   — host plays the replay's level for real
export function createWatchView(cfg){
  const { area, stage, dock, info, msg } = cfg.els;

  let active = false;           // the feed owns the canvas right now
  let feed = [];                // metadata rows from GET /replays
  let idx = 0;                  // which row is playing
  let full = null;              // the full record behind the current playback
  let token = 0;                // cancels stale fetches (close / rapid skips)
  let timer = 0;                // pending auto-advance
  let prevCtx = null;           // what was loaded before the feed took over
  let snapP = null, snapMats = null;   // tuning to restore (replays stomp P)

  const canvasWrap = document.getElementById('canvasWrap');
  const playArea = document.getElementById('playArea');

  function showMsg(text){
    msg.textContent = text || '';
    msg.style.display = text ? '' : 'none';
    stage.style.display = text ? 'none' : '';
  }

  function renderInfo(meta, loaded){
    const chips = [];
    if(meta.points_total > 0)
      chips.push(`<span class="wChip">${spriteImg('apple', 13)} ${meta.points}/${meta.points_total}</span>`);
    const t = fmtTime(meta.time_ms);
    if(t) chips.push(`<span class="wChip">${icon('timer')} ${t}</span>`);
    if(meta.star) chips.push(`<span class="wChip star">★</span>`);
    chips.push(meta.won
      ? `<span class="wChip won">${icon('check')} won</span>`
      : `<span class="wChip lost">${icon('skull')} wiped out</span>`);
    info.innerHTML =
      `<div class="wTitle">${escapeHtml(meta.title || 'Untitled level')}</div>` +
      `<div class="wBy">${escapeHtml(meta.player_name || 'Someone')} · ${idx+1}/${feed.length}</div>` +
      `<div class="wChips">${chips.join('')}</div>` +
      `<button id="watchTry">${icon('play')} Play this level</button>`;
    const tryBtn = info.querySelector('#watchTry');
    tryBtn.disabled = !loaded;
    tryBtn.onclick = ()=>{ if(full) cfg.onTryLevel(full); };
  }

  function handleEnd(){
    if(!active) return;
    clearTimeout(timer);
    timer = setTimeout(()=>{ if(active) playAt(idx+1); }, NEXT_DELAY);
  }

  // drop a record that can't be fetched/parsed and keep the feed rolling
  function skipBroken(){
    feed.splice(idx, 1);
    if(!feed.length){ showMsg('No replays yet — finish a level and yours will appear here!'); return; }
    playAt(idx);
  }

  async function playAt(i){
    if(!active || !feed.length) return;
    idx = ((i % feed.length) + feed.length) % feed.length;   // the feed wraps around
    clearTimeout(timer);
    const meta = feed[idx];
    full = null;
    renderInfo(meta, false);
    const t = ++token;
    let r;
    try{ r = await SlangAPI.getReplay(meta.id); }
    catch(e){ if(t===token && active) skipBroken(); return; }
    if(t !== token || !active) return;
    endReplay();                // stop whatever was still playing…
    clearTimeout(timer);        // …and discard the advance its end hook queued
    if(!loadReplay(r.replay)){ skipBroken(); return; }
    full = r;
    // stage the level exactly as it was recorded — same shape community play
    // uses, so reset() (via startReplay) builds it without special cases
    G.testing = false; G.testLevel = null;
    G.communityLevel = {apiId: r.level_type==='user' ? r.level_id : null,
                        data: r.level_data, title: r.title, creator: null};
    G.gameMode = 'levels';
    onReplayEnd(handleEnd);
    startReplay();
    renderInfo(meta, true);
  }

  async function open(){
    if(active) return;
    active = true;
    G.watching = true;
    document.body.classList.add('watching');
    // remember what was loaded (and the live tuning — startReplay overwrites P
    // with each record's snapshot) so close() can put everything back
    prevCtx = {gameMode: G.gameMode, endlessKind: G.endlessKind, level: G.level,
               communityLevel: G.communityLevel, testing: G.testing, testLevel: G.testLevel};
    snapP = {...P};
    snapMats = {};
    for(const k in MATERIALS) snapMats[k] = {...MATERIALS[k]};
    endReplay();                          // never inherit a running replay
    dock.appendChild(canvasWrap);         // borrow the game canvas
    showMsg('Loading replays…');
    const t = ++token;
    let r;
    try{ r = await SlangAPI.getReplays({limit: 50}); }
    catch(e){
      if(t===token && active) showMsg('Could not reach the server — try again later.');
      return;
    }
    if(t !== token || !active) return;
    feed = (r.replays || []);
    if(!feed.length){ showMsg('No replays yet — finish a level and yours will appear here!'); return; }
    showMsg('');
    playAt(0);
  }

  function close(){
    if(!active) return;
    active = false;
    clearTimeout(timer);
    token++;
    endReplay();                          // its end hook is inert now (active=false)
    // restore the tuning and whatever was loaded before the feed opened
    Object.assign(P, snapP);
    for(const k in snapMats) Object.assign(MATERIALS[k], snapMats[k]);
    Object.assign(G, prevCtx);
    G.watching = false;
    document.body.classList.remove('watching');
    playArea.appendChild(canvasWrap);     // hand the canvas back to Play
    showMsg('');
    reset();                              // rebuild the pre-feed world, fresh
  }

  cfg.els.prev.onclick = ()=> playAt(idx-1);
  cfg.els.next.onclick = ()=> playAt(idx+1);

  // shorts gestures: wheel and vertical swipe step through the feed
  let lastWheel = 0;
  area.addEventListener('wheel', e=>{
    if(!active || !feed.length) return;
    e.preventDefault();
    const now = performance.now();
    if(now - lastWheel < 450) return;     // one step per flick, not per wheel notch
    lastWheel = now;
    playAt(idx + (e.deltaY > 0 ? 1 : -1));
  }, {passive: false});
  let swipe = null;                       // {y, t, id}
  area.addEventListener('pointerdown', e=>{
    if(active) swipe = {y: e.clientY, t: performance.now(), id: e.pointerId};
  });
  area.addEventListener('pointerup', e=>{
    if(!active || !swipe || swipe.id !== e.pointerId){ swipe = null; return; }
    const dy = e.clientY - swipe.y, dt = performance.now() - swipe.t;
    swipe = null;
    if(dt < 600 && Math.abs(dy) > 48) playAt(idx + (dy < 0 ? 1 : -1));   // swipe up → next
  });
  window.addEventListener('keydown', e=>{
    if(!active || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if(e.key==='ArrowDown' || e.key==='PageDown' || e.key==='j'){ e.preventDefault(); playAt(idx+1); }
    else if(e.key==='ArrowUp' || e.key==='PageUp' || e.key==='k'){ e.preventDefault(); playAt(idx-1); }
  });

  return { open, close, isOpen: ()=> active };
}
