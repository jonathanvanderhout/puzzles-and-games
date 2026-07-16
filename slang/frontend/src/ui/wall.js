// wall.js — the replay-wall stress test (?wall=1): one chromeless app instance
// that autoplays randomly chosen replays forever, meant to be tiled 20-up by
// wall.html (each tile is a full engine in its own iframe — 20 physics worlds,
// 20 render loops — which is the whole point of the exercise).
//
// It's the Watch feed with no HUD, no gestures, and random order: G.watching
// suppresses every end screen, onReplayEnd re-arms after each run (win, death,
// or divergence bail all funnel through it), and the next record is drawn at
// random so a finished tile is "replaced in place" by a fresh run.
import { G } from '../state.js';
import { SlangAPI } from '../net/api.js';
import { loadReplay, startReplay, endReplay, onReplayEnd } from '../game/replay.js';

const NEXT_DELAY = 1600;   // same outro beat as the Watch feed
const RETRY_DELAY = 2500;  // feed empty / server hiccup — try again later

export function isWallMode(){
  return new URLSearchParams(location.search).has('wall');
}

export function initWallMode(){
  document.body.classList.add('wall');
  document.body.dataset.view = 'play';   // frame() only simulates in play/watch
  G.watching = true;                     // no win/death screens, ever
  let feed = [];
  let timer = 0;

  async function refill(){
    try{
      const r = await SlangAPI.getReplays({limit: 50});
      feed = r.replays || [];
    }catch(e){ feed = []; }
  }

  function queueNext(delay){
    clearTimeout(timer);
    timer = setTimeout(playRandom, delay);
  }

  async function playRandom(){
    if(!feed.length){
      await refill();
      if(!feed.length){ queueNext(RETRY_DELAY); return; }
    }
    const meta = feed[Math.floor(Math.random()*feed.length)];
    let r;
    try{ r = await SlangAPI.getReplay(meta.id); }
    catch(e){ queueNext(RETRY_DELAY); return; }
    endReplay();                     // stop a straggler (no-op after a natural end)
    clearTimeout(timer);             // …and drop anything its end hook queued
    if(!loadReplay(r.replay)){
      feed = feed.filter(m => m !== meta);   // broken record — don't draw it again
      queueNext(0);
      return;
    }
    // stage the level exactly as recorded — same shape the Watch feed uses
    G.testing = false; G.testLevel = null;
    G.communityLevel = {apiId: r.level_type==='user' ? r.level_id : null,
                        data: r.level_data, title: r.title, creator: null};
    G.gameMode = 'levels';
    onReplayEnd(()=> queueNext(NEXT_DELAY));
    startReplay();
  }

  // desync the tiles: 20 iframes booting together shouldn't hit the server (or
  // start their outros) in lockstep
  queueNext(Math.random()*1500);
}
