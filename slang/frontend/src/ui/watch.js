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
// screens stay away; a finished run just loops until the viewer moves on).
import { G } from '../state.js';
import { P } from '../config/params.js';
import { MATERIALS } from '../render/art.js';
import { SlangAPI } from '../net/api.js';
import { loadReplay, startReplay, endReplay, onReplayEnd, replayTicks } from '../game/replay.js';
import { reset } from '../game/generate.js';
import { icon } from './icons.js';
import { spriteImg } from './sprites.js';
import { escapeHtml } from './levelBrowser.js';

const NEXT_DELAY = 1600;      // ms between a replay ending and it looping again
                              // (lets the win/death outro beat play out on canvas)
const SLIDE_MS = 240;         // matches the .wSlide transition in index.html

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
  const gameCanvas = document.getElementById('c');
  const snap = document.getElementById('watchSnap');
  const peek = document.getElementById('watchPeek');
  const peekTitle = peek.querySelector('.peekTitle');
  const peekBy = peek.querySelector('.peekBy');
  const progressFill = document.getElementById('watchProgressFill');

  function showMsg(text){
    msg.textContent = text || '';
    msg.style.display = text ? '' : 'none';
    stage.style.display = text ? 'none' : '';
  }

  function renderInfo(meta, loaded){
    const chips = [];
    if(meta.points_total > 0)
      chips.push(`<span class="wChip">${spriteImg('apple', 13)} ${meta.points}/${meta.points_total}</span>`);
    if(meta.star) chips.push(`<span class="wChip star">★</span>`);
    chips.push(meta.won
      ? `<span class="wChip won">${icon('check')} won</span>`
      : `<span class="wChip lost">${icon('skull')} wiped out</span>`);
    info.innerHTML =
      `<div class="wTop">` +
        `<div class="wTitle">${escapeHtml(meta.title || 'Untitled level')}</div>` +
        `<button id="watchTry">${icon('play')} Play this level</button>` +
      `</div>` +
      `<div class="wBy">${escapeHtml(meta.player_name || 'Someone')} · ${idx+1}/${feed.length}</div>` +
      `<div class="wChips">${chips.join('')}</div>`;
    const tryBtn = info.querySelector('#watchTry');
    tryBtn.disabled = !loaded;
    tryBtn.onclick = ()=>{ if(full) cfg.onTryLevel(full); };
  }

  // playback position as a hairline at the bottom of the game area — driven
  // off the sim itself (G.ticks vs the recording's endTick), not wall time
  let raf = 0;
  function trackProgress(){
    if(!active) return;
    const total = replayTicks();
    const frac = total ? Math.min(1, G.ticks/total) : 0;   // stays full through the outro
    progressFill.style.width = (frac*100).toFixed(2) + '%';
    raf = requestAnimationFrame(trackProgress);
  }

  // a finished run loops in place after the outro beat — moving on is the
  // viewer's job (scroll/drag/buttons), like any shorts feed
  function handleEnd(){
    if(!active) return;
    clearTimeout(timer);
    timer = setTimeout(()=>{
      if(!active || animating || drag) return;   // mid-gesture: the slide owns the canvas
      onReplayEnd(handleEnd);
      startReplay();
    }, NEXT_DELAY);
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
    trackProgress();
    playAt(0);
  }

  function close(){
    if(!active) return;
    active = false;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    clearSlide();                         // drop any half-finished transition
    animating = false; drag = null;
    progressFill.style.width = '0%';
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

  // ---- shorts-style slide transition ----------------------------------
  // The moment a scroll/drag/skip is under way, the outgoing frame is frozen
  // onto #watchSnap and the incoming replay is staged on the live canvas,
  // which rides behind the peek card (the incoming title styled exactly like
  // the info bar, over an opaque cover). As soon as the record is staged the
  // cover goes transparent — what you're actually pulling in is the next
  // level, already playing. A cancelled drag restages the original replay
  // (deterministic playback can't resume mid-run, so it restarts).
  let animating = false;
  let drag = null;              // {id, y0, t0, on, dir, baseIdx} while a pointer is down
  let staged = Promise.resolve();   // the in-flight playAt behind the peek card
  const stageH = ()=> stage.clientHeight || 1;

  function fillPeek(i){
    const m = feed[((i % feed.length) + feed.length) % feed.length];
    peekTitle.textContent = m.title || 'Untitled level';
    peekBy.textContent = m.player_name || 'Someone';
  }

  // freeze the outgoing frame; the live canvas is now free to restage
  function freezeFrame(){
    snap.width = gameCanvas.width; snap.height = gameCanvas.height;
    snap.getContext('2d').drawImage(gameCanvas, 0, 0);
    snap.style.display = 'block';
    snap.style.transform = 'translateY(0px)';
    info.style.visibility = 'hidden';   // playAt re-renders it for the incoming replay
  }

  // load replay i on the live canvas behind the peek card; uncover when ready.
  // holdSim keeps it frozen on its first frame — playback starts only when the
  // slide lands it in full view (finishSlide / cancelSlide release the hold)
  function stageIncoming(i){
    fillPeek(i);
    peek.classList.remove('loaded');
    peek.style.display = 'flex';
    G.holdSim = true;
    staged = playAt(i).then(()=>{ if(active) peek.classList.add('loaded'); });
  }

  function positionPanes(dy, dir){
    const off = dy + dir*stageH();
    snap.style.transform = `translateY(${dy}px)`;
    peek.style.transform = `translateY(${off}px)`;
    dock.style.transform = `translateY(${off}px)`;
  }

  function clearSlide(){
    for(const el of [dock, peek, snap]){
      el.classList.remove('wSlide'); el.style.transform = '';
    }
    peek.classList.remove('loaded');
    peek.style.display = 'none'; peek.style.opacity = '';
    snap.style.display = 'none'; snap.style.opacity = '';
    info.style.visibility = '';
    G.holdSim = false;                    // never leave the sim frozen behind
  }

  // animate out from fromDy and hand the peek title off to the real info bar
  function finishSlide(dir, fromDy){
    animating = true;
    const H = stageH();
    positionPanes(fromDy, dir);
    void peek.offsetHeight;               // commit start positions before transitioning
    for(const el of [dock, peek, snap]) el.classList.add('wSlide');
    snap.style.transform = `translateY(${-dir*H}px)`;
    dock.style.transform = 'translateY(0px)';
    peek.style.transform = 'translateY(0px)';
    setTimeout(async ()=>{
      await staged;
      G.holdSim = false;                  // in full view — roll it
      if(!active){ clearSlide(); animating = false; return; }
      peek.style.opacity = '0';
      info.style.visibility = '';
      setTimeout(()=>{ clearSlide(); animating = false; }, 180);
    }, SLIDE_MS);
  }

  // released short of the threshold: settle back, restage the original run
  // behind the frozen frame, then fade the frame out over it
  function cancelSlide(dy, dir, baseIdx){
    animating = true;
    positionPanes(dy, dir);
    void peek.offsetHeight;
    for(const el of [dock, peek, snap]) el.classList.add('wSlide');
    snap.style.transform = 'translateY(0px)';
    peek.style.transform = `translateY(${dir*stageH()}px)`;
    dock.style.transform = `translateY(${dir*stageH()}px)`;
    G.holdSim = true;                     // restage frozen too, until the fade reveals it
    staged = playAt(baseIdx);
    setTimeout(async ()=>{
      await staged;
      G.holdSim = false;
      if(!active){ clearSlide(); animating = false; return; }
      snap.style.opacity = '0';
      info.style.visibility = '';
      setTimeout(()=>{ clearSlide(); animating = false; }, 180);
    }, SLIDE_MS);
  }

  function slideTo(dir, fromDy = 0){
    if(!active || !feed.length || animating || drag) return;
    clearTimeout(timer);                  // no auto-advance mid-slide
    freezeFrame();
    stageIncoming(idx + dir);
    finishSlide(dir, fromDy);
  }

  cfg.els.prev.onclick = ()=> slideTo(-1);
  cfg.els.next.onclick = ()=> slideTo(1);

  // shorts gestures: wheel steps, vertical drag follows the pointer — with the
  // incoming replay staged (and uncovered) the moment a direction exists
  let lastWheel = 0;
  area.addEventListener('wheel', e=>{
    if(!active || !feed.length) return;
    e.preventDefault();
    const now = performance.now();
    if(now - lastWheel < 450) return;     // one step per flick, not per wheel notch
    lastWheel = now;
    slideTo(e.deltaY > 0 ? 1 : -1);
  }, {passive: false});
  area.addEventListener('pointerdown', e=>{
    if(!active || !feed.length || animating) return;
    if(e.target && e.target.closest && e.target.closest('button')) return;
    drag = {id: e.pointerId, y0: e.clientY, t0: performance.now(), on: false, dir: 0, baseIdx: idx};
    try{ area.setPointerCapture(e.pointerId); }catch(_){ /* touch may be gone already */ }
  });
  area.addEventListener('pointermove', e=>{
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if(!drag.on){
      if(Math.abs(dy) < 6) return;        // a little slop before the panes follow
      drag.on = true;
      clearTimeout(timer);
      freezeFrame();
    }
    const dir = dy < 0 ? 1 : -1;          // dragging up pulls the next one in
    if(dir !== drag.dir){                 // first move, or the drag crossed zero
      drag.dir = dir;
      stageIncoming(drag.baseIdx + dir);
    }
    positionPanes(dy, dir);
  });
  function endDrag(e, cancelled){
    if(!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if(!d.on) return;
    const dy = e.clientY - d.y0, dt = performance.now() - d.t0;
    const flick = dt < 600 && Math.abs(dy) > 48;
    const far = Math.abs(dy) > stageH()*0.25;
    if(!cancelled && (flick || far)) finishSlide(d.dir, dy);
    else cancelSlide(dy, d.dir, d.baseIdx);
  }
  area.addEventListener('pointerup', e=> endDrag(e, false));
  area.addEventListener('pointercancel', e=> endDrag(e, true));
  window.addEventListener('keydown', e=>{
    if(!active || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if(e.key==='ArrowDown' || e.key==='PageDown' || e.key==='j'){ e.preventDefault(); slideTo(1); }
    else if(e.key==='ArrowUp' || e.key==='PageUp' || e.key==='k'){ e.preventDefault(); slideTo(-1); }
  });

  return { open, close, isOpen: ()=> active };
}
