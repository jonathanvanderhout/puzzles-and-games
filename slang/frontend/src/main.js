import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { SlangAPI } from './net/api.js';
import { Tree, BIOMES } from './render/tree.js';
import {
  MATERIALS, PORTAL_COLS,
  drawSpikeFringe, drawAxolotl, drawWoodPeg, drawWindApple,
  drawCoin, drawWindCoin, drawPortalRing, drawEnemyBall, drawAppleSprite,
} from './render/art.js';
import { Designer } from './designer.js';
import { polyCentroid, pointInPoly, triangulate, polyWorldVerts, distToSeg } from './game/geometry.js';
import { PARAMS, P, DEFAULTS } from './config/params.js';
import { sfx, toggleMute } from './audio/sfx.js';
await RAPIER.init();

const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const W = 480, H = 800, S = 50;                       // 50 px per physics-meter
const dpr = Math.min(window.devicePixelRatio || 1, 2);
cv.width = W*dpr; cv.height = H*dpr;
ctx.setTransform(dpr,0,0,dpr,0,0);
const mx = () => W/S, my = () => H/S;                 // world size in meters (9.6 × 16)
const DT = 1/60;

// PARAMS/P/DEFAULTS live in config/params.js; P is the live tuning table the
// game reads at use-site, mutated in place by the sliders below.
// MATERIALS comes from art.js — shared with the level designer.

// -------------------------------------------------------------------
// Levels (positions in meters, world is 9.6 × 16, y points down).
// pegs[0] is the start anchor. blocks are static obstacles
// {x,y,hw,hh, mat?} where mat is a MATERIALS key.
//
// The shipped campaign is NOT hardcoded here — it lives as one JSON file
// per level in the API's game_levels/ dir and is fetched on load by
// loadGameLevels() below. Each level carries a `slug` (its filename) used
// as its interaction-tracking id.
// -------------------------------------------------------------------
let LEVELS = [];
let level = 0, pendingAdvance = false;
let gameMode = 'endless';                      // 'endless' (default) | 'levels'
// which endless variant is running: 'fling' (sling apple→apple) or 'fly' (climb
// the walls through spikes, grabbing coins). All the gameMode==='endless' logic
// (camera ratchet, height, ground thorns) is shared; only generation differs.
let endlessKind = 'fling';                     // 'fling' | 'fly'
let exit = null, blocks = [];

// user-made levels persist in localStorage and join the selector after LEVELS.
// Each record also carries API bookkeeping: apiId (server level_id), published,
// and beaten (has the creator won it since the last save — gates publishing).
let customLevels = [];
try{ customLevels = JSON.parse(localStorage.getItem('slingCustomLevels')) || []; }catch(e){}
function persistCustom(){
  try{ localStorage.setItem('slingCustomLevels', JSON.stringify(customLevels)); }catch(e){}
}
const ALL = () => LEVELS.concat(customLevels);
let testing = false, testLevel = null;         // editor "Test" runs an unsaved level
// a community level pulled from the API and played in place. Holds the server
// level_id (so interactions land on the published level) plus its data + byline.
// Non-null means "we're playing someone else's published level", overriding the
// campaign slot for reset/tracking/HUD/win.
let communityLevel = null;
function trunksFor(w){                          // one tree per ~screen of width
  const n = Math.max(1, Math.round(w/9.6)), sp = w/n;
  return Array.from({length:n}, (_,i)=>sp*(i+0.5));
}
let lvlW = 9.6, lvlH = 16;                     // current world bounds (= screen unless a big level)
let TRUNKS = [4.8];                            // tree trunk x positions
let biome = 'orchard';                         // visual style only — see tree.js

// ---- designer-made polygon obstacles ----
// {verts:[{x,y}...], mat, body:'static'|'dynamic'|'kinematic', breakable,
//  patrol:{pts:[{dx,dy}...], speed, loop}} (legacy patrols carry a single dx/dy)
let polys = [], polyBodies = [];
// ---- designer-made enemy balls: dynamic circles that roll around ----
// {x, y, r} — colliding with one does nothing yet; effect TBD
let circles = [], circleBodies = [];
// ---- teleport portals: [{a:{x,y}, b:{x,y}}], momentum carries through ----
let portals = [];
// ---- coins: [{x, y, type:'red'|'wind', patrol}] — grabbed by flying THROUGH
// them, not attachment points. red scores like an apple, wind grants puffs.
// They can patrol like pegs, so a moving coin makes a timing challenge.
let coins = [];
let redCoinTotal = 0;      // red coins count toward the level's 🍎 X/Y tally
// ---- fly-mode spikes: [{x, y, hw, hh, base, patrol}] — deadly-on-touch blocks
// (not solid colliders, so they can be spawned as the climb generates). Some
// patrol sideways to open and close the gap the player has to thread.
let spikes = [];
const headLock = {p:null};              // portal end the player just exited from

// -------------------------------------------------------------------
// Continuous climb state (world is 9.6 × 16 m, y points down)
// -------------------------------------------------------------------
let pegs = [], branches = [];
let camY = 0, camTarget = 0;                   // viewport top edge, meters
let camX = 0, camTargetX = 0;                  // viewport left edge (big levels scroll sideways)
// when the player pans the view while at rest, the camera stays parked where
// they left it (to line up an off-screen shot) until the axolotl moves again
let camParked = false;
let minY = 16, genY = 0, lastShownH = -1;
let baseY = 16;                                // height-0 reference (start hang point)
// start hang point sits exactly on the camera eye-line (my * CAM_LINE) so the
// opening frame keeps the ground in view, and stays high enough that a full
// pull-back (hang + maxStretch ≈ 3.3 m) clears the thorns
const START = {x:4.8, y:8.5};
const CAM_LINE = 0.58;                         // character rests this far down the screen
const SPIKE_H = 0.6;                           // thorns on the ground are the only thing that kills

// ---- Fly-mode tuning — all the knobs for the spike-climb in one place ----
const FLY = {
  WIDTH_MULT:   2,      // play area width = this × the screen width (1 = single screen)
  SAFE_HEIGHT:  22,     // metres of blue-coin-only warm-up before any danger blocks
  SAFE_COIN_GAP: 2.0,   // vertical spacing of the warm-up blue coins
  ROW_GAP:      6.0,    // base vertical metres between danger rows…
  ROW_GAP_RAND: 2.0,    // …plus a random 0–this on top
  ROW_TIGHTEN:  0.6,    // rows draw this many metres closer at max difficulty
  GAP:          3.2,    // horizontal gap to thread through, easiest…
  GAP_MIN:      2.2,    // …tightening to this at max difficulty
  DIFF_RAMP:    90,     // metres (past the warm-up) to reach max difficulty
  MOVE_CHANCE:  0.12,   // base chance a block slides sideways…
  MOVE_RAMP:    0.30,   // …rising by this much at max difficulty
  MOVE_AMP:     0.6,    // a moving block sweeps this fraction of the gap (never seals it)
  COINS_PER_ROW: 5,     // coins in the trail up through each gap
  COIN_SPACING: 0.85,   // vertical spacing of that trail
  RED_CHANCE:   0.4,    // chance the trail's middle coin is a red (scoring) one
};
let bestH = parseInt(localStorage.getItem('slingBestH')) || 0;
let apples = 0;
let puffs = 0;                                 // wind-puff charges (from wind apples)

let world, head, headCollider, wallColliders = [], pegBodies = [];

// collision groups: wood pegs are solid ONLY to enemy balls — the player
// still flies through pegs and attaches by proximity. A collider pair
// interacts when each side's membership overlaps the other's filter.
const GROUPS = {
  world: (0x0001<<16) | 0xFFFF,   // walls, polys, player: hit everything
  enemy: (0x0004<<16) | 0xFFFF,   // enemy balls: hit everything incl. pegs
  peg:   (0x0002<<16) | 0x0004,   // wood pegs: hit enemy balls only
};
let state, aim = null, aimPrev = null, cooldown = 0, stallFrames = 0;
let auto = false, autoWait = -1, autoPlan = null;   // auto-climb AI
let trail = [], particles = [], winds = [];
let ticks = 0;

function makeWorld(){
  world = new RAPIER.World({x:0, y:P.gravity});
  world.timestep = DT;
  wallColliders = [];
  const wall = (x,y,hw,hh,mat)=>{
    const M = mat && MATERIALS[mat];
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x,y));
    const desc = RAPIER.ColliderDesc.cuboid(hw,hh)
      .setCollisionGroups(GROUPS.world)
      .setRestitution(M ? M.restitution : P.restitution)
      .setFriction(M ? M.friction : P.floorFriction)
      .setFrictionCombineRule(M && M.fRule==='min'
        ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Max);
    if(M && M.rRule==='max') desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max);
    const c = world.createCollider(desc, b);
    wallColliders.push({col:c, mat: M ? mat : null});   // material blocks follow their own sliders
  };
  const t = 0.5;
  if(gameMode==='endless'){
    // width is lvlW (fly mode widens it); the sky is open, walls run 1000 m up
    wall(lvlW/2, my()+t, lvlW/2, t);      // floor only
    wall(-t, my()-500, t, 501);           // left wall
    wall(lvlW+t, my()-500, t, 501);       // right wall
  } else {
    wall(lvlW/2, -t, lvlW/2, t);          // top
    wall(lvlW/2, lvlH+t, lvlW/2, t);      // bottom
    wall(-t, lvlH/2, t, lvlH/2);          // left
    wall(lvlW+t, lvlH/2, t, lvlH/2);      // right
    for(const b of blocks) wall(b.x, b.y, b.hw, b.hh, b.mat);
  }

  // designer polygons: any shape, any material, static/dynamic/kinematic
  polyBodies = [];
  for(const pl of polys){
    if(!pl.verts || pl.verts.length < 3) continue;
    const M = MATERIALS[pl.mat] || MATERIALS.stone;
    const c = polyCentroid(pl.verts);
    const local = pl.verts.map(p=>({x:p.x-c.x, y:p.y-c.y}));
    const bd = pl.body==='dynamic'   ? RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.05).setAngularDamping(0.2)
             : pl.body==='kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased()
             : RAPIER.RigidBodyDesc.fixed();
    bd.setTranslation(c.x, c.y);
    const body = world.createRigidBody(bd);
    for(const tri of triangulate(local)){
      const desc = RAPIER.ColliderDesc.triangle(tri[0], tri[1], tri[2])
        .setCollisionGroups(GROUPS.world)
        .setRestitution(M.restitution)
        .setFriction(M.friction)
        .setDensity(M.density || 1)
        .setFrictionCombineRule(M.fRule==='min'
          ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Max);
      if(M.rRule==='max') desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max);
      world.createCollider(desc, body);
    }
    polyBodies.push({body, def:pl, local, base:c, prevV:{x:0, y:0}});
  }

  // enemy balls: free-rolling dynamic circles
  circleBodies = [];
  for(const cd of circles){
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(cd.x, cd.y).setLinearDamping(0.05).setAngularDamping(0.05));
    world.createCollider(RAPIER.ColliderDesc.ball(cd.r || 0.45)
      .setCollisionGroups(GROUPS.enemy)
      .setRestitution(0.35).setFriction(1.1).setDensity(1.3), body);
    circleBodies.push({body, def:cd, portLock:null});
  }

  // wood pegs get an enemy-only collider so rolling balls can be blocked,
  // parked on, or ramped by them (endless mode has no enemies — skip)
  pegBodies = [];
  if(gameMode!=='endless'){
    for(const p of pegs){
      if(p.type!=='wood') continue;
      const bd = (p.patrol ? RAPIER.RigidBodyDesc.kinematicPositionBased()
                           : RAPIER.RigidBodyDesc.fixed()).setTranslation(p.x, p.y);
      const body = world.createRigidBody(bd);
      world.createCollider(RAPIER.ColliderDesc.ball(0.2)
        .setCollisionGroups(GROUPS.peg)
        .setFriction(0.9).setRestitution(0.3), body);
      pegBodies.push({peg:p, body});
    }
  }

  // the axolotl starts hanging BELOW its apple (gravity is +y = down)
  const start = pegs[0];
  const bd = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(start.x, start.y + P.hang)
    .setLinearDamping(P.ropeDamp)
    .setAngularDamping(P.rollResist);
  head = world.createRigidBody(bd);
  headCollider = world.createCollider(
    RAPIER.ColliderDesc.ball(P.headRadius).setCollisionGroups(GROUPS.world)
      .setRestitution(P.restitution).setFriction(P.friction), head);
}

