// Interaction tracking + level publishing — the glue between game state and the
// API's `interactions`/levels tables. All best-effort: the game plays on if the
// server is unreachable.
import { G, persistCustom, ALL } from '../state.js';
import { SlangAPI } from './api.js';
import { buildLevelSelect } from '../ui/levelBrowser.js';
import { isBankName } from '../ui/nameBuilder.js';
import { Designer } from '../designer.js';

// The API only accepts titles built from its word bank. A level named before
// the bank existed (or built offline, before we ever saw one) syncs as an
// UNNAMED draft rather than failing the whole save — it stays private until its
// creator picks three words, which is exactly what publishing demands anyway.
// A name the server will accept as a title: a word-bank name for anyone, or any
// non-empty text for the admin (who names levels freely). Anything else is sent
// as null — an unnamed draft — rather than being rejected.
const isPublishableName = name =>
  isBankName(name) || (SlangAPI && SlangAPI.isAdmin() && !!(name || '').trim());
const apiTitle = name => isPublishableName(name) ? name : null;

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
// Rename a saved level. Its name is also its local key, and the editor may be
// holding the same level as its draft, so both move together — otherwise the
// next save in the editor would fork a second copy under the old name.
export function renameRecord(rec, name){
  const from = rec.name;
  if(!rec || !name || from === name) return;
  rec.name = name;
  persistCustom();
  Designer.renameDraft(from, name);
  syncLevelToApi(rec, cleanLevel(rec));   // push the new title
  buildLevelSelect();
}
// shared publish path for the win screen + the designer button
export async function apiPublishRecord(rec){
  if(!rec) throw new Error('Save this level first');
  if(!SlangAPI) throw new Error('API unavailable');
  if(!rec.apiId) await syncLevelToApi(rec, cleanLevel(rec));   // ensure it exists server-side
  if(!rec.apiId) throw new Error('Could not reach the server');
  if(!isPublishableName(rec.name)) throw new Error(
    SlangAPI.isAdmin() ? 'Name this level first' : 'Name this level first — pick three words');
  if(!rec.beaten) throw new Error('Win this level before publishing');
  await SlangAPI.publishLevel(rec.apiId, rec.name);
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
      await SlangAPI.updateLevel(rec.apiId, clean, apiTitle(clean.name));
    } else {
      const r = await SlangAPI.createLevel(clean, apiTitle(clean.name));
      rec.apiId = r.level_id;
      persistCustom();
    }
  }catch(e){ /* offline — retry on the next save */ }
}
