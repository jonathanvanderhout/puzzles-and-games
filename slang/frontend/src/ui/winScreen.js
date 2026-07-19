// The end-of-run overlay (#msg) — one fullscreen panel over the canvas, used for
// both winning and dying. Winning shows a stats card plus a helpful set of
// actions (Try again / Next level / Levels); dying shows a short message.
//
// This module owns only the overlay chrome and knows nothing about game state:
// callers pass in a plain info object, and the button actions are supplied via
// registerWinButtons() so the entry module wires them (Next level, in
// particular, needs to know which level list you're playing through).

import { icon } from './icons.js';
import { spriteImg } from './sprites.js';
import { SlangAPI } from '../net/api.js';

const msg       = document.getElementById('msg');
const msgtext   = document.getElementById('msgtext');
const winSub    = document.getElementById('winSub');
const winStats  = document.getElementById('winStats');
const againBtn  = document.getElementById('again');
const nextBtn   = document.getElementById('nextBtn');
const browseBtn = document.getElementById('winBrowse');
const editBtn   = document.getElementById('editLevelBtn');
const replayBtn = document.getElementById('replayBtn');
const shareBtn  = document.getElementById('shareBtn');
const shareLevelBtn = document.getElementById('shareLevelBtn');
// owned by game/videoExport.js; hidden here so fresh end screens never show a
// stale "video ready" row (touching the element directly avoids an import cycle
// through replay.js)
const videoReady = document.getElementById('videoReady');

let actions = { tryAgain(){}, next(){}, browse(){}, editLevel(){}, watchReplay(){}, shareVideo(){} };
export function registerWinButtons(a){ Object.assign(actions, a); }

againBtn.onclick  = ()=> actions.tryAgain();
nextBtn.onclick   = ()=> actions.next();
browseBtn.onclick = ()=> actions.browse();
editBtn.onclick   = ()=> actions.editLevel();
replayBtn.onclick = ()=> actions.watchReplay();
shareBtn.onclick  = ()=> actions.shareVideo();

// while playtesting a level you're building, the end screen offers a one-click
// jump straight back to the editor (callers pass G.testing). Hidden otherwise.
export function showEditButton(on){ editBtn.style.display = on ? '' : 'none'; }

// main.js reports at boot whether this browser can record+share replay videos;
// the Share video button only ever shows where the feature can deliver
let videoOK = false;
export function setVideoSupported(v){ videoOK = v; }

// the end-of-run callers decide whether a replay of the attempt exists;
// Share video rides along with Watch replay (it records that same replay)
export function showReplayButton(on){
  replayBtn.style.display = on ? '' : 'none';
  shareBtn.style.display  = (on && videoOK) ? '' : 'none';
}

// Share level — a plain link (?level=<id>) anyone can open to play this level.
// Callers pass the server level_id when the level is shareable (a published
// community level, or your own once it's published), or null to hide it.
let shareLevelId = null;
export function showShareLevelButton(levelId){
  shareLevelId = levelId || null;
  shareLevelBtn.style.display = shareLevelId ? '' : 'none';
  shareLevelBtn.innerHTML = icon('link') + ' Share level';
}
function levelUrl(){
  return `${location.origin}${location.pathname}?level=${encodeURIComponent(shareLevelId)}`;
}
shareLevelBtn.onclick = async ()=>{
  if(!shareLevelId) return;
  const url = levelUrl();
  // native share sheet where it exists (mobile); otherwise copy the link
  if(navigator.share){
    try{ await navigator.share({url}); return; }
    catch(e){ if(e.name==='AbortError') return; /* else fall through to copy */ }
  }
  try{
    await navigator.clipboard.writeText(url);
    shareLevelBtn.innerHTML = icon('check') + ' Link copied';
  }catch(e){
    // clipboard blocked — as a last resort show the link so it can be copied by hand
    prompt('Copy this link:', url);
  }
};