function genPegsUpTo(yLimit){
  while(genY > yLimit){
    // dense at the start, thinning out over the first ~60 m of climb
    const h = Math.max(0, START.y - genY);      // meters above the start apple
    const sparse = Math.min(h/60, 1);           // 0 → 1 difficulty ramp
    const n = Math.random() < 0.8 - sparse*0.6 ? 2 : 1;
    for(let i=0;i<n;i++){
      // most pegs are apples (one shot, then they fall); some are wood
      // stubs that stay put forever, and a few are wind apples that
      // recharge the tap-puff
      const roll = Math.random();
      const p = {x:1.5+Math.random()*(mx()-3), y:genY+(Math.random()-0.5), lit:false,
                 type: roll<0.15 ? 'wood' : roll<0.24 ? 'wind' : 'apple'};
      pegs.push(p);
      branches.push(Tree.makeBranch(p, TRUNKS));
    }
    genY -= 1.2 + sparse*2.2 + Math.random()*(0.8 + sparse*1.4);
  }
}
// Fly mode: warm up with a stretch of blue coins and no danger, then spawn spike
// blocks that hug one wall (leaving a gap to thread) with a coin trail up the
// gap. Everything here is driven by the FLY constants up top. genY climbs upward
// (decreasing); h is metres climbed above the start.
function genFlyUpTo(yLimit){
  while(genY > yLimit){
    const h = Math.max(0, START.y - genY);
    // --- warm-up zone: blue coins only, so the player learns to fly first ---
    if(h < FLY.SAFE_HEIGHT){
      const cx = 1 + Math.random()*(lvlW - 2);
      coins.push({x:cx, y:genY, type:'wind', base:{x:cx, y:genY}, dead:false, fade:0, vy:0});
      genY -= FLY.SAFE_COIN_GAP;
      continue;
    }
    // --- danger zone: difficulty ramps over DIFF_RAMP metres past the warm-up ---
    const diff = Math.min((h - FLY.SAFE_HEIGHT) / FLY.DIFF_RAMP, 1);
    const y = genY;
    const left = Math.random() < 0.5;               // which wall the block hugs
    const gap = FLY.GAP - (FLY.GAP - FLY.GAP_MIN)*diff;
    const blockW = lvlW - gap;
    const hw = blockW/2, hh = 0.3 + Math.random()*0.3;
    const cx = left ? hw : lvlW - hw;               // block sits against left or right wall
    // some blocks slide toward the gap and back — but never seal it fully
    const moving = Math.random() < FLY.MOVE_CHANCE + FLY.MOVE_RAMP*diff;
    const amp = gap * FLY.MOVE_AMP;
    const patrol = moving
      ? {pts:[{dx: left ? amp : -amp, dy:0}], speed: 0.8 + diff*1.4, loop:false}
      : null;
    spikes.push({x:cx, y, hw, hh, base:{x:cx, y}, patrol});
    // a trail of (mostly blue) coins runs up through the gap
    const coinX = left ? lvlW - gap/2 : gap/2;
    for(let k=0; k<FLY.COINS_PER_ROW; k++){
      const cy = y - 0.15 - k*FLY.COIN_SPACING;
      const mid = k === (FLY.COINS_PER_ROW>>1);
      coins.push({x:coinX, y:cy, type: (mid && Math.random()<FLY.RED_CHANCE) ? 'red' : 'wind',
        base:{x:coinX, y:cy}, dead:false, fade:0, vy:0});
    }
    genY -= FLY.ROW_GAP + Math.random()*FLY.ROW_GAP_RAND - diff*FLY.ROW_TIGHTEN;
  }
}
function reset(){
  spikes = [];
  if(gameMode==='endless'){
    const fly = endlessKind==='fly';
    // fly mode widens the shaft (and scrolls horizontally to follow the player)
    lvlW = fly ? mx()*FLY.WIDTH_MULT : mx();
    lvlH = my(); TRUNKS = trunksFor(lvlW);
    // every endless run climbs a different biome (style only)
    const bk = Object.keys(BIOMES);
    biome = bk[Math.floor(Math.random()*bk.length)];
    // fling starts on an apple; fly starts on a neutral wood ledge (no scoring),
    // centred in the wider shaft
    pegs = [{...START, x: fly ? lvlW/2 : START.x, lit:false, type: fly ? 'wood' : undefined}];
    exit = null; blocks = []; polys = []; circles = []; portals = []; coins = []; redCoinTotal = 0;
    branches = [Tree.makeBranch(pegs[0], TRUNKS)];
    genY = START.y - 2.5;
    baseY = START.y + P.hang; minY = baseY; lastShownH = -1;
    if(fly) genFlyUpTo(-15); else genPegsUpTo(-15);
    apples = 0;
    camY = 0; camTarget = 0;
    // frame horizontally on the start (0 for the single-screen fling shaft)
    camX = camTargetX = Math.min(Math.max(pegs[0].x - mx()/2, 0), Math.max(lvlW - mx(), 0));
  } else {
    level = Math.min(level, ALL().length-1);
    const L = testing ? testLevel : (communityLevel ? communityLevel.data : ALL()[level]);
    // campaign is fetched async — nothing to play yet (offline or still loading)
    if(!L){
      pegs = [{...START, lit:false}]; exit = null;
      blocks = []; polys = []; circles = []; portals = []; coins = []; redCoinTotal = 0;
      lvlW = mx(); lvlH = my(); TRUNKS = [mx()/2]; biome = 'orchard';
      branches = [Tree.makeBranch(pegs[0], TRUNKS)];
      camX = camTargetX = 0; camY = camTarget = 0;
      makeWorld(); pegs[0].lit = true; attach(pegs[0], true);
      cooldown = 0; stallFrames = 0; aim = null; aimPrev = null; headLock.p = null;
      autoPlan = null; autoWait = -1; trail = []; particles = []; winds = []; puffs = 0;
      pendingAdvance = false; updateHud();
      document.getElementById('msg').style.display = 'none';
      return;
    }
    lvlW = L.w || mx(); lvlH = L.h || my();
    TRUNKS = L.trunks || [lvlW/2];
    biome = L.biome || 'orchard';
    pegs = L.pegs.map(p=>({...p, lit:false, base:{x:p.x, y:p.y}}));
    exit = L.exit;
    blocks = L.blocks || [];
    polys = L.polys || [];
    circles = (L.circles || []).map(c=>({...c}));
    portals = (L.portals || []).map(q=>({a:{...q.a}, b:{...q.b}}));
    coins = (L.coins || []).map(c=>({x:c.x, y:c.y, type: c.type==='wind' ? 'wind' : 'red',
      patrol:c.patrol, base:{x:c.x, y:c.y}, dead:false, fade:0, vy:0}));
    redCoinTotal = coins.filter(c=>c.type==='red').length;
    // patrolling pegs float free — a tree branch can't follow them
    branches = pegs.filter(p=>!p.patrol).map(p=>Tree.makeBranch(p, TRUNKS));
    // open framed on the start apple, clamped inside the level
    camX = camTargetX = Math.min(Math.max(pegs[0].x - mx()/2, 0), Math.max(lvlW - mx(), 0));
    camY = camTarget  = Math.min(Math.max(pegs[0].y + P.hang - my()*0.5, 0), Math.max(lvlH - my(), 0));
  }
  makeWorld();
  pegs[0].lit = true;
  attach(pegs[0], true);
  cooldown = 0; stallFrames = 0; aim = null; aimPrev = null; headLock.p = null;
  autoPlan = null; autoWait = -1;
  trail = []; particles = []; winds = [];
  puffs = 0;
  camParked = false;                 // a fresh attempt re-centres on the axolotl
  pendingAdvance = false;
  updateHud();
  document.getElementById('msg').style.display = 'none';
}

// -------------------------------------------------------------------
// Interaction tracking — feeds the API's `interactions` table so we can
// see which levels get played, failed, retried and beaten. All best-effort.
// -------------------------------------------------------------------
function slugify(s){
  return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'level';
}
// Identify the level being played. Campaign levels are 'game' levels (keyed by
// their server slug); localStorage customs are 'user' levels; designer drafts
// aren't tracked.
function currentLevelRef(){
  if(gameMode==='endless') return {id:'endless', type:'game'};
  if(testing) return null;
  // someone else's published level — stats land on its server level_id so the
  // creator's win/loss numbers reflect everyone's plays
  if(communityLevel) return {id:communityLevel.apiId, type:'user'};
  const L = ALL()[level];
  if(!L) return null;
  const name = slugify(L.name || ('level-'+(level+1)));
  return L.custom ? {id:'custom-'+name, type:'user'} : {id:L.slug || name, type:'game'};
}
function trackEvent(event){
  const ref = currentLevelRef();
  if(ref && SlangAPI) SlangAPI.logInteraction(ref.id, ref.type, event);
}
// explicit restart (button / R key): records a 'reset' outcome for the attempt
function manualReset(){
  trackEvent('reset');
  reset();
}

