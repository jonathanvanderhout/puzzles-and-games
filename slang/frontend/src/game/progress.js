// Per-level player progress — the data behind the level browser's played ✓ and
// all-apples ★ marks. Keyed "type:id" using the same refs interaction tracking
// logs under (see net/tracking.js), so local marks and server history agree.
//
// localStorage is the source of truth on this device (instant, works offline);
// the server's per-account progress merges in at boot so an account carried to
// a new device (via the secret-id switch) keeps its stars.
import { SlangAPI } from '../net/api.js';

const KEY = 'slingProgress';
let store = load();
function load(){
  try{ return JSON.parse(localStorage.getItem(KEY)) || {}; }catch(e){ return {}; }
}
function persist(){
  try{ localStorage.setItem(KEY, JSON.stringify(store)); }catch(e){}
}
const keyOf = ref => ref.type + ':' + ref.id;
function entry(ref){
  const k = keyOf(ref);
  return store[k] || (store[k] = {plays:0, wins:0, star:false, bestMs:null});
}

// {plays, wins, star, bestMs} or null if never touched
export function progressFor(ref){
  return (ref && store[keyOf(ref)]) || null;
}
// an attempt ended without a win (death / manual reset) — still "played"
export function recordPlay(ref){
  if(!ref) return;
  entry(ref).plays++;
  persist();
}
export function recordWin(ref, {star, timeMs}={}){
  if(!ref) return;
  const p = entry(ref);
  p.plays++; p.wins++;
  if(star) p.star = true;
  if(timeMs!=null && (p.bestMs==null || timeMs < p.bestMs)) p.bestMs = Math.round(timeMs);
  persist();
}

// Merge the server's per-account progress into the local store (best-effort).
// Counts merge by max, star/best-time by "keep the better one" — so replaying
// on a second device never loses marks earned on the first.
export async function syncServerProgress(){
  if(!SlangAPI) return;
  try{
    const r = await SlangAPI.getProgress();
    for(const row of (r.progress || [])){
      const p = entry({type: row.level_type, id: row.level_id});
      p.plays = Math.max(p.plays, row.plays || 0);
      p.wins  = Math.max(p.wins,  row.completes || 0);
      p.star  = p.star || !!row.star;
      const bt = row.best_time_ms;
      if(bt!=null && (p.bestMs==null || bt < p.bestMs)) p.bestMs = bt;
    }
    persist();
  }catch(e){ /* offline — local progress still works */ }
}
