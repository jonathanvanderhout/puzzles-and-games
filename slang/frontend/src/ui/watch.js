// watch.js — the "Watch replays" feed: shorts-style playback of stored runs.
//
// The server keeps every finished attempt's input recording (see replay.js /
// POST /replays); this view pulls the feed and plays replays on the real game
// canvas — each record carries the level exactly as it was played plus the
// physics snapshot, so playback is the same deterministic re-simulation as
// the end screen's "Watch replay" button.
//
// The feed is two-axis. Vertically it moves between LEVELS: GET /feed serves
// one card per level (featured first, then recent activity), each autoplaying
// that level's hero run, with further pages appended as the viewer nears the
// end of the loaded window. Horizontally (←/→, h/l, sideways drag, the little
// arrows in the info bar) it steps between RUNS of the current level, best
// first — fetched lazily on the first sideways move.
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

  const PAGE = 20;              // feed cards fetched per page

  let active = false;           // the feed owns the canvas right now
  let cards = [];               // level cards from GET /feed (vertical axis)
  let total = 0;                // server's total card count (are there more pages?)
  let fetchingMore = false;     // next-page fetch in flight
  let idx = 0;                  // which card is showing
  let full = null;              // the full record behind the current playback
  let token = 0;                // cancels stale fetches (close / rapid skips)
  let ahead = {id: 0, promise: null};  // lookahead: the next card's hero record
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

  // the card at slot i (the loaded window wraps around) and the run a card
  // is currently showing — its hero until the viewer steps sideways, which
  // lazily fills card.runs (see ensureRuns)
  const cardAt = i => cards[((i % cards.length) + cards.length) % cards.length];
  const runOf = card => card.runs ? card.runs[card.runIdx] : card.hero;

  function renderInfo(card, meta, loaded){
    const chips = [];
    if(meta.points_total > 0)
      chips.push(`<span class="wChip">${spriteImg('apple', 13)} ${meta.points}/${meta.points_total}</span>`);
    if(meta.star) chips.push(`<span class="wChip star">★</span>`);
    chips.push(meta.won
      ? `<span class="wChip won">${icon('check')} won</span>`
      : `<span class="wChip lost">${icon('skull')} wiped out</span>`);
    const byline = [];
    if(card.creator_name) byline.push(`by ${escapeHtml(card.creator_name)}`);
    byline.push(card.replay_count === 1 ? '1 run' : `${card.replay_count} runs`);
    const player = escapeHtml(meta.player_name || 'Someone');
    const runRow = card.replay_count > 1
      ? `<button id="runPrev" class="wRunBtn" title="Previous run" aria-label="Previous run">‹</button>` +
        `<span>${player} · run ${card.runs ? card.runIdx+1 : 1}/${card.runs ? card.runs.length : card.replay_count}</span>` +
        `<button id="runNext" class="wRunBtn" title="Next run" aria-label="Next run">›</button>`
      : `<span>${player}</span>`;
    info.innerHTML =
      `<div class="wTop">` +
        `<div class="wTitle">${escapeHtml(card.title || meta.title || 'Untitled level')}</div>` +
        `<button id="watchTry">${icon('play')} Play this level</button>` +
      `</div>` +
      `<div class="wBy">${byline.join(' · ')}</div>` +
      `<div class="wRun">${runRow}</div>` +
      `<div class="wChips">${chips.join('')}</div>`;
    const tryBtn = info.querySelector('#watchTry');
    tryBtn.disabled = !loaded;
    tryBtn.onclick = ()=>{ if(full) cfg.onTryLevel(full); };
    const rp = info.querySelector('#runPrev'), rn = info.querySelector('#runNext');
    if(rp) rp.onclick = ()=> stepRun(-1);
    if(rn) rn.onclick = ()=> stepRun(1);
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

  // drop a record that can't be fetched/parsed and keep the feed rolling:
  // another run of the same level if there is one, otherwise the whole card
  function skipBroken(){
    const card = cards[idx];
    if(card && card.runs && card.runs.length > 1){
      card.runs.splice(card.runIdx, 1);
      card.runIdx %= card.runs.length;
    }else{
      cards.splice(idx, 1);
    }
    if(!cards.length){ showMsg('No replays yet — finish a level and yours will appear here!'); return; }
    playAt(idx);
  }

  // full record fetch, answered from the lookahead cache when it hits
  function fetchFull(id){
    if(ahead.id === id && ahead.promise)
      return ahead.promise.then(r => r || SlangAPI.getReplay(id));
    return SlangAPI.getReplay(id);
  }
  // while a card plays, quietly pull the next card's run so the swipe lands
  // on an already-loaded record
  function prefetchNext(){
    if(cards.length < 2) return;
    const m = runOf(cardAt(idx + 1));
    if(ahead.id === m.id) return;
    ahead = {id: m.id, promise: SlangAPI.getReplay(m.id).catch(()=>null)};
  }

  // approaching the end of the loaded window: append the next page of cards.
  // Offset pagination over a live feed can shift, so duplicates are dropped;
  // a failed fetch just leaves the window wrapping until the next try.
  async function maybeFetchMore(){
    if(fetchingMore || cards.length >= total || cards.length - idx > 5) return;
    fetchingMore = true;
    try{
      const r = await SlangAPI.getFeed({limit: PAGE, offset: cards.length});
      if(!active) return;
      total = r.total;
      for(const c of (r.cards || [])){
        if(!cards.some(x => x.level_id === c.level_id && x.level_type === c.level_type))
          cards.push(c);
      }
    }catch(e){ /* best-effort */ }
    finally{ fetchingMore = false; }
  }

  // the horizontal axis: other runs of the current level, best first.
  // The list is fetched once per card, on first sideways step.
  async function ensureRuns(card){
    if(card.runs) return;
    const r = await SlangAPI.getReplays({
      level_id: card.level_id, level_type: card.level_type, sort: 'best', limit: 20});
    const runs = r.replays || [];
    card.runs = runs.length ? runs : [card.hero];
    card.runIdx = Math.max(0, card.runs.findIndex(x => x.id === card.hero.id));
  }
  async function stepRun(dir){
    if(!active || !cards.length || animating || drag) return;
    const card = cards[idx];
    try{ await ensureRuns(card); }
    catch(e){ return; }                    // can't list runs — stay on the hero
    if(!active || cards[idx] !== card || card.runs.length < 2) return;
    card.runIdx = ((card.runIdx + dir) % card.runs.length + card.runs.length) % card.runs.length;
    playAt(idx);
  }

  async function playAt(i){
    if(!active || !cards.length) return;
    idx = ((i % cards.length) + cards.length) % cards.length;   // the loaded window wraps
    clearTimeout(timer);
    const card = cards[idx];
    const meta = runOf(card);
    full = null;
    renderInfo(card, meta, false);
    const t = ++token;
    let r;
    try{ r = await fetchFull(meta.id); }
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
    renderInfo(card, meta, true);
    prefetchNext();
    maybeFetchMore();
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
    try{ r = await SlangAPI.getFeed({limit: PAGE}); }
    catch(e){
      if(t===token && active) showMsg('Could not reach the server — try again later.');
      return;
    }
    if(t !== token || !active) return;
    cards = (r.cards || []);
    total = r.total || cards.length;
    ahead = {id: 0, promise: null};
    if(!cards.length){ showMsg('No replays yet — finish a level and yours will appear here!'); return; }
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
    const card = cardAt(i);
    peekTitle.textContent = card.title || card.hero.title || 'Untitled level';
    peekBy.textContent = card.creator_name
      ? `by ${card.creator_name}`
      : (card.hero.player_name || 'Someone');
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
    if(!active || !cards.length || animating || drag) return;
    clearTimeout(timer);                  // no auto-advance mid-slide
    freezeFrame();
    stageIncoming(idx + dir);
    finishSlide(dir, fromDy);
  }

  cfg.els.prev.onclick = ()=> slideTo(-1);
  cfg.els.next.onclick = ()=> slideTo(1);

  // shorts gestures: wheel steps, vertical drag follows the pointer — with the
  // incoming replay staged (and uncovered) the moment a direction exists.
  // A drag commits to an axis on its first real movement: vertical slides
  // between levels, horizontal steps between runs of the same level (a plain
  // cut on release — no pane-follow, the sideways move is deliberately quiet).
  let lastWheel = 0;
  area.addEventListener('wheel', e=>{
    if(!active || !cards.length) return;
    e.preventDefault();
    const now = performance.now();
    if(now - lastWheel < 450) return;     // one step per flick, not per wheel notch
    lastWheel = now;
    slideTo(e.deltaY > 0 ? 1 : -1);
  }, {passive: false});
  area.addEventListener('pointerdown', e=>{
    if(!active || !cards.length || animating) return;
    if(e.target && e.target.closest && e.target.closest('button')) return;
    drag = {id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(),
            on: false, axis: 0, dir: 0, baseIdx: idx};
    try{ area.setPointerCapture(e.pointerId); }catch(_){ /* touch may be gone already */ }
  });
  area.addEventListener('pointermove', e=>{
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0, dx = e.clientX - drag.x0;
    if(!drag.on){
      if(Math.abs(dy) < 6 && Math.abs(dx) < 6) return;   // a little slop before committing
      drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      drag.on = true;
      if(drag.axis === 'y'){ clearTimeout(timer); freezeFrame(); }
    }
    if(drag.axis === 'x') return;         // horizontal resolves on release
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
    if(d.axis === 'x'){
      const dx = e.clientX - d.x0;
      if(!cancelled && Math.abs(dx) > 48) stepRun(dx < 0 ? 1 : -1);
      return;
    }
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
    else if(e.key==='ArrowRight' || e.key==='l'){ e.preventDefault(); stepRun(1); }
    else if(e.key==='ArrowLeft' || e.key==='h'){ e.preventDefault(); stepRun(-1); }
  });

  return { open, close, isOpen: ()=> active };
}