// signature of a level's playable content (ignores API bookkeeping), so a
// tested draft can be matched back to its saved record
function coreSig(o){
  const {apiId, published, beaten, ...core} = o || {};
  return JSON.stringify(core);
}
// the saved custom-level record the current play "belongs to", if the player
// owns it — a directly-played custom level, or a designer test of a saved one
function ownedRecordForWin(){
  if(gameMode!=='levels') return null;
  if(communityLevel) return null;   // playing someone else's level — not ours to publish
  if(testing){
    if(!testLevel) return null;
    const sig = coreSig(testLevel);
    return customLevels.find(c=> c.apiId && coreSig(c)===sig) || null;
  }
  const L = ALL()[level];
  return (L && L.custom && L.apiId) ? L : null;
}
// strip local bookkeeping to get the pure level_data we send to the API
function cleanLevel(o){ const {apiId, published, beaten, ...core} = o; return core; }
// shared publish path for the win screen + the designer button
async function apiPublishRecord(rec){
  if(!rec) throw new Error('Save this level first');
  if(!SlangAPI) throw new Error('API unavailable');
  if(!rec.apiId) await syncLevelToApi(rec, cleanLevel(rec));   // ensure it exists server-side
  if(!rec.apiId) throw new Error('Could not reach the server');
  if(!rec.beaten) throw new Error('Win this level before publishing');
  await SlangAPI.publishLevel(rec.apiId);
  rec.published = true; persistCustom(); buildLevelSelect();
  return true;
}
function updateHud(){
  if(gameMode==='endless'){
    document.getElementById('apples').textContent = apples;
    document.getElementById('best').textContent = bestH;
  } else {
    // red coins are apples too: count collected ones (total minus those still
    // out there) and fold them into both sides of the 🍎 X/Y tally
    const redLeft = coins.filter(c=>c.type==='red' && !c.dead).length;
    document.getElementById('score').textContent =
      pegs.filter(p=>p.lit).length + (redCoinTotal - redLeft);
    document.getElementById('total').textContent = pegs.length + redCoinTotal;
    document.getElementById('lvl').textContent =
      communityLevel ? '🌐' : (testing ? 'TEST' : `${level+1}/${ALL().length}`);
  }
}
// the toggle's three keys map onto (gameMode, endlessKind)
function modeKey(){ return gameMode==='levels' ? 'levels' : endlessKind; }
function syncModeUI(){
  const lv = gameMode==='levels';
  const key = modeKey();                       // 'fling' | 'fly' | 'levels'
  // segmented toggle reflects the CURRENT mode
  for(const b of document.querySelectorAll('#modeToggle button')){
    const on = b.dataset.mode === key;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  document.getElementById('pegBox').style.display = lv ? '' : 'none';
  document.getElementById('browseBtn').style.display = (lv && !testing) ? '' : 'none';
  document.getElementById('endlessBox').style.display = lv ? 'none' : '';
  // the auto-climber only understands apple-fling; hide it in fly & levels
  autoBtn.style.display = (!lv && endlessKind==='fling') ? '' : 'none';
}
function setMode(mode){
  const nextGame = mode==='levels' ? 'levels' : 'endless';
  const nextKind = mode==='fly' ? 'fly' : 'fling';
  // already exactly here (and nothing overriding) → no-op
  if(nextGame===gameMode && (nextGame==='levels' || nextKind===endlessKind)
     && !testing && !communityLevel) return;
  gameMode = nextGame;
  endlessKind = nextKind;
  testing = false;
  communityLevel = null;
  if(designing){ Designer.close(); designing = false; }
  if(gameMode!=='endless' || endlessKind!=='fling') setAuto(false);   // auto is fling-only
  syncModeUI();
  reset();
}
for(const b of document.querySelectorAll('#modeToggle button'))
  b.onclick = ()=> setMode(b.dataset.mode);

// Sound (sfx table + mute state) lives in audio/sfx.js.
document.getElementById('mute').onclick = (e)=>{
  const m = toggleMute();
  e.currentTarget.textContent = m ? '🔇 Muted' : '🔊 Sound';
};

// Fullscreen — the game plays best without the mobile browser chrome eating
// screen space and hijacking edge swipes. Toggling must happen inside the tap.
const fsBtn = document.getElementById('fsBtn');
const fsTarget = document.documentElement;
fsBtn.onclick = ()=>{
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if(fsEl){
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else {
    (fsTarget.requestFullscreen || fsTarget.webkitRequestFullscreen)?.call(fsTarget);
  }
};
document.addEventListener('fullscreenchange', ()=>{
  const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
  fsBtn.textContent = on ? '🡼 Exit' : '⛶ Fullscreen';
  fsBtn.title = on ? 'Exit fullscreen' : 'Fullscreen';
});

// ⋯ overflow menu — on phones the peripheral utilities collapse behind this.
// (On desktop #utilGroup is always inline and #moreBtn is hidden by CSS.)
const moreBtn = document.getElementById('moreBtn');
const utilGroup = document.getElementById('utilGroup');
function closeUtilMenu(){ utilGroup.classList.remove('open'); moreBtn.setAttribute('aria-expanded','false'); }
moreBtn.onclick = (e)=>{
  e.stopPropagation();
  const open = utilGroup.classList.toggle('open');
  moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
};
// picking any utility, or tapping outside, dismisses the menu
utilGroup.addEventListener('click', ()=> closeUtilMenu());
document.addEventListener('click', e=>{
  if(utilGroup.classList.contains('open') && !e.target.closest('#utilWrap')) closeUtilMenu();
});

// player identity: the clickable name (shown on levels they share). Falls back
// to a local "Guest" label if the API is unreachable — the game never blocks.
const nameBtn = document.getElementById('nameBtn');
function refreshNameBtn(){
  const name = SlangAPI && SlangAPI.getPublicName();
  nameBtn.textContent = '👤 ' + (name || 'Guest');
}
nameBtn.onclick = ()=>{
  if(!SlangAPI) return;
  if(!SlangAPI.getPublicName()){        // offline / not yet initialised — retry
    SlangAPI.initUser().then(refreshNameBtn);
    return;
  }
  SlangAPI.showNameChanger(()=> refreshNameBtn());
};
refreshNameBtn();
if(SlangAPI) SlangAPI.initUser().then(refreshNameBtn).catch(()=>{});

// -------------------------------------------------------------------
// Input (pointer events cover mouse + touch + pen)
// -------------------------------------------------------------------
function pointer(e){
  const r = cv.getBoundingClientRect();
  return {x: (e.clientX-r.left)*(W/r.width)/S + camX, y: (e.clientY-r.top)*(H/r.height)/S + camY};
}

// ---- camera peek: right-drag (mouse) or two-finger drag (touch) pans the
// view to scout the level; on release the camera eases back to the player ----
let peek = null;                 // {sx, sy, x0, y0} — drag origin + camera at grab
const touchPts = new Map();      // live touch pointers (two = peek gesture)
// peeking is a planning move: only while attached to a peg (apple) — that way
// mid-flight taps stay unambiguous, so puffs always fire instantly with no
// two-finger gesture watching to steal the first finger
// the axolotl is "at rest": anchored to a peg, or settled still on a platform.
// (aiming counts — you're anchored and lining up a shot.)
function axolotlAtRest(){
  if(state.mode==='resting' || state.mode==='aiming') return true;
  if(state.mode==='grounded'){ const v = head.linvel(); return Math.hypot(v.x, v.y) < 0.6; }
  return false;
}
function canPeek(){
  if(state.mode==='resting' || state.mode==='aiming') return pegs.includes(state.peg);
  if(state.mode==='grounded') return axolotlAtRest();   // settled on a platform
  return false;
}
function clampCamX(x){ return Math.min(Math.max(x, 0), Math.max(lvlW - mx(), 0)); }
function clampCamY(y){
  const maxY = Math.max(lvlH - my(), 0);
  // endless mode is open-topped: peek as far up as you like, never below ground
  return gameMode==='endless' ? Math.min(y, maxY) : Math.min(Math.max(y, 0), maxY);
}
function startPeek(sx, sy){
  if(state.mode==='aiming' && !autoPlan) cancelAim();
  peek = {sx, sy, x0:camX, y0:camY};
  // panning while at rest parks the view — it won't snap back to the axolotl
  // until it moves (launches / leaves its perch)
  if(axolotlAtRest()) camParked = true;
}
const PEEK_GAIN = 2.5;           // pan faster than 1:1 so big maps are reachable
function movePeek(sx, sy){
  const r = cv.getBoundingClientRect();
  camX = clampCamX(peek.x0 - (sx-peek.sx)*PEEK_GAIN*(W/r.width)/S);
  camY = clampCamY(peek.y0 - (sy-peek.sy)*PEEK_GAIN*(H/r.height)/S);
}
function cancelAim(){
  // let go of the pull without launching — settle back onto the anchor
  const peg = state.peg;
  aim = null; aimPrev = null;
  head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  if(pegs.includes(peg)){ attach(peg, true); }
  else {
    head.setLinearDamping(P.airDrag);
    state = {mode:'flying', from:null, fromPhase:2, age:60};
  }
}
// nearest point on any solid surface — the tongue anchors HERE, not to the
// air below the axolotl. If the closest surface is a moving body (kinematic
// or dynamic polygon), the owner comes back so the anchor can ride along.
function surfaceAnchor(t){
  let best = null;
  const consider = (x, y, d, pb)=>{ if(!best || d < best.dist) best = {x, y, dist:d, pb: pb||null}; };
  consider(0, t.y, Math.abs(t.x));                       // left wall
  consider(lvlW, t.y, Math.abs(lvlW-t.x));               // right wall
  consider(t.x, lvlH, Math.abs(lvlH-t.y));               // floor
  if(gameMode!=='endless') consider(t.x, 0, Math.abs(t.y));  // ceiling only in levels
  for(const b of blocks){
    let cx = Math.min(Math.max(t.x, b.x-b.hw), b.x+b.hw);
    let cy = Math.min(Math.max(t.y, b.y-b.hh), b.y+b.hh);
    if(cx===t.x && cy===t.y){                            // inside → nearest face
      if(b.hw-Math.abs(t.x-b.x) < b.hh-Math.abs(t.y-b.y)) cx = b.x + Math.sign(t.x-b.x || 1)*b.hw;
      else                                                cy = b.y + Math.sign(t.y-b.y || 1)*b.hh;
    }
    consider(cx, cy, Math.hypot(t.x-cx, t.y-cy));
  }
  for(const pb of polyBodies){
    const wv = polyWorldVerts(pb);
    for(let i=0;i<wv.length;i++){
      const a = wv[i], b = wv[(i+1)%wv.length];
      const dx=b.x-a.x, dy=b.y-a.y, l2=dx*dx+dy*dy;
      const u = l2 ? Math.min(Math.max(((t.x-a.x)*dx+(t.y-a.y)*dy)/l2, 0), 1) : 0;
      const px=a.x+u*dx, py=a.y+u*dy;
      consider(px, py, Math.hypot(t.x-px, t.y-py), pb);
    }
  }
  return best;
}
function nearSurface(){
  // forgiving proximity check: a bouncing ball spends half its time a hair
  // off the ground, so require "close to" rather than strict contact
  const t = head.translation();
  return surfaceAnchor(t).dist - P.headRadius < 0.45;
}
// anchors stuck onto a moving body carry local coords; refresh world pos
function followAnchor(){
  const pg = state.peg;
  if(!pg || !pg.follow) return;
  const b = pg.follow.pb.body, tt = b.translation(), rot = b.rotation();
  const cr = Math.cos(rot), sr = Math.sin(rot);
  pg.x = tt.x + cr*pg.follow.lx - sr*pg.follow.ly;
  pg.y = tt.y + sr*pg.follow.lx + cr*pg.follow.ly;
}
function down(e){
  if(designing) return;
  if(e.pointerType==='touch'){
    touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(touchPts.size === 2){
      // second finger lands → camera peek from the fingers' midpoint
      if(canPeek()){
        const [a,b] = [...touchPts.values()];
        startPeek((a.x+b.x)/2, (a.y+b.y)/2);
      }
      e.preventDefault();
      return;
    }
  }
  if(e.button === 2){ if(canPeek()) startPeek(e.clientX, e.clientY); e.preventDefault(); return; }
  if(peek) return;                       // panning — no aiming or puffing
  const p = pointer(e), t = head.translation();
  const dist = Math.hypot(p.x-t.x, p.y-t.y);
  if(dist >= P.grabRadius){
    // tap clearly away from the player: a puff of wind blows it toward the tap
    // (later this will cost air apples; free while we tune the feel)
    if(dist > P.puffDead &&
       (state.mode==='flying' || state.mode==='grounded' || state.mode==='resting')){
      puff(t, p, dist);
      e.preventDefault();
    }
    return;
  }
  if(state.mode === 'resting'){
    head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    state = {mode:'aiming', peg: state.peg, restLen:P.hang};
  } else if(state.mode === 'grounded' || (state.mode === 'flying' && nearSurface())){
    // grab it whenever it's touching a surface — no need to wait for it to
    // stop; the anchor is the nearest point ON the surface (a wall counts,
    // not just the ground), so the tongue never sticks to thin air
    head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const a = surfaceAnchor(t);
    const peg = {x:a.x, y:a.y};
    if(a.pb && a.pb.def.body !== 'static'){
      // moving surface: remember the spot in body-local coords so the
      // anchor rides along with it
      const tt = a.pb.body.translation(), rot = a.pb.body.rotation();
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const dx = a.x-tt.x, dy = a.y-tt.y;
      peg.follow = {pb:a.pb, lx: cr*dx + sr*dy, ly: -sr*dx + cr*dy};
    }
    state = {mode:'aiming', peg, restLen: Math.min(Math.max(a.dist, P.headRadius), P.hang)};
  } else return;
  aim = p;
  aimPrev = {x:t.x, y:t.y};   // sweep origin: where the drag started
  cv.setPointerCapture?.(e.pointerId);
  e.preventDefault();
}
function move(e){
  if(designing) return;
  if(e.pointerType==='touch' && touchPts.has(e.pointerId)){
    touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(peek && touchPts.size >= 2){
      const [a,b] = [...touchPts.values()];
      movePeek((a.x+b.x)/2, (a.y+b.y)/2);
      e.preventDefault();
      return;
    }
  } else if(peek && (e.buttons & 2)){
    movePeek(e.clientX, e.clientY);
    e.preventDefault();
    return;
  }
  if(state.mode==='aiming'){ aim = pointer(e); e.preventDefault(); }
}
function up(e){
  if(designing) return;
  if(e.pointerType==='touch'){
    touchPts.delete(e.pointerId);
    if(peek && touchPts.size < 2) peek = null;   // camera eases home from here
  }
  if(e.button === 2 && peek){ peek = null; e.preventDefault(); return; }
  if(state.mode!=='aiming' || autoPlan) return;   // the AI owns its own shot
  release();
  e.preventDefault();
}
function cancelPtr(e){
  touchPts.delete(e.pointerId);
  if(peek && touchPts.size < 2 && e.pointerType==='touch') peek = null;
}
function release(){
  const peg = state.peg, a = clampAim();
  let dx = peg.x - a.x, dy = peg.y - a.y;             // sling fires THROUGH the anchor
  const d = Math.hypot(dx,dy) || 1e-3;
  // only the pull beyond the tongue's natural rest length creates tension
  const tension = Math.min(d - state.restLen, P.maxStretch);
  head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  aim = null; aimPrev = null;
  if(tension < 0.05){
    // no tension in the tongue — nothing to launch, just let go
    head.setLinvel({x:0, y:0}, true);
    if(pegs.includes(peg)){ attach(peg, true); }
    else { head.setLinearDamping(P.airDrag); state = {mode:'grounded'}; }
    return;
  }
  head.setLinvel({x:(dx/d)*tension*P.launch, y:(dy/d)*tension*P.launch}, true);
  head.setLinearDamping(P.airDrag);
  head.setAngularDamping(P.rollResist);
  if(pegs.includes(peg) && peg.type !== 'wood'){
    // harvested apples break off and tumble away — no coming back;
    // wood pegs are part of the tree and stay forever
    peg.dead = true; peg.vy = -1; peg.fade = 1;
  }
  // fromPhase tracks the pass back through the origin apple: the axolotl
  // fires straight through it, so it only becomes re-grabbable once it has
  // entered and then left the catch radius again (age is a safety fallback).
  state = {mode:'flying', from: pegs.includes(peg) ? peg : null, fromPhase: 0, age: 0};
  cooldown = P.cooldown; stallFrames = 0;
  sfx.launch();
}
cv.addEventListener('pointerdown', down);
cv.addEventListener('pointermove', move);
cv.addEventListener('pointerup', up);
window.addEventListener('pointerup', up);
window.addEventListener('pointercancel', cancelPtr);
cv.addEventListener('contextmenu', e=>e.preventDefault());   // right button = peek
// --- keyboard flying (desktop): each arrow/WASD tap fires exactly one puff in
// that direction — the keyboard twin of a single tap-puff. Costs a wind charge
// like tapping, so blue coins still gate flying. ---
const PUFF_KEYS = {
  arrowleft:[-1,0], arrowright:[1,0], arrowup:[0,-1], arrowdown:[0,1],
  a:[-1,0], d:[1,0], w:[0,-1], s:[0,1],
};
window.addEventListener('keydown', e=>{
  if(designing || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
  if(e.key==='r' || e.key==='R') manualReset();
  const dir = PUFF_KEYS[e.key.toLowerCase()];
  if(dir){
    e.preventDefault();                      // no page scroll while flying
    if(e.repeat) return;                     // one tap = one puff (ignore key auto-repeat)
    if(puffs > 0 && (state.mode==='flying' || state.mode==='grounded' || state.mode==='resting')){
      const t = head.translation();
      const mul = dir[1]===0 ? 1/3 : 1;        // left/right puffs are gentler than up/down
      puff(t, {x:t.x+dir[0], y:t.y+dir[1]}, Math.hypot(dir[0], dir[1]), mul);
    }
  }
});
document.getElementById('reset').onclick = manualReset;
document.getElementById('again').onclick = ()=>{
  // community levels just replay themselves (reset reads communityLevel, not `level`)
  if(gameMode==='levels' && !testing && !communityLevel){
    if(pendingAdvance) level++;
    else if(state.result==='win') level = 0;   // beat the last level → start over
  }
  reset();
};

// -------------------------------------------------------------------
// Auto climb — sweeps launch angle × tension, simulates each shot with
// the same integration the physics uses, and takes the one that catches
// the highest apple. Shots that would clip a wall or the thorns are out.
// -------------------------------------------------------------------
function autoThink(){
  const peg = state.peg;
  const CR = P.headRadius + P.attachPad, r = P.headRadius;
  const damp = 1/(1 + P.airDrag*DT);
  const targets = pegs.filter(p => !p.dead && p !== peg);
  if(!targets.length) return null;
  let best = null;
  const ANGLES = 88, TENSIONS = 7;
  for(let ai = 0; ai <= ANGLES; ai++){
    const ang = -Math.PI*0.02 - Math.PI*0.96*ai/ANGLES;   // sweep the upward arc
    const cx = Math.cos(ang), cy = Math.sin(ang);
    for(let ti = 1; ti <= TENSIONS; ti++){
      const s = P.maxStretch * ti/TENSIONS;
      // pull-back point sits opposite the launch direction, past tongue rest length
      const ax = peg.x - cx*(P.hang + s), ay = peg.y - cy*(P.hang + s);
      if(ax < r || ax > mx()-r) continue;
      if(ay + r > my() - SPIKE_H) continue;               // don't dip into the thorns
      let px = ax, py = ay, vx = cx*s*P.launch, vy = cy*s*P.launch;
      for(let i = 0; i < 240; i++){
        vy += P.gravity*DT; vx *= damp; vy *= damp;
        px += vx*DT; py += vy*DT;
        if(px < r || px > mx()-r) break;                  // wall bounces are a gamble — pass
        if(py + r > my() - SPIKE_H + 0.15) break;         // thorned
        let hit = null;
        for(const p of targets){
          if(Math.hypot(px-p.x, py-p.y) < CR){ hit = p; break; }
        }
        if(hit){
          if(!best || hit.y < best.y || (hit.y === best.y && i < best.i))
            best = {a:{x:ax, y:ay}, target:hit, y:hit.y, i};
          break;
        }
      }
    }
  }
  return best;
}
function startAutoShot(){
  const plan = autoThink();
  if(!plan){ setAuto(false); return; }   // nowhere to go — hand control back
  const t = head.translation();
  head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  state = {mode:'aiming', peg: state.peg, restLen: P.hang};
  aim = {x: t.x, y: t.y};
  aimPrev = {x: t.x, y: t.y};
  autoPlan = {a: plan.a, target: plan.target, from: {x: t.x, y: t.y}, t: 0, dur: 34, hold: 12};
}
const autoBtn = document.getElementById('autoBtn');
function setAuto(on){
  auto = on;
  autoBtn.textContent = on ? '🤖 Auto: on' : '🤖 Auto';
  autoBtn.classList.toggle('on', on);
  autoWait = -1;
  if(!on && autoPlan){
    // cancelled mid-pull: let go gently and settle back onto the apple
    autoPlan = null; aim = null;
    head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    attach(state.peg, true);
  }
}
autoBtn.onclick = ()=> setAuto(!auto);

// -------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------
function clampAim(){
  const peg = state.peg;
  let dx = aim.x-peg.x, dy = aim.y-peg.y, d = Math.hypot(dx,dy);
  const lim = P.maxStretch + state.restLen;
  if(d>lim){ dx*=lim/d; dy*=lim/d; }
  const r = P.headRadius;
  let x = Math.min(Math.max(peg.x+dx, r), lvlW-r);
  let y = Math.min(peg.y+dy, lvlH-r);
  if(gameMode!=='endless') y = Math.max(y, r);   // no ceiling in endless mode
  // sweep from the previous drag position so the pull can't tunnel through a
  // block: each substep pushes back out on the side the drag came from
  if((blocks.length || polyBodies.length) && aimPrev){
    let px = aimPrev.x, py = aimPrev.y;
    const steps = 6;
    for(let i=1;i<=steps;i++){
      let nx = aimPrev.x + (x-aimPrev.x)*i/steps;
      let ny = aimPrev.y + (y-aimPrev.y)*i/steps;
      for(const b of blocks){
        if(Math.abs(nx-b.x) < b.hw+r && Math.abs(ny-b.y) < b.hh+r){
          const outX = Math.abs(px-b.x) - (b.hw+r);   // ≥0 → came from outside on x
          const outY = Math.abs(py-b.y) - (b.hh+r);
          if(outX >= outY) nx = b.x + Math.sign(px-b.x || 1)*(b.hw+r);
          else             ny = b.y + Math.sign(py-b.y || 1)*(b.hh+r);
          // corner case: still overlapping → clamp the other axis too
          if(Math.abs(nx-b.x) < b.hw+r && Math.abs(ny-b.y) < b.hh+r){
            if(outX >= outY) ny = b.y + Math.sign(py-b.y || 1)*(b.hh+r);
            else             nx = b.x + Math.sign(px-b.x || 1)*(b.hw+r);
          }
        }
      }
      // solid polygons just stop the drag at the surface (no slide)
      for(const pb of polyBodies){
        if(pb.def.body === 'dynamic') continue;
        const t = pb.body.translation(), rot = pb.body.rotation();
        const cr = Math.cos(rot), sr = Math.sin(rot);
        const dxp = nx-t.x, dyp = ny-t.y;
        if(pointInPoly(cr*dxp + sr*dyp, -sr*dxp + cr*dyp, pb.local)){ nx = px; ny = py; break; }
      }
      px = nx; py = ny;
    }
    x = px; y = py;
  }
  return {x, y};
}
function puff(t, p, dist, mul=1){
  if(puffs <= 0){ sfx.dud(); return; }          // out of wind — collect a wind apple
  puffs--;
  const nx = (p.x-t.x)/dist, ny = (p.y-t.y)/dist;
  // impulse scaled by mass so the slider reads as delta-v in m/s; `mul` lets a
  // caller soften the kick (sideways key-puffs are weaker than up/down)
  head.applyImpulse({x:nx*P.puffForce*mul*head.mass(), y:ny*P.puffForce*mul*head.mass()}, true);
  // a nudged "grounded" ball is airborne again — let the normal flying
  // logic (peg catching, settle-to-grounded) take over
  if(state.mode==='grounded'){
    state = {mode:'flying', from:null, fromPhase:2, age:60};
    stallFrames = 0;
  }
  // wind streaks: spawned upwind of the player, streaming past it
  for(let i=0;i<14;i++){
    const off = (Math.random()-0.5)*1.8;              // spread across the gust
    const back = 0.4 + Math.random()*1.3;             // start behind the player
    const sp = 4 + Math.random()*3.5;
    winds.push({
      x: t.x - nx*back - ny*off,
      y: t.y - ny*back + nx*off,
      vx: nx*sp, vy: ny*sp,
      life: 0.55 + Math.random()*0.35,
    });
  }
  sfx.puff();
}
function burst(x, y, color, n=18){
  for(let i=0;i<n;i++){
    const a = Math.random()*Math.PI*2, sp = 1+Math.random()*3.5;
    particles.push({x, y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp-1, life:1, color});
  }
}
function attach(peg, quiet=false){
  // the axolotl keeps its momentum: the soft tongue in tick() catches it,
  // stretching under load and springing back as it swings in
  head.setLinearDamping(P.ropeDamp);
  state = {mode:'resting', peg};
  stallFrames = 0;
  if(!peg.lit){
    peg.lit = true;
    apples++; updateHud();
    if(peg.type === 'wind'){
      puffs += P.puffPer;                       // stock up on tap-puffs
      burst(peg.x, peg.y, '#9fdcff');
    } else {
      burst(peg.x, peg.y, '#ff8f74');
    }
    sfx.light();
  } else if(!quiet){
    sfx.attach();
  }
}
function reachedExit(t){ return exit && Math.hypot(t.x-exit.x, t.y-exit.y) < P.exitRadius; }
function win(){
  const lit = pegs.filter(p=>p.lit).length;
  const perfect = pegs.every(p=>p.lit) ? 'Perfect! ' : '';
  trackEvent('complete');
  // beating your own level unlocks publishing it
  const owned = ownedRecordForWin();
  if(owned){ owned.beaten = true; persistCustom(); }
  if(testing){
    pendingAdvance = false;
    document.getElementById('msgtext').textContent =
      `${perfect}✅ Test passed! (🍎 ${lit}/${pegs.length})`;
    document.getElementById('again').textContent = 'Test again';
  } else if(communityLevel){
    pendingAdvance = false;
    document.getElementById('msgtext').textContent =
      `${perfect}Beat ${communityLevel.title || 'this level'}! ✨ (🍎 ${lit}/${pegs.length})`;
    document.getElementById('again').textContent = 'Play again';
  } else {
    pendingAdvance = level+1 < ALL().length;
    document.getElementById('msgtext').textContent = pendingAdvance
      ? `${perfect}Level ${level+1} complete! ✨ (🍎 ${lit}/${pegs.length})`
      : `${perfect}You beat all ${ALL().length} levels! 🏆`;
    document.getElementById('again').textContent = pendingAdvance ? 'Next level' : 'Play again';
  }
  // offer to publish when the player just beat their own unpublished level
  showPublishOnWin(owned && !owned.published ? owned : null);
  document.getElementById('msg').style.display = 'flex';
  head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  burst(exit.x, exit.y, '#78b4ff', 30);
  sfx.win();
  updateHud();
  state = {mode:'done', result:'win'};
}
// the end-screen Publish button — only shown when you beat your own draft
let pendingPublishRec = null;
const publishBtn = document.getElementById('publishBtn');
function showPublishOnWin(rec){
  pendingPublishRec = rec;
  publishBtn.style.display = rec ? '' : 'none';
  publishBtn.disabled = false;
  publishBtn.textContent = '📤 Publish level';
}
publishBtn.onclick = async ()=>{
  if(!pendingPublishRec) return;
  publishBtn.disabled = true;
  publishBtn.textContent = 'Publishing…';
  try{
    await apiPublishRecord(pendingPublishRec);
    publishBtn.textContent = '✓ Published!';
    pendingPublishRec = null;
  }catch(e){
    publishBtn.textContent = '⚠ ' + (e.message || 'Failed');
    publishBtn.disabled = false;
  }
};

// patrol offset at a given time. Waypoints are relative to the rest pose;
// the path is rest → pts[0] → pts[1] → …, walked at constant speed.
// loop:true closes the circuit back to rest; otherwise it ping-pongs.
// Legacy patrols ({dx,dy}) become a single eased ping-pong, same feel as before.
function patrolOffset(pat, time){
  const pts = (pat.pts && pat.pts.length) ? pat.pts : [{dx:pat.dx||0, dy:pat.dy||0}];
  const nodes = [{x:0,y:0}, ...pts.map(p=>({x:p.dx||0, y:p.dy||0}))];
  const loop = !!pat.loop && nodes.length > 2;
  if(loop) nodes.push({x:0,y:0});
  const acc = [0];
  let L = 0;
  for(let i=1;i<nodes.length;i++){
    L += Math.hypot(nodes[i].x-nodes[i-1].x, nodes[i].y-nodes[i-1].y);
    acc.push(L);
  }
  if(L < 0.02) return null;
  const speed = Math.max(pat.speed||2, 0.01);
  let s;
  if(loop) s = (time*speed) % L;
  else {
    const period = 2*L/speed;
    const ph = (time % period)/period;
    let k = ph < 0.5 ? ph*2 : 2-ph*2;
    if(nodes.length === 2) k = k*k*(3-2*k);   // smoothstep keeps the classic two-point feel
    s = k*L;
  }
  let i = 1;
  while(i < acc.length-1 && acc[i] < s) i++;
  const u = (s - acc[i-1])/((acc[i]-acc[i-1]) || 1);
  return {x: nodes[i-1].x + (nodes[i].x-nodes[i-1].x)*u,
          y: nodes[i-1].y + (nodes[i].y-nodes[i-1].y)*u};
}

// teleport: a body whose centre enters one end pops out of the other with
// its velocity intact. `holder[key]` remembers the exit portal so nothing
// re-teleports until it has properly left that ring.
const PORTAL_R = 0.55;
function portalHop(body, holder, key){
  const t = body.translation();
  const lock = holder[key];
  if(lock){
    if(Math.hypot(t.x-lock.x, t.y-lock.y) > PORTAL_R*1.5) holder[key] = null;
    else return;
  }
  for(const pr of portals){
    for(const [from, to] of [[pr.a, pr.b], [pr.b, pr.a]]){
      if(Math.hypot(t.x-from.x, t.y-from.y) < PORTAL_R){
        body.setTranslation({x:to.x, y:to.y}, true);
        holder[key] = to;
        for(const p of [from, to]) for(let k=0;k<7;k++){
          const a = Math.random()*Math.PI*2, sp = 1.5+Math.random()*2;
          particles.push({x:p.x, y:p.y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp,
                          life:1, color:'rgba(255,190,120,.9)'});
        }
        sfx.warp();
        return;
      }
    }
  }
}

// breakable dynamic polygons shatter when jolted hard (a per-step velocity
// jump means a big collision impulse — the sling, a fall, a dropped slab)
const BREAK_DV = 3.2;    // m/s of velocity change in one 60 Hz step
function breakPoly(pb){
  const t = pb.body.translation(), rot = pb.body.rotation();
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const M = MATERIALS[pb.def.mat] || MATERIALS.stone;
  for(const p of pb.local){
    const wx = t.x + cr*p.x - sr*p.y, wy = t.y + sr*p.x + cr*p.y;
    for(let k=0;k<2;k++){
      particles.push({x:wx, y:wy,
        vx:(wx-t.x)*2.5 + (Math.random()-0.5)*2,
        vy:(wy-t.y)*2.5 - 1 - Math.random()*2,
        life:1, color: k ? M.stroke : M.fill});
    }
  }
  // tongue stuck to the wreckage? let go cleanly
  if(state.peg && state.peg.follow && state.peg.follow.pb === pb) state.peg.follow = null;
  world.removeRigidBody(pb.body);
  sfx.crack();
}

// coins are picked up just by flying/rolling through them — no aiming, no
// attaching. Red scores like an apple; wind restocks the tap-puff.
function collectCoins(t){
  const CR = P.headRadius + 0.34;          // forgiving "flew through it" reach
  for(const c of coins){
    if(c.dead) continue;
    if(Math.hypot(t.x-c.x, t.y-c.y) < CR){
      c.dead = true; c.vy = -1; c.fade = 1;  // tumble away like a picked apple
      if(c.type === 'wind'){ puffs += P.puffPer; burst(c.x, c.y, '#bfe9ff'); }
      else { apples++; updateHud(); burst(c.x, c.y, '#ffcf6a'); }
      sfx.coin();
    }
  }
}

// -------------------------------------------------------------------
// Main loop — fixed 60 Hz physics, draw once per animation frame
// -------------------------------------------------------------------
function tick(){
  ticks++;
  cooldown = Math.max(0, cooldown-1);
  world.gravity = {x:0, y:P.gravity};   // live gravity tuning

  // auto climb: a beat of rest on each apple, an eased pull-back, then release
  if(auto && gameMode==='endless' && state.mode!=='done'){
    if(state.mode==='resting'){
      if(autoWait < 0) autoWait = 50;
      else if(--autoWait === 0) startAutoShot();
    } else if(autoPlan && state.mode==='aiming'){
      autoPlan.t++;
      const k = Math.min(autoPlan.t/autoPlan.dur, 1);
      const e = 1 - Math.pow(1-k, 3);   // ease-out: fast pull, gentle settle at full draw
      aim = {x: autoPlan.from.x + (autoPlan.a.x - autoPlan.from.x)*e,
             y: autoPlan.from.y + (autoPlan.a.y - autoPlan.from.y)*e};
      if(autoPlan.t >= autoPlan.dur + autoPlan.hold){ autoPlan = null; release(); }
    } else if(state.mode!=='aiming'){
      autoWait = -1;
    }
  }

  // pegs on patrol duty: same path logic as kinematic polygons
  for(const p of pegs){
    if(p.patrol && p.base && !p.dead){
      const off = patrolOffset(p.patrol, ticks*DT);
      if(off){ p.x = p.base.x + off.x; p.y = p.base.y + off.y; }
    }
  }
  // patrolling wood pegs drag their enemy-only collider along
  for(const pb of pegBodies)
    if(pb.peg.patrol) pb.body.setNextKinematicTranslation({x:pb.peg.x, y:pb.peg.y});
  // coins patrol on the same path logic (they carry no physics body)
  for(const c of coins){
    if(c.patrol && c.base && !c.dead){
      const off = patrolOffset(c.patrol, ticks*DT);
      if(off){ c.x = c.base.x + off.x; c.y = c.base.y + off.y; }
    }
  }
  // spikes (fly mode) slide sideways on the same path logic
  for(const s of spikes){
    if(s.patrol && s.base){
      const off = patrolOffset(s.patrol, ticks*DT);
      if(off){ s.x = s.base.x + off.x; s.y = s.base.y + off.y; }
    }
  }
  followAnchor();   // anchors stuck onto moving bodies ride along

  if(state.mode==='aiming'){
    const c = clampAim();
    head.setNextKinematicTranslation(c);
    aimPrev = c;                     // next sweep starts from the resolved spot
  }
  if(state.mode==='resting'){
    // soft tongue: tension only exists once it's stretched past its rest
    // length, so a hard catch stretches it and gets sprung back
    const t = head.translation(), peg = state.peg;
    const dx = t.x-peg.x, dy = t.y-peg.y, d = Math.hypot(dx,dy);
    if(d > P.hang + P.maxStretch){
      // a moving anchor (or body shoving the player) stretched the tongue
      // to its absolute limit — the pad slips off cleanly, no yank
      head.setLinearDamping(P.airDrag);
      state = {mode:'flying', from:null, fromPhase:2, age:60};
      cooldown = 0; stallFrames = 0;
      sfx.slip();
    } else if(d > P.hang){
      const nx = dx/d, ny = dy/d;
      const v = head.linvel();
      const vr = v.x*nx + v.y*ny;   // radial (stretch) speed
      // spring + radial damping so the stretch-bounce dissipates quickly;
      // clamped at zero because a tongue can only pull, never push
      const fd = 0.45 * 2*Math.sqrt(P.ropeK * head.mass()) * vr;
      const f = Math.max(P.ropeK * (d - P.hang) + fd, 0) * DT;
      head.applyImpulse({x:-nx*f, y:-ny*f}, true);
    }
  }
  // kinematic polygons patrol between their waypoints
  for(const pb of polyBodies){
    if(pb.def.body==='kinematic' && pb.def.patrol){
      const off = patrolOffset(pb.def.patrol, ticks*DT);
      if(off) pb.body.setNextKinematicTranslation({x:pb.base.x+off.x, y:pb.base.y+off.y});
    }
  }
  world.step();

  // teleport portals: the player mid-flight/roll, and every enemy ball —
  // send balls through a portal and they just keep coming back
  if(portals.length){
    if(state.mode==='flying' || state.mode==='grounded') portalHop(head, headLock, 'p');
    for(const cb of circleBodies) portalHop(cb.body, cb, 'portLock');
  }

  // breakable bodies: a sudden velocity jump = a hard impact → shatter
  for(let i=polyBodies.length-1;i>=0;i--){
    const pb = polyBodies[i];
    if(pb.def.body!=='dynamic' || !pb.def.breakable) continue;
    const v = pb.body.linvel();
    if(Math.hypot(v.x-pb.prevV.x, v.y-pb.prevV.y) > BREAK_DV){
      breakPoly(pb);
      polyBodies.splice(i,1);
      continue;
    }
    pb.prevV = {x:v.x, y:v.y};
  }

  // enemy balls are deadly on touch, same rule as thorns — they're rolling
  // hazards, not physics toys, so the player never has to wrestle one
  if(state.mode!=='done'){
    const t = head.translation();
    for(const cb of circleBodies){
      const bt = cb.body.translation();
      if(Math.hypot(t.x-bt.x, t.y-bt.y) < P.headRadius + (cb.def.r||0.45) + 0.06){
        gameOver();
        break;
      }
    }
  }

  // fly-mode spikes are deadly on touch (AABB vs the head circle, approximated)
  if(state.mode!=='done' && spikes.length){
    const t = head.translation(), r = P.headRadius;
    for(const s of spikes){
      if(Math.abs(t.x - s.x) < s.hw + r && Math.abs(t.y - s.y) < s.hh + r){ gameOver(); break; }
    }
  }

  // deadly (thorn) polygons kill on touch, in any mode and any state —
  // even while aiming: a kinematic one can chase you, and dragging
  // yourself into thorns is on you.
  if(state.mode!=='done'){
    const t = head.translation();
    outer:
    for(const pb of polyBodies){
      if(!(MATERIALS[pb.def.mat] || {}).deadly) continue;
      const wv = polyWorldVerts(pb);
      for(let i=0;i<wv.length;i++){
        if(distToSeg(t.x, t.y, wv[i], wv[(i+1)%wv.length]) < P.headRadius + 0.12){
          gameOver(); break outer;
        }
      }
    }
  }

  // coin pickups: any time the axolotl is loose in the world (not mid-aim)
  if(coins.length && state.mode!=='done' && state.mode!=='aiming')
    collectCoins(head.translation());

  if(state.mode==='flying'){
    state.age++;
    const t = head.translation();
    trail.push({x:t.x, y:t.y, life:1});
    if(reachedExit(t)){ win(); }
    else {
      const CR = P.headRadius + P.attachPad;
      let landed = false;
      for(const p of pegs){
        if(p.dead) continue;
        const d = Math.hypot(t.x-p.x, t.y-p.y);
        if(p===state.from){
          if(d < CR){ if(state.fromPhase===0) state.fromPhase = 1; }
          else if(state.fromPhase===1) state.fromPhase = 2;
          // eligible again only after passing through and leaving, or after
          // a generous timeout (covers weird trajectories that never enter)
          if(!(state.fromPhase===2 || state.age > 50) || cooldown>0) continue;
        }
        if(d < CR){ attach(p); landed = true; break; }
      }
      // once the axolotl has rolled to a stop it becomes grabbable in place
      if(!landed){
        const v = head.linvel();
        if(Math.hypot(v.x,v.y) < 0.5){
          if(++stallFrames > P.settle*60){
            state = {mode:'grounded'};
            sfx.ground();
          }
        } else stallFrames = 0;
      }
    }
  } else if(state.mode==='grounded' || state.mode==='resting'){
    // still dynamic: it can swing or roll into an apple or the vortex
    const t = head.translation();
    if(reachedExit(t)){ win(); }
    else if(state.mode==='grounded'){
      const CR = P.headRadius + P.attachPad;
      for(const p of pegs){
        if(p.dead) continue;
        if(Math.hypot(t.x-p.x, t.y-p.y) < CR){ attach(p); break; }
      }
    }
  }

  // endless mode: camera ratchets upward, apples spawn ahead and fall away behind
  if(gameMode==='endless'){
    if(state.mode!=='done'){
      const t = head.translation();
      minY = Math.min(minY, t.y);
      // camera always follows upward; downward only during a real fall —
      // the axolotl must be loose AND moving down, so neither pulling down to
      // aim nor the moment just after a launch drags the view down.
      // CAM_LINE keeps the axolotl low in the frame so most of the screen
      // shows the apples above — the ones the next jump is aimed at
      if(camParked && !axolotlAtRest()) camParked = false;   // it moved → resume follow
      const want = Math.min(t.y - my()*CAM_LINE, 0);
      const falling = (state.mode==='flying' || state.mode==='grounded') && head.linvel().y > 1;
      // parked (panned while at rest): hold the view, don't ratchet toward the player
      if(!camParked && (want < camTarget || falling)) camTarget = want;
      // fly mode's wider shaft scrolls horizontally to keep the player in frame,
      // but NOT while aiming — the world must hold still under a pull-back sling
      if(endlessKind==='fly' && !camParked && state.mode!=='aiming')
        camTargetX = Math.min(Math.max(t.x - mx()/2, 0), Math.max(lvlW - mx(), 0));
      // generate up to whichever is higher — the target or a parked scout view —
      // so panning up to plan a shot actually shows what's up there
      const genTo = Math.min(camTarget, camY) - 15;
      if(endlessKind==='fly') genFlyUpTo(genTo); else genPegsUpTo(genTo);
      // only the thorns on the ground kill you
      if(state.mode!=='aiming' && t.y + P.headRadius > my() - SPIKE_H + 0.15){ gameOver(); }
      const h = Math.max(0, Math.round(baseY - minY));
      if(h !== lastShownH){ lastShownH = h; document.getElementById('height').textContent = h; }
    }
    // unused apples stay forever — you might catch one on the way down;
    // only harvested ones get removed once they've faded out
    pegs = pegs.filter(p => !p.dead || p.fade > 0 || p===state.peg || p===state.from);
    // fly mode: drop spikes and uncollected coins once they're well below the
    // view so the arrays don't grow without bound over a long climb
    if(endlessKind==='fly'){
      const cutoff = camY + my() + 8;
      spikes = spikes.filter(s => s.y < cutoff);
      coins  = coins.filter(c => c.y < cutoff || (c.dead && c.fade > 0));
    }
  }
  // harvested apples tumble away in every mode (levels keep the peg object
  // around for the score, it just stops drawing once faded out)
  for(const p of pegs){
    if(p.dead && p.fade > 0){ p.vy += P.gravity*DT; p.y += p.vy*DT; p.fade -= 0.008; }
  }
  // collected coins tumble away the same way, then drop out of the list
  for(const c of coins){
    if(c.dead && c.fade > 0){ c.vy += P.gravity*DT; c.y += c.vy*DT; c.fade -= 0.02; }
  }
  coins = coins.filter(c => !c.dead || c.fade > 0);
  // big levels: the camera follows in both axes, clamped to the level bounds.
  // Frozen while aiming so the world doesn't slide under the player's finger.
  if(gameMode==='levels' && state.mode!=='done' && state.mode!=='aiming'){
    if(camParked && !axolotlAtRest()) camParked = false;   // it moved → resume follow
    if(!camParked){
      const t = head.translation();
      camTargetX = Math.min(Math.max(t.x - mx()/2, 0), Math.max(lvlW - mx(), 0));
      camTarget  = Math.min(Math.max(t.y - my()*0.5, 0), Math.max(lvlH - my(), 0));
    }
  }
  // while peeking, the drag owns the camera; on release this lerp gently carries
  // the view back to the player — unless it's parked (panned while at rest), in
  // which case it holds until the axolotl moves
  if(!peek && !camParked){
    camX += (camTargetX - camX)*0.08;
    camY += (camTarget - camY)*0.08;
  }

  // decay effects
  for(const q of trail) q.life -= 0.045;
  trail = trail.filter(q=>q.life>0);
  for(const p of particles){
    p.x += p.vx*DT; p.y += p.vy*DT; p.vy += 4*DT; p.life -= 0.022;
  }
  particles = particles.filter(p=>p.life>0);
  for(const w of winds){ w.x += w.vx*DT; w.y += w.vy*DT; w.life -= 0.028; }
  winds = winds.filter(w=>w.life>0);
}

let last = performance.now(), acc = 0;
function frame(now){
  if(designing){                             // designer overlay pauses the game
    last = now; acc = 0;
    requestAnimationFrame(frame);
    return;
  }
  acc = Math.min(acc + (now - last), 250);   // cap catch-up after tab switch
  last = now;
  while(acc >= 1000/60){ tick(); acc -= 1000/60; }
  draw(now);
  requestAnimationFrame(frame);
}

function gameOver(){
  trackEvent('death');
  showPublishOnWin(null);         // no publishing from the death screen
  if(gameMode==='endless'){
    const h = Math.max(0, Math.round(baseY - minY));
    bestH = Math.max(bestH, h);
    localStorage.setItem('slingBestH', bestH);
    document.getElementById('msgtext').textContent =
      `💥 Thorned! ${h} m · 🍎 ${apples} · Best: ${bestH} m`;
    document.getElementById('again').textContent = 'Climb again';
  } else {
    pendingAdvance = false;
    document.getElementById('msgtext').textContent = '💥 Thorned!';
    document.getElementById('again').textContent = 'Try again';
  }
  document.getElementById('msg').style.display = 'flex';
  updateHud();
  // stay ragdoll behind the end screen: a little death-hop, then physics
  // keeps it tumbling and flopping until the reset
  head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  head.setLinearDamping(P.airDrag);
  head.applyImpulse({x:(Math.random()-0.5)*3*head.mass(), y:-2.8*head.mass()}, true);
  head.applyTorqueImpulse((Math.random()-0.5)*0.4*head.mass(), true);
  sfx.ground();
  state = {mode:'done', result:'ko'};
}

// -------------------------------------------------------------------
// Rendering
// -------------------------------------------------------------------
// fly-mode spike block: a dark slab fringed with thorns on every side, matching
// the ground-thorn palette so it reads instantly as "deadly, don't touch"
function drawFlySpike(s){
  const x=(s.x-s.hw)*S, y=(s.y-s.hh)*S, w=s.hw*2*S, h=s.hh*2*S;
  const sp = Math.max(0.42*S, 12);                 // spike pitch
  ctx.save();
  ctx.beginPath();
  // slab
  ctx.rect(x, y, w, h);
  // thorn fringe on all four edges, pointing outward
  for(let px=x; px<x+w-1; px+=sp){
    const step = Math.min(sp, x+w-px);
    ctx.moveTo(px, y);      ctx.lineTo(px+step/2, y-step*0.8);      ctx.lineTo(px+step, y);       // top
    ctx.moveTo(px, y+h);    ctx.lineTo(px+step/2, y+h+step*0.8);   ctx.lineTo(px+step, y+h);     // bottom
  }
  for(let py=y; py<y+h-1; py+=sp){
    const step = Math.min(sp, y+h-py);
    ctx.moveTo(x, py);      ctx.lineTo(x-step*0.8, py+step/2);      ctx.lineTo(x, py+step);       // left
    ctx.moveTo(x+w, py);    ctx.lineTo(x+w+step*0.8, py+step/2);    ctx.lineTo(x+w, py+step);     // right
  }
  ctx.fillStyle = '#7a3448'; ctx.fill();
  ctx.fillStyle = '#5a2436'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(255,140,160,.4)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
  ctx.restore();
}
function drawBlock(b){
  const M = MATERIALS[b.mat] || MATERIALS.stone;
  const x=(b.x-b.hw)*S, y=(b.y-b.hh)*S, w=b.hw*2*S, h=b.hh*2*S;
  ctx.beginPath();
  if(ctx.roundRect) ctx.roundRect(x, y, w, h, 5); else ctx.rect(x, y, w, h);
  ctx.fillStyle = M.fill; ctx.fill();
  ctx.strokeStyle = M.stroke; ctx.lineWidth = 1.5; ctx.stroke();
  if(b.mat === 'ice'){                     // glassy streaks
    ctx.save(); ctx.clip();
    ctx.strokeStyle='rgba(200,240,255,.25)'; ctx.lineWidth=2;
    ctx.beginPath();
    ctx.moveTo(x+w*0.2, y+h); ctx.lineTo(x+w*0.2+h*0.6, y);
    ctx.moveTo(x+w*0.5, y+h); ctx.lineTo(x+w*0.5+h*0.6, y);
    ctx.stroke(); ctx.restore();
  } else if(b.mat === 'bouncy'){           // springy top edge
    ctx.strokeStyle='rgba(255,127,168,.8)'; ctx.lineWidth=3; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(x+4, y+2.5); ctx.lineTo(x+w-4, y+2.5); ctx.stroke();
  } else if(b.mat === 'wood'){             // plank lines
    ctx.strokeStyle='rgba(20,12,8,.3)'; ctx.lineWidth=1;
    ctx.save(); ctx.clip();
    ctx.beginPath();
    if(w >= h) for(let gx=x+w/4; gx<x+w; gx+=w/4){ ctx.moveTo(gx,y); ctx.lineTo(gx,y+h); }
    else       for(let gy=y+h/4; gy<y+h; gy+=h/4){ ctx.moveTo(x,gy); ctx.lineTo(x+w,gy); }
    ctx.stroke(); ctx.restore();
  }
}
function drawPolyBody(pb){
  const M = MATERIALS[pb.def.mat] || MATERIALS.stone;
  const t = pb.body.translation(), rot = pb.body.rotation();
  ctx.save();
  ctx.translate(t.x*S, t.y*S);
  ctx.rotate(rot);
  ctx.beginPath();
  pb.local.forEach((p,i)=> ctx[i?'lineTo':'moveTo'](p.x*S, p.y*S));
  ctx.closePath();
  ctx.fillStyle = M.fill; ctx.fill();
  ctx.strokeStyle = M.stroke; ctx.lineWidth = 1.5; ctx.stroke();
  if(pb.def.mat === 'ice' || pb.def.mat === 'wood'){
    // texture streaks clipped to the shape
    let x0=1e9, y0=1e9, x1=-1e9, y1=-1e9;
    for(const p of pb.local){
      x0=Math.min(x0,p.x); y0=Math.min(y0,p.y);
      x1=Math.max(x1,p.x); y1=Math.max(y1,p.y);
    }
    ctx.save(); ctx.clip();
    ctx.strokeStyle = pb.def.mat==='ice' ? 'rgba(200,240,255,.25)' : 'rgba(20,12,8,.3)';
    ctx.lineWidth = pb.def.mat==='ice' ? 2 : 1;
    ctx.beginPath();
    const span = (x1-x0) + (y1-y0);
    for(let o = x0 - (y1-y0); o < x1; o += Math.max(span/5, 0.4)){
      ctx.moveTo(o*S, y1*S); ctx.lineTo((o + (y1-y0))*S, y0*S);
    }
    ctx.stroke(); ctx.restore();
  } else if(pb.def.mat === 'bouncy'){
    ctx.strokeStyle = 'rgba(255,127,168,.5)'; ctx.lineWidth = 3.5;
    ctx.stroke();                              // thick inner glow on the outline
  } else if(pb.def.mat === 'thorns'){
    // local verts are centroid-centred, so spikes point away from (0,0)
    drawSpikeFringe(ctx, pb.local.map(p=>({x:p.x*S, y:p.y*S})), 0, 0, S);
  }
  ctx.restore();
}
function drawVortex(wx, wy, spin){
  const ex=wx*S, ey=wy*S;
  for(let i=3;i>=0;i--){
    ctx.beginPath();
    ctx.arc(ex,ey,10+i*7,spin*(i+1)*0.4, spin*(i+1)*0.4 + Math.PI*1.6);
    ctx.strokeStyle=`rgba(120,180,255,${0.15+i*0.12})`; ctx.lineWidth=3; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(ex,ey,P.exitRadius*S,0,7);
  ctx.strokeStyle='rgba(120,180,255,.12)'; ctx.lineWidth=1; ctx.stroke();
}

function draw(now){
  ctx.clearRect(0,0,W,H);
  // biome sky: gradient + far parallax (clouds, ridges, auroras, rays…)
  Tree.drawSky(ctx, {w:W, h:H, camX, camY, S, groundY:lvlH, biome, t:now});
  ctx.save();
  ctx.translate(-camX*S, -camY*S);    // camera (x scrolls only in big levels)

  // the support structures — trunks/spires/kelp climb the world, one branch per peg
  Tree.draw(ctx, {camX, camY, viewW:mx(), viewH:my(), groundY:lvlH,
                  trunks:TRUNKS, S, branches, biome, t:now});

  if(gameMode==='endless'){
    // altitude markers
    ctx.font='11px system-ui,sans-serif'; ctx.textAlign='left';
    for(let h=10; h<100000; h+=10){
      const yw = baseY - h;
      if(yw > camY + my()) continue;
      if(yw < camY) break;
      ctx.setLineDash([6,8]);
      ctx.strokeStyle='rgba(255,255,255,.07)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(0,yw*S); ctx.lineTo(lvlW*S,yw*S); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle='rgba(255,255,255,.25)';
      ctx.fillText(`${h} m`, camX*S + 8, yw*S - 4);
    }
    // thorns along the ground — span the whole floor (0..lvlW) so they stay put
    // when fly mode scrolls horizontally; off-screen spikes are just clipped
    const tip = (my()-SPIKE_H)*S, base = my()*S, w = 0.6*S, end = lvlW*S;
    ctx.beginPath();
    ctx.moveTo(0, base);
    for(let x=0; x<end; x+=w){ ctx.lineTo(x+w/2, tip); ctx.lineTo(x+w, base); }
    ctx.closePath();
    ctx.fillStyle='#7a3448'; ctx.fill();
    ctx.strokeStyle='rgba(255,140,160,.35)'; ctx.lineWidth=1; ctx.stroke();
  }

  // obstacle blocks (levels)
  for(const b of blocks) drawBlock(b);

  // fly-mode spike blocks (drawn before coins so a coin in the gap reads clearly)
  for(const s of spikes) drawFlySpike(s);

  // designer polygons — drawn at their live physics pose
  for(const pb of polyBodies) drawPolyBody(pb);

  // enemy balls, tumbling at their live physics pose
  for(const cb of circleBodies){
    const bt = cb.body.translation();
    drawEnemyBall(ctx, bt.x*S, bt.y*S, (cb.def.r||0.45)*S, {angle: cb.body.rotation()});
  }

  // teleport portals — warm rings, one colour per pair
  for(let i=0;i<portals.length;i++){
    const col = PORTAL_COLS[i%PORTAL_COLS.length];
    for(const end of [portals[i].a, portals[i].b])
      drawPortalRing(ctx, end.x*S, end.y*S, PORTAL_R*S, col, ticks*0.04);
  }

  // exit vortex (levels)
  if(exit) drawVortex(exit.x, exit.y, ticks*0.03);

  // trail behind the flying axolotl
  for(const q of trail){
    ctx.beginPath(); ctx.arc(q.x*S, q.y*S, P.headRadius*S*q.life*0.55, 0, 7);
    ctx.fillStyle = `rgba(255,159,196,${q.life*0.22})`; ctx.fill();
  }

  // apples (the pegs)
  for(const p of pegs){
    const sprite = p.type==='wind' ? drawWindApple : drawAppleSprite;
    if(p.dead){
      if(p.fade > 0) sprite(ctx, p.x*S, p.y*S, 10, {fade:p.fade, angle:(1-p.fade)*3});
      continue;
    }
    if(p.type === 'wood') drawWoodPeg(ctx, p.x*S, p.y*S, 9);
    else sprite(ctx, p.x*S, p.y*S, 10);
    if(p===state.peg && (state.mode==='resting' || state.mode==='aiming')){
      const pulse = 15 + Math.sin(ticks*0.06)*1.5;
      ctx.beginPath(); ctx.arc(p.x*S, p.y*S, pulse, 0, 7);
      ctx.strokeStyle='rgba(255,220,160,.3)'; ctx.lineWidth=1.5; ctx.stroke();
    }
  }

  // coins — grabbed by flying through, so they spin to read as "pick me up"
  for(const c of coins){
    const sprite = c.type==='wind' ? drawWindCoin : drawCoin;
    if(c.dead){
      if(c.fade > 0) sprite(ctx, c.x*S, c.y*S, 10, {fade:c.fade, angle:(1-c.fade)*4});
    } else {
      sprite(ctx, c.x*S, c.y*S, 10, {spin: ticks*0.05 + c.x});
    }
  }

  // wind streaks — short trailing lines along the gust direction
  ctx.lineCap = 'round';
  for(const w of winds){
    ctx.beginPath();
    ctx.moveTo((w.x - w.vx*0.14)*S, (w.y - w.vy*0.14)*S);
    ctx.lineTo(w.x*S, w.y*S);
    ctx.strokeStyle = `rgba(220,240,255,${Math.min(w.life,1)*0.5})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // particles
  for(const p of particles){
    ctx.globalAlpha = p.life;
    ctx.beginPath(); ctx.arc(p.x*S, p.y*S, 2.5+p.life*2, 0, 7);
    ctx.fillStyle = p.color; ctx.fill();
  }
  ctx.globalAlpha = 1;

  const t = head.translation();
  const hx=t.x*S, hy=t.y*S;

  // AI's chosen apple gets a pulsing marker while it lines up the shot
  if(autoPlan){
    const p = autoPlan.target;
    ctx.beginPath(); ctx.setLineDash([4,4]);
    ctx.arc(p.x*S, p.y*S, 16 + Math.sin(ticks*0.15)*2, 0, 7);
    ctx.strokeStyle='rgba(255,215,120,.8)'; ctx.lineWidth=2; ctx.stroke();
    ctx.setLineDash([]);
  }

  // aim trajectory preview (mirrors real launch + gravity + air drag);
  // no guide in endless mode — you climb on skill alone (the AI shows its work)
  if(state.mode==='aiming' && (gameMode!=='endless' || autoPlan)){
    const peg=state.peg, a=clampAim();
    let dx=peg.x-a.x, dy=peg.y-a.y, d=Math.hypot(dx,dy)||1e-3;
    const tension=Math.min(Math.max(d-state.restLen,0),P.maxStretch);
    if(tension>=0.05){
      let vx=(dx/d)*tension*P.launch, vy=(dy/d)*tension*P.launch;
      let px=a.x, py=a.y;
      const damp = 1/(1+P.airDrag*DT);
      ctx.beginPath(); ctx.moveTo(px*S,py*S);
      for(let i=0;i<80;i++){
        vy += P.gravity*DT; vx*=damp; vy*=damp;
        px += vx*DT; py += vy*DT;
        ctx.lineTo(px*S,py*S);
        if(px<0||px>lvlW||py>lvlH) break;
        if(gameMode!=='endless' && py<0) break;
      }
      ctx.setLineDash([4,6]); ctx.strokeStyle='rgba(255,255,255,.35)'; ctx.lineWidth=2; ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // grounded: pulsing ring shows it's grabbable in place
  if(state.mode==='grounded'){
    ctx.beginPath(); ctx.setLineDash([5,5]);
    ctx.arc(hx, hy, P.headRadius*S + 7 + Math.sin(ticks*0.1)*2, 0, 7);
    ctx.strokeStyle='rgba(142,240,160,.5)'; ctx.lineWidth=2; ctx.stroke();
    ctx.setLineDash([]);
  }

  // the axolotl — its tongue replaces the rope
  {
    let axState = 'grounded', tongue = null, tension = 0;
    if(state.mode==='resting' || state.mode==='aiming'){
      axState = state.mode;
      tongue = {x: state.peg.x*S, y: state.peg.y*S};
      const d = Math.hypot(t.x-state.peg.x, t.y-state.peg.y);
      tension = state.mode==='aiming'
        ? Math.min(Math.max((d - state.restLen)/P.maxStretch, 0), 1)
        : Math.min(Math.max((d - P.hang)/1.2, 0), 1);   // hard-catch stretch
    } else if(state.mode==='flying'){
      axState = 'flying';
    } else if(state.mode==='done'){
      axState = state.result==='win' ? 'win' : 'ko';
    }
    const v = head.linvel();
    drawAxolotl(ctx, {
      x: hx, y: hy, r: P.headRadius*S, t: now,
      state: axState, tongue, tension,
      vx: v.x*S, vy: v.y*S, seed: 0
    });
  }

  ctx.restore();   // camera

  // biome weather in front of the world (snow / spores / bubbles)
  Tree.drawFront(ctx, {w:W, h:H, camX, camY, S, biome, t:now});

  // wind-puff charges — one pip per remaining tap (screen space, top-left)
  {
    ctx.font = '15px system-ui,sans-serif'; ctx.textAlign = 'left';
    ctx.globalAlpha = puffs > 0 ? 1 : 0.35;
    ctx.fillText('💨', 10, 26);
    const shown = Math.min(puffs, 20);
    for(let i=0;i<shown;i++){
      ctx.fillStyle = 'rgba(160,215,255,.9)';
      ctx.fillRect(34 + i*9, 14, 6, 12);
    }
    if(puffs > 20){
      ctx.fillStyle = 'rgba(160,215,255,.9)';
      ctx.font = '12px system-ui,sans-serif';
      ctx.fillText(`+${puffs-20}`, 34 + 20*9 + 4, 25);
    }
    ctx.globalAlpha = 1;
  }

  // big levels: when the vortex is off-screen, point the way (screen space)
  if(exit && state.mode!=='done'){
    const ex=(exit.x-camX)*S, ey=(exit.y-camY)*S;
    if(ex<-10 || ex>W+10 || ey<-10 || ey>H+10){
      const px = Math.min(Math.max(ex, 26), W-26);
      const py = Math.min(Math.max(ey, 26), H-26);
      const a = Math.atan2(ey-py, ex-px);
      ctx.save();
      ctx.translate(px, py); ctx.rotate(a);
      ctx.fillStyle='rgba(120,180,255,.85)';
      ctx.beginPath(); ctx.moveTo(13,0); ctx.lineTo(-3,-8); ctx.lineTo(-3,8); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(-9,0,4.5,0,7); ctx.fill();
      ctx.restore();
    }
  }
}

// -------------------------------------------------------------------
// Tuning panel wiring
// -------------------------------------------------------------------
function applyLive(k){
  // apply parameters that can change without rebuilding the world
  if(!world) return;
  if(k.startsWith('mat_')){
    // write back into MATERIALS, then retouch every live collider of that
    // material (walls with a mat, and all designer polygons)
    const [, mk, prop] = k.split('_');
    MATERIALS[mk][prop] = P[k];
    const M = MATERIALS[mk];
    for(const w of wallColliders){
      if(w.mat !== mk) continue;
      w.col.setFriction(M.friction);
      w.col.setRestitution(M.restitution);
    }
    for(const pb of polyBodies){
      if((pb.def.mat || 'stone') !== mk) continue;
      for(let i=0;i<pb.body.numColliders();i++){
        const c = pb.body.collider(i);
        c.setFriction(M.friction);
        c.setRestitution(M.restitution);
        c.setDensity(M.density);   // recomputes mass on dynamic bodies
      }
    }
    return;
  }
  switch(k){
    case 'restitution':
      headCollider.setRestitution(P.restitution);
      wallColliders.forEach(w=>{ if(!w.mat) w.col.setRestitution(P.restitution); }); break;
    case 'friction':
      headCollider.setFriction(P.friction); break;
    case 'floorFriction':
      wallColliders.forEach(w=>{ if(!w.mat) w.col.setFriction(P.floorFriction); }); break;
    case 'rollResist':
      head.setAngularDamping(P.rollResist); break;
    case 'airDrag':
      if(state.mode==='flying' || state.mode==='grounded') head.setLinearDamping(P.airDrag); break;
    case 'ropeDamp':
      if(state.mode==='resting') head.setLinearDamping(P.ropeDamp); break;
    case 'headRadius':
      world.removeCollider(headCollider, true);
      headCollider = world.createCollider(
        RAPIER.ColliderDesc.ball(P.headRadius).setRestitution(P.restitution).setFriction(P.friction), head);
      break;
    // gravity handled per-frame; launch/stretch/hang/grab/etc read live at use-site
  }
}

function buildSliders(){
  for(const [grp, list] of Object.entries(PARAMS)){
    const host = document.getElementById('grp-'+grp);
    for(const p of list){
      const row = document.createElement('div'); row.className='row';
      const lab = document.createElement('label'); lab.textContent = p.label;
      const val = document.createElement('span'); val.className='val';
      const inp = document.createElement('input');
      inp.type='range'; inp.min=p.min; inp.max=p.max; inp.step=p.step; inp.value=P[p.k];
      const fmt = x => (p.step<1 ? Number(x).toFixed(2) : String(x));
      val.textContent = fmt(P[p.k]);
      inp.addEventListener('input', ()=>{
        P[p.k] = parseFloat(inp.value);
        val.textContent = fmt(P[p.k]);
        applyLive(p.k);
      });
      p._inp = inp; p._val = val; p._fmt = fmt;
      row.append(lab, val, inp);
      host.appendChild(row);
    }
  }
  document.getElementById('defBtn').onclick = ()=>{
    for(const g of Object.values(PARAMS)) for(const p of g){
      P[p.k] = DEFAULTS[p.k]; p._inp.value = DEFAULTS[p.k]; p._val.textContent = p._fmt(DEFAULTS[p.k]);
      // sync MATERIALS before the world rebuild bakes them into colliders
      if(p.k.startsWith('mat_')){
        const [, mk, prop] = p.k.split('_');
        MATERIALS[mk][prop] = P[p.k];
      }
    }
    reset();
  };
  document.getElementById('copyBtn').onclick = ()=>{
    const lines = Object.entries(P).map(([k,v])=>`  ${k}: ${v},`).join('\n');
    navigator.clipboard?.writeText(`const P = {\n${lines}\n};`);
    const b = document.getElementById('copyBtn'); const o=b.textContent;
    b.textContent='Copied!'; setTimeout(()=>b.textContent=o, 900);
  };
}

// Levels are now browsed through the "☰ Levels" modal (Campaign / Community /
// Yours) rather than a dropdown. buildLevelSelect() just refreshes that browser
// if it happens to be open (e.g. after saving/removing a custom level).
function buildLevelSelect(){
  const modal = document.getElementById('communityModal');
  if(modal && modal.style.display === 'flex') cmRenderSource();
}

// Pull the shipped campaign from the API (one JSON file per level, server-side).
// Best-effort: if the server is unreachable the campaign is just empty and the
// game still plays endless + local custom levels.
async function loadGameLevels(){
  if(!SlangAPI) return;
  try{
    const r = await SlangAPI.getGameLevels();
    LEVELS = (r.levels || []).map(l => ({...(l.level_data || {}),
      name: (l.level_data && l.level_data.name) || l.title || l.slug,
      slug: l.slug}));
    buildLevelSelect();
    if(gameMode==='levels' && !testing) reset();   // refresh if already in levels mode
  }catch(e){ /* offline — no campaign, game still fully playable */ }
}
loadGameLevels();

// ===================================================================
// Level browser — one modal, three sources of levels:
//   Campaign  — the shipped LEVELS (played by index into ALL())
//   Community — other players' published levels (SlangAPI.getLevels + getLevel,
//               played via communityLevel so stats land on the server level_id)
//   Yours     — your own local custom levels (also indices into ALL())
// ===================================================================
function playCommunityLevel(rec){        // rec: {apiId, data, title, creator}
  if(designing){ Designer.close(); designing = false; }
  communityLevel = rec;
  testing = false;
  gameMode = 'levels';
  setAuto(false);
  syncModeUI();
  reset();
}
// play a level that lives in ALL() (a campaign level or one of your customs)
function playIndex(idx){
  communityLevel = null;
  testing = false;
  if(designing){ Designer.close(); designing = false; }
  gameMode = 'levels';
  setAuto(false);
  level = Math.max(0, Math.min(idx, ALL().length - 1));
  syncModeUI();
  reset();
}

const communityModal = document.getElementById('communityModal');
const cmList  = document.getElementById('cmList');
const cmMsg   = document.getElementById('cmMsg');
const cmSorts = document.getElementById('cmSorts');
let cmSource = 'campaign';               // 'campaign' | 'community' | 'mine'
let cmSort = 'new', cmReqToken = 0, cmLastFocus = null;

function escapeHtml(s){
  return String(s==null ? '' : s).replace(/[&<>"']/g,
    c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function cmPct(rate){ return rate==null ? '—' : Math.round(rate*100)+'%'; }
function cmShowMsg(text){
  cmMsg.textContent = text;
  cmMsg.style.display = text ? '' : 'none';
  if(text) cmList.innerHTML = '';
}
// is ALL()[idx] the level currently loaded? (used to mark the active card)
function cmIsCurrent(idx){
  return gameMode==='levels' && !testing && !communityLevel && level===idx;
}
// a lightweight card for campaign / your levels: title + optional badge + play
function cmSimpleCard({title, badge, current, onPlay, ariaLabel}){
  const card = document.createElement('button');
  card.className = 'cmCard' + (current ? ' current' : '');
  card.setAttribute('aria-label', ariaLabel || ('Play ' + title));
  const badgeHtml = badge ? ` <span class="cmBadge ${badge.cls}">${escapeHtml(badge.text)}</span>` : '';
  card.innerHTML =
    `<div class="meta"><div class="title">${escapeHtml(title)}${badgeHtml}</div></div>` +
    `<div class="cmGo" aria-hidden="true">▶</div>`;
  card.onclick = ()=> { cmClose(); onPlay(); };
  return card;
}

// --- source: Campaign ---
function cmRenderCampaign(){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  if(!LEVELS.length){
    cmShowMsg(SlangAPI ? 'Loading campaign…' : 'Campaign is unavailable offline.');
    return;
  }
  LEVELS.forEach((L,i)=>{
    const current = cmIsCurrent(i);
    cmList.appendChild(cmSimpleCard({
      title: `${i+1}. ${L.name || 'Level'}`,
      badge: current ? {cls:'now', text:'Now'} : null,
      current, onPlay: ()=> playIndex(i),
    }));
  });
}

// --- source: Yours (local custom levels) ---
function cmRenderMine(){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  if(!customLevels.length){
    cmShowMsg('You haven’t made any levels yet — tap ✏️ Editor to build one.');
    return;
  }
  customLevels.forEach((L,i)=>{
    const idx = LEVELS.length + i;
    const current = cmIsCurrent(idx);
    cmList.appendChild(cmSimpleCard({
      title: L.name || 'Untitled',
      badge: L.published ? {cls:'pub', text:'Published'} : {cls:'draft', text:'Draft'},
      current, onPlay: ()=> playIndex(idx),
      ariaLabel: `Play your level ${L.name || 'Untitled'} (${L.published ? 'published' : 'draft'})`,
    }));
  });
}

// --- source: Community (published by other players, with stats) ---
function cmRenderCommunity(levels){
  cmMsg.style.display = 'none';
  cmList.innerHTML = '';
  if(!levels.length){ cmShowMsg('No published levels yet — be the first to publish one!'); return; }
  for(const lv of levels){
    const card = document.createElement('button');
    card.className = 'cmCard';
    card.setAttribute('aria-label',
      `Play ${lv.title || 'Untitled'} by ${lv.creator_name || 'Unknown'} — `
      + `${lv.plays||0} plays, ${cmPct(lv.win_rate)} win rate`);
    card.innerHTML = `
      <div class="meta">
        <div class="title">${escapeHtml(lv.title || 'Untitled')}</div>
        <div class="by">by ${escapeHtml(lv.creator_name || 'Unknown')}</div>
      </div>
      <div class="stats">
        <div><span class="n">${lv.plays||0}</span><span class="lbl">plays</span></div>
        <div><span class="n">${cmPct(lv.win_rate)}</span><span class="lbl">win rate</span></div>
        <div><span class="n">${lv.failures||0}</span><span class="lbl">failures</span></div>
      </div>`;
    card.onclick = ()=> cmPlayCommunity(lv.level_id, lv.title);
    cmList.appendChild(card);
  }
}
async function cmLoadCommunity(sort){
  cmSort = sort;
  for(const b of cmSorts.querySelectorAll('button')){
    const on = b.dataset.sort===sort;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  if(!SlangAPI){ cmShowMsg('Community levels need a connection.'); return; }
  cmShowMsg('Loading…');
  const token = ++cmReqToken;
  try{
    const r = await SlangAPI.getLevels({sort, limit:50});
    if(token!==cmReqToken) return;             // superseded by a newer request/tab switch
    cmRenderCommunity(r.levels || []);
  }catch(e){
    if(token!==cmReqToken) return;
    cmShowMsg('Could not reach the server — try again later.');
  }
}
async function cmPlayCommunity(levelId, title){
  cmShowMsg('Loading level…');
  const token = ++cmReqToken;
  try{
    const full = await SlangAPI.getLevel(levelId);
    if(token!==cmReqToken) return;
    cmClose();
    playCommunityLevel({ apiId: full.level_id, data: full.level_data,
      title: full.title || title, creator: full.creator_name });
  }catch(e){
    if(token!==cmReqToken) return;
    cmShowMsg('Could not load that level — try again.');
  }
}

// render whichever source is active; only Community shows the sort tabs
function cmRenderSource(){
  cmSorts.style.display = cmSource==='community' ? 'flex' : 'none';
  if(cmSource==='campaign') cmRenderCampaign();
  else if(cmSource==='mine') cmRenderMine();
  else cmLoadCommunity(cmSort);
}
function cmSelectSource(src){
  cmSource = src;
  for(const b of document.querySelectorAll('#cmTabs button')){
    const on = b.dataset.src===src;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  cmReqToken++;                                  // cancel any in-flight community fetch
  cmRenderSource();
}
function cmOpen(){
  cmLastFocus = document.activeElement;
  communityModal.style.display = 'flex';
  cmSelectSource(cmSource);                       // re-render the last-used source
  document.getElementById('cmClose').focus();     // land focus inside the dialog
}
function cmClose(){
  communityModal.style.display = 'none';
  cmReqToken++;                                   // drop any in-flight request
  if(cmLastFocus && cmLastFocus.focus) cmLastFocus.focus();  // restore focus
}
document.getElementById('browseBtn').onclick = cmOpen;
for(const b of document.querySelectorAll('#cmTabs button'))
  b.onclick = ()=> cmSelectSource(b.dataset.src);
for(const b of cmSorts.querySelectorAll('button')){
  b.setAttribute('role', 'tab');
  b.onclick = ()=> cmLoadCommunity(b.dataset.sort);
}
document.getElementById('cmClose').onclick = cmClose;
communityModal.addEventListener('click', e=>{ if(e.target===communityModal) cmClose(); });
document.addEventListener('keydown', e=>{
  if(e.key==='Escape' && communityModal.style.display==='flex') cmClose();
});

// ===================================================================
// Designer wiring — the rich editor itself lives in designer.js
// ===================================================================
let designing = false;
function finalizeLevel(lvl){
  return {
    name: (lvl.name||'').trim() || 'Untitled',
    w: lvl.w, h: lvl.h,
    biome: lvl.biome || 'orchard',
    trunks: trunksFor(lvl.w),
    custom: true,
    pegs: lvl.pegs.map(p=>({
      x:p.x, y:p.y,
      type: (p.type==='wood' || p.type==='wind') ? p.type : undefined,
      patrol: keepPatrol(p.patrol),
    })),
    exit: {...lvl.exit},
    polys: (lvl.polys||[]).map(pl=>({
      verts: pl.verts.map(v=>({x:v.x, y:v.y})),
      mat: pl.mat, body: pl.body||'static',
      breakable: pl.breakable ? true : undefined,
      patrol: keepPatrol(pl.patrol),
    })),
    circles: (lvl.circles||[]).map(c=>({x:c.x, y:c.y, r:c.r||0.45})),
    portals: (lvl.portals||[]).map(q=>({a:{x:q.a.x, y:q.a.y}, b:{x:q.b.x, y:q.b.y}})),
    coins: (lvl.coins||[]).map(c=>({
      x:c.x, y:c.y,
      type: c.type==='wind' ? 'wind' : undefined,   // red is the default
      patrol: keepPatrol(c.patrol),
    })),
  };
}
// push a saved level up to the API — create a draft the first time (recording
// the returned apiId), update it in place thereafter. Best-effort: if offline,
// the level stays local and the next save retries.
async function syncLevelToApi(rec, clean){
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
// keep a patrol if it actually goes anywhere (waypoint list or legacy dx/dy)
function keepPatrol(p){
  if(!p) return undefined;
  if(p.pts && p.pts.length) return {pts:p.pts.map(q=>({...q})), speed:p.speed, loop:!!p.loop};
  return (p.dx || p.dy) ? {...p} : undefined;
}
const editBtn = document.getElementById('editBtn');
// the level currently on screen, ready to load into the editor. A community
// level opens as a local remix; endless mode has nothing to edit (null).
function currentEditableLevel(){
  if(gameMode!=='levels') return null;
  if(testing) return testLevel;
  if(communityLevel) return communityLevel.data;
  return ALL()[level] || null;
}
editBtn.onclick = ()=>{
  if(designing){ Designer.close(); designing = false; syncModeUI(); return; }
  const current = currentEditableLevel();   // capture before clearing community-play
  designing = true;
  communityLevel = null;   // leave community-play when opening the editor
  Designer.open({
    level: current || undefined,   // load the selected level straight into the editor
    getCurrent: ()=> current,
    store: {
      list: ()=> customLevels,
      save(lvl){
        const clean = finalizeLevel(lvl);          // pure level_data, no bookkeeping
        const i = customLevels.findIndex(c=>c.name===clean.name);
        const prev = i>=0 ? customLevels[i] : null;
        // a fresh save means the level may have changed → must be re-won before
        // it can be (re)published; keep the apiId/published from the prior save
        const rec = {...clean, apiId: prev && prev.apiId,
                     published: prev ? !!prev.published : false, beaten:false};
        if(i>=0) customLevels[i] = rec; else customLevels.push(rec);
        persistCustom();
        buildLevelSelect();
        syncLevelToApi(rec, clean);                // every save goes to the API
        return rec.name;
      },
      // flip a saved+beaten draft to published; returns a promise
      publish(name){
        return apiPublishRecord(customLevels.find(c=>c.name===name));
      },
      // publish status for the designer's button (by level name)
      status(name){
        const rec = customLevels.find(c=>c.name===name);
        if(!rec) return {saved:false, beaten:false, published:false};
        return {saved:!!rec.apiId, beaten:!!rec.beaten, published:!!rec.published};
      },
      remove(name){
        const i = customLevels.findIndex(c=>c.name===name);
        if(i>=0){
          customLevels.splice(i,1);
          persistCustom();
          level = Math.min(level, ALL().length-1);
          buildLevelSelect();
        }
      },
    },
    onTest(lvl){
      designing = false;
      testLevel = finalizeLevel(lvl);
      testing = true;
      communityLevel = null;
      gameMode = 'levels';
      setAuto(false);
      syncModeUI();
      reset();
    },
    onExit(){ designing = false; },
  });
};

buildLevelSelect();
buildSliders();
syncModeUI();          // reflect the starting mode on the segmented toggle
reset();
requestAnimationFrame(frame);