// Upvote this level — a thumbs-up at the foot of the win card, shown only for
// community levels you just beat. The server counts each account once no matter
// how often the button is hit; this localStorage set only remembers which levels
// this device already thumbed so the button opens in its voted state.
const voteRow = document.getElementById('voteRow');
const voteBtn = document.getElementById('voteBtn');
const VOTED_KEY = 'slang_voted_levels';
function votedSet(){
  try{ return new Set(JSON.parse(localStorage.getItem(VOTED_KEY)) || []); }
  catch(e){ return new Set(); }
}
function rememberVote(id){
  try{ localStorage.setItem(VOTED_KEY, JSON.stringify([...votedSet().add(id)])); }
  catch(e){ /* private mode — server still remembers */ }
}
function setVoted(v){
  voteBtn.disabled = v;
  voteBtn.classList.toggle('voted', v);
  voteBtn.innerHTML = v ? icon('check') + ' Upvoted'
                        : icon('thumbs-up') + ' Upvote this level';
}
// callers pass the server level_id of a beaten community level, or null to hide
export function showVoteButton(levelId){
  voteLevelId = levelId || null;
  voteRow.style.display = voteLevelId ? '' : 'none';
  if(voteLevelId) setVoted(votedSet().has(voteLevelId));
}
let voteLevelId = null;
voteBtn.onclick = async ()=>{
  if(!voteLevelId) return;
  const id = voteLevelId;
  voteBtn.disabled = true;
  try{
    await SlangAPI.voteLevel(id, true);   // idempotent — a repeat is a no-op
    rememberVote(id);
    if(id === voteLevelId) setVoted(true);
  }catch(e){
    if(id === voteLevelId) voteBtn.disabled = false;   // offline — allow a retry
  }
};

// pretty-print a completion time: "12.4s" under a minute, "1:23" beyond
function fmtTime(ms){
  const s = ms/1000;
  if(s < 60) return s.toFixed(1) + 's';
  const m = Math.floor(s/60), r = Math.round(s%60);
  return `${m}:${String(r).padStart(2,'0')}`;
}

// one stat tile: big value over a small label
function tile(value, label){
  return `<div class="winTile"><span class="v">${value}</span><span class="k">${label}</span></div>`;
}

// stats: {points:{got,total}, shots, winds, timeMs} — apples and red coins are
// fungible once collected, so they land in the same tile (the apple is the
// score icon everywhere, matching the HUD tally)
function renderStats(stats){
  const tiles = [ tile(`${stats.points.got}/${stats.points.total}`, spriteImg('apple') + ' points') ];
  tiles.push(tile(stats.shots, icon('target') + ' shots'));
  if(stats.winds) tiles.push(tile(stats.winds, icon('wind') + ' winds'));
  tiles.push(tile(fmtTime(stats.timeMs), icon('timer') + ' time'));
  return tiles.join('');
}

// info: {title, subtitle, stats, hasNext, canBrowse}
export function showWin(info){
  msgtext.textContent = info.title;
  winSub.textContent = info.subtitle || '';
  winSub.style.display = info.subtitle ? '' : 'none';
  winStats.innerHTML = renderStats(info.stats);
  winStats.style.display = '';
  nextBtn.style.display   = info.hasNext   ? '' : 'none';
  browseBtn.style.display = info.canBrowse ? '' : 'none';
  editBtn.style.display = 'none';            // callers re-show it via showEditButton
  replayBtn.style.display = 'none';          // callers re-show it via showReplayButton
  shareBtn.style.display = 'none';
  showShareLevelButton(null);                // callers re-show it when shareable
  showVoteButton(null);                      // callers re-show it for community levels
  videoReady.style.display = 'none';
  againBtn.textContent = 'Try again';
  msg.classList.add('win');
  msg.style.display = 'flex';
}

// info: {text, againLabel}
export function showDeath(info){
  winSub.style.display = 'none';
  winStats.style.display = 'none';
  nextBtn.style.display = 'none';
  browseBtn.style.display = 'none';
  editBtn.style.display = 'none';            // callers re-show it via showEditButton
  replayBtn.style.display = 'none';          // callers re-show it via showReplayButton
  shareBtn.style.display = 'none';
  showShareLevelButton(null);
  showVoteButton(null);                      // rating is for beaten levels only
  videoReady.style.display = 'none';
  msgtext.textContent = info.text;
  againBtn.textContent = info.againLabel;
  msg.classList.remove('win');
  msg.style.display = 'flex';
}
