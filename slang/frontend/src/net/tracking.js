// Interaction tracking + level publishing — the glue between game state and the
// API's `interactions`/levels tables. All best-effort: the game plays on if the
// server is unreachable.
import { G, persistCustom, ALL } from '../state.js';
import { SlangAPI } from './api.js';
import { buildLevelSelect } from '../ui/levelBrowser.js';

export function slugify(s){
  return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'level';
}
// the tracking identity of one campaign/custom level record — shared with the
// level browser so its played/★ marks key exactly like the events we log
export function levelRefFor(L, index){
  const name = slugify(L.name || ('level-'+((index??0)+1)));
  return L.custom ? {id:'custom-'+name, type:'user'} : {id:L.slug || name, type:'game'};
}
// Identify the level being played. Campaign levels are 'game' levels (keyed by
// their server slug); localStorage customs are 'user' levels; designer drafts
// aren't tracked. Continuous modes are 'game' levels keyed by their mode
// ('endless-fling' / 'endless-fly' — pre-Fly rows used the plain 'endless' id).
export function currentLevelRef(){
  if(G.gameMode==='endless') return {id:'endless-'+G.endlessKind, type:'game'};
  if(G.testing) return null;
  // someone else's published level — stats land on its server level_id so the
  // creator's win/loss numbers reflect everyone's plays
  if(G.communityLevel) return {id:G.communityLevel.apiId, type:'user'};
  const L = ALL()[G.level];
  if(!L) return null;
  return levelRefFor(L, G.level);
}
// extra: { timeMs, stats } — outcome events report how the attempt went
export function trackEvent(event, extra){
  if(G.replaying) return;   // a replay is not a fresh play — don't skew the stats
  const ref = currentLevelRef();
  if(ref && SlangAPI) SlangAPI.logInteraction(ref.id, ref.type, event, extra);
}

// signature of a level's playable content (ignores API bookkeeping), so a
// tested draft can be matched back to its saved record
export function coreSig(o){
  const {apiId, published, beaten, ...core} = o || {};
  return JSON.stringify(core);
}
// the saved custom-level record the current play "belongs to", if the player
// owns it — a directly-played custom level, or a designer test of a saved one
export function ownedRecordForWin(){
  if(G.gameMode!=='levels') return null;
  if(G.communityLevel) return null;   // playing someone else's level — not ours to publish
  if(G.testing){
    if(!G.testLevel) return null;
    const sig = coreSig(G.testLevel);
    return G.customLevels.find(c=> c.apiId && coreSig(c)===sig) || null;
  }
  const L = ALL()[G.level];
  return (L && L.custom && L.apiId) ? L : null;
}
// strip local bookkeeping to get the pure level_data we send to the API
export function cleanLevel(o){ const {apiId, published, beaten, ...core} = o; return core; }
// shared publish path for the win screen + the designer button
export async function apiPublishRecord(rec){
  if(!rec) throw new Error('Save this level first');
  if(!SlangAPI) throw new Error('API unavailable');
  if(!rec.apiId) await syncLevelToApi(rec, cleanLevel(rec));   // ensure it exists server-side
  if(!rec.apiId) throw new Error('Could not reach the server');
  if(!rec.beaten) throw new Error('Win this level before publishing');
  await SlangAPI.publishLevel(rec.apiId);
  rec.published = true; persistCustom(); buildLevelSelect();
  return true;
}
// push a saved level up to the API — create a draft the first time (recording
// the returned apiId), update it in place thereafter. Best-effort: if offline,
// the level stays local and the next save retries.
export async function syncLevelToApi(rec, clean){
  if(!SlangAPI) return;
  try{
    if(rec.apiId){
      await SlangAPI.updateLevel(rec.apiId, clean, clean.name);
    } else {
      const r = await SlangAPI.createLevel(clean, clean.name);
      rec.apiId = r.level_id;
      persistCustom();
    }
  }catch(e){ /* offline — retry on the next save */ }
}
