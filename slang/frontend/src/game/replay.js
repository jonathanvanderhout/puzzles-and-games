// Same-session deterministic replay — v1 of deterministic-replay.md.
//
// The sim is a pure function of (initial state, per-tick input): tick() reads
// no wall-clock time, and reset() re-zeroes G.ticks so patrol phases and the
// event stream count from the same origin. A recording is therefore just the
// human input, tick-stamped at DOM-event time, plus a snapshot of the tuning
// table P. Playback resets the level and re-applies each event at its tick
// boundary — physics state only changes inside tick(), so "just before the
// tick that increments past t" is indistinguishable from "at event time after
// tick t". Same session + same build means RAPIER re-simulates exactly.
import { G } from '../state.js';
import { P } from '../config/params.js';
import { MATERIALS } from '../render/art.js';
import { beginAim, release, puff, cancelAim } from './mechanics.js';
import { reset, manualReset } from './generate.js';
import { showDeath, showReplayButton, showEditButton } from '../ui/winScreen.js';

let rec = null;     // in-flight recording for the current attempt
let saved = null;   // the finished attempt behind the "Watch replay" button
let play = null;    // {events, idx, endTick} while a replay is running

const badge = document.getElementById('replayBadge');
// the badge is the on-screen way out of a replay: same bail as pressing R
// (endReplay + a fresh attempt; during a video render it aborts the job too)
badge.onclick = ()=> manualReset();

// one event: {t, type, x, y, mul} — t is G.ticks at DOM-event time, so the
// event replays just before the tick that increments past t
export function record(type, pt, mul){
  if(!rec || G.replaying) return;
  rec.events.push({t:G.ticks, type, x:pt && pt.x, y:pt && pt.y, mul});
}

// called by reset() at the start of every fresh attempt: arm the recorder in
// levels mode and drop the previous attempt's replay — the button only ever
// replays the run whose end screen is showing. A replay's own reset() keeps
// the saved run (that's the one being watched).
export function beginAttempt(){
  if(G.replaying) return;
  saved = null;
  rec = G.gameMode==='levels' ? {snapshot:{...P}, events:[], endTick:0} : null;
}

// the attempt just ended (win or death) — freeze the stream for playback
export function finishRecording(){
  if(!rec || G.replaying) return;
  rec.endTick = G.ticks;
  saved = rec;
  rec = null;
}

export function hasReplay(){ return !!saved; }
export function replayTicks(){ return saved ? saved.endTick : 0; }

// one-shot: the video recorder asks to hear about the replay finishing — win,
// death, manual bail, or divergence all funnel through endReplay()
let endListener = null;
export function onReplayEnd(fn){ endListener = fn; }

export function startReplay(){
  if(!saved) return;
  G.replaying = true;
  play = {events: saved.events, idx: 0, endTick: saved.endTick};
  // restore the exact physics the run was played under (sliders may have
  // moved since); mat_* values must land back in MATERIALS before makeWorld
  // bakes them into colliders
  Object.assign(P, saved.snapshot);
  for(const k in saved.snapshot){
    if(!k.startsWith('mat_')) continue;
    const [, mk, prop] = k.split('_');
    MATERIALS[mk][prop] = saved.snapshot[k];
  }
  badge.style.display = '';
  reset();
}

export function endReplay(){
  if(!G.replaying) return;
  G.replaying = false;
  play = null;
  badge.style.display = 'none';
  if(endListener){ const fn = endListener; endListener = null; fn(); }
}

// called at the very top of tick(), before G.ticks++ — apply every event
// stamped up to the current tick count, in recorded order
export function replayInject(){
  if(!play) return;
  const ev = play.events;
  while(play.idx < ev.length && ev[play.idx].t <= G.ticks) applyEvent(ev[play.idx++]);
  // the recorded run has ended by now; sailing well past it means the sim
  // diverged (e.g. a slider moved mid-run) — bail to an end screen rather
  // than leaving an unresponsive game running
  if(G.state.mode!=='done' && G.ticks > play.endTick + 120){
    endReplay();
    showDeath({text:'Replay ended', againLabel:'Try again'});
    showReplayButton(hasReplay());
    showEditButton(G.testing);      // playtest → one-click back to the editor
  }
}

function applyEvent(e){
  switch(e.type){
    case 'grab':    beginAim({x:e.x, y:e.y}); break;
    case 'aim':     if(G.state.mode==='aiming') G.aim = {x:e.x, y:e.y}; break;
    case 'cancel':  if(G.state.mode==='aiming') cancelAim(); break;
    case 'release': if(G.state.mode==='aiming'){ G.aim = {x:e.x, y:e.y}; release(); } break;
    case 'puff':
      if(G.state.mode==='flying' || G.state.mode==='grounded' || G.state.mode==='resting'){
        const t = G.head.translation();
        puff(t, {x:e.x, y:e.y}, Math.hypot(e.x-t.x, e.y-t.y) || 1e-3, e.mul);
      }
      break;
  }
}
