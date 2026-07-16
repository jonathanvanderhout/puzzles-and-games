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
import { loadReplay, startReplay, endReplay, onReplayEnd, replayTicks } from '../game/replay.js';
import { reset } from '../game/generate.js';
import { icon } from './icons.js';
import { spriteImg } from './sprites.js';
import { escapeHtml } from './levelBrowser.js';

const NEXT_DELAY = 1600;      // ms between a replay ending and the next starting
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

  function handleEnd(){
    if(!active) return;
    clearTimeout(timer);
    timer = setTimeout(()=>{ if(active) slideTo(1); }, NEXT_DELAY);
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
  // While a drag is uncommitted the live canvas (and the info bar) follow the
  // pointer, with the peek card — the incoming replay's title, styled exactly
  // like the info bar — tracking from the far side. On commit the outgoing
  // frame is frozen onto #watchSnap, freeing the live canvas to stage the next
  // replay while it rides in behind the peek card; the moment the record is
  // staged the card's cover goes transparent so the actual level slides in,
  // and at the end the card's title fades into the real info bar's.
  let animating = false;
  let drag = null;                        // {id, y0, t0, on} while a pointer is down
  const stageH = ()=> stage.clientHeight || 1;

  function fillPeek(dir){
    const m = feed[(((idx+dir) % feed.length) + feed.length) % feed.length];
    peekTitle.textContent = m.title || 'Untitled level';
    peekBy.textContent = m.player_name || 'Someone';
  }

  function setSlide(dy){
    const dir = dy < 0 ? 1 : -1;          // dragging up pulls the next one in
    fillPeek(dir);
    peek.classList.remove('loaded');
    peek.style.display = 'flex';
    dock.style.transform = `translateY(${dy}px)`;
    info.style.transform = `translateY(${dy}px)`;
    peek.style.transform = `translateY(${dy + dir*stageH()}px)`;
  }

  function clearSlide(){
    for(const el of [dock, peek, snap, info]){
      el.classList.remove('wSlide'); el.style.transform = '';
    }
    peek.classList.remove('loaded');
    peek.style.display = 'none'; peek.style.opacity = '';
    snap.style.display = 'none';
    info.style.visibility = '';
  }

  function cancelSlide(dy){               // released short of the threshold: settle back
    animating = true;
    for(const el of [dock, peek, info]) el.classList.add('wSlide');
    dock.style.transform = 'translateY(0px)';
    info.style.transform = 'translateY(0px)';
    peek.style.transform = `translateY(${(dy < 0 ? 1 : -1)*stageH()}px)`;
    setTimeout(()=>{ clearSlide(); animating = false; }, SLIDE_MS);
  }

  function slideTo(dir, fromDy = 0){
    if(!active || !feed.length || animating || drag) return;
    animating = true;
    clearTimeout(timer);                  // no auto-advance mid-slide
    const H = stageH();
    // freeze the outgoing frame; the live canvas is now free to restage
    snap.width = gameCanvas.width; snap.height = gameCanvas.height;
    snap.getContext('2d').drawImage(gameCanvas, 0, 0);
    snap.style.display = '';
    snap.style.transform = `translateY(${fromDy}px)`;
    info.style.visibility = 'hidden';     // playAt re-renders it for the incoming replay
    info.style.transform = '';
    fillPeek(dir);
    peek.classList.remove('loaded');
    peek.style.display = 'flex';
    peek.style.transform = `translateY(${fromDy + dir*H}px)`;
    dock.style.transform = `translateY(${fromDy + dir*H}px)`;   // canvas rides under the card
    const staged = playAt(idx + dir)
      .then(()=>{ if(active) peek.classList.add('loaded'); }); // uncover: the level itself slides in
    void peek.offsetHeight;               // commit start positions before transitioning
    for(const el of [dock, peek, snap]) el.classList.add('wSlide');
    snap.style.transform = `translateY(${-dir*H}px)`;
    dock.style.transform = 'translateY(0px)';
    peek.style.transform = 'translateY(0px)';
    setTimeout(async ()=>{
      await staged;
      if(!active){ clearSlide(); animating = false; return; }
      peek.style.opacity = '0';           // hand the title off to the real info bar
      info.style.visibility = '';
      setTimeout(()=>{ clearSlide(); animating = false; }, 180);
    }, SLIDE_MS);
  }

  cfg.els.prev.onclick = ()=> slideTo(-1);
  cfg.els.next.onclick = ()=> slideTo(1);

  // shorts gestures: wheel steps, vertical drag follows the pointer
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
    drag = {id: e.pointerId, y0: e.clientY, t0: performance.now(), on: false};
    try{ area.setPointerCapture(e.pointerId); }catch(_){ /* touch may be gone already */ }
  });
  area.addEventListener('pointermove', e=>{
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if(!drag.on && Math.abs(dy) < 6) return;   // a little slop before the canvas follows
    drag.on = true;
    setSlide(dy);
  });
  function endDrag(e, cancelled){
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0, dt = performance.now() - drag.t0;
    const followed = drag.on;
    drag = null;
    if(!followed) return;
    const flick = dt < 600 && Math.abs(dy) > 48;
    const far = Math.abs(dy) > stageH()*0.25;
    if(!cancelled && (flick || far)) slideTo(dy < 0 ? 1 : -1, dy);
    else cancelSlide(dy);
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
