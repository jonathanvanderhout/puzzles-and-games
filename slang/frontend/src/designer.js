// designer.js — rich desktop level designer (marble-run style).
// Fullscreen overlay with its own canvas, side menu, and context menu.
// Polygons carry a MATERIAL (physics + look, from art.js) and a BODY type:
// static, dynamic (falls, pushable), or kinematic (patrols between two points).
//
// window.Designer.open(opts) with:
//   store.list()         → saved custom levels
//   store.save(lvl)      → persist, returns saved name
//   store.remove(name)   → delete a saved level
//   browse               → `sources` + hasApi() for the shared LevelBrowser (see
//                          ui/levelBrowser.js): campaign(), mine(),
//                          communityList(sort), communityLevel(id), hasApi()
//   onTest(lvl)          → play this (unsaved) level now
//   onExit()             → user closed the designer
//
// open() takes no `level`: it always resumes the in-memory draft (or the
// localStorage draft on a cold start). Loading a different level is explicit —
// the user picks one from the level importer (openImport) or hits "New level".
import {
  MATERIALS, PORTAL_COLS, paintMaterial,
  drawSpikeFringe, drawEnemyBall, drawPortalRing,
  drawAppleSprite, drawCoin, drawWindApple, drawWindCoin, drawWoodPeg,
  drawMaterialBall, drawPinJoint, drawDoor, drawGateBadge,
} from './render/art.js';
import { Tree, BIOMES } from './render/tree.js';
import { ENEMY, ENEMY_KINDS } from './game/enemies.js';
import { icon } from './ui/icons.js';
import { spriteImg } from './ui/sprites.js';
import { createLevelBrowser } from './ui/levelBrowser.js';
import { openNameBuilder, isBankName, randomName, hasWordBank } from './ui/nameBuilder.js';
import { SlangAPI } from './net/api.js';

export const Designer = (function(){
'use strict';
const TAU = Math.PI*2;

// ---------------- tiny helpers ----------------
const deep = o => JSON.parse(JSON.stringify(o));
const clampf = (v,lo,hi) => Math.min(Math.max(v,lo),hi);
function trunksFor(w){
  const n = Math.max(1, Math.round(w/9.6)), sp = w/n;
  return Array.from({length:n}, (_,i)=>sp*(i+0.5));
}
function centroidOf(verts){
  let x=0, y=0;
  for(const p of verts){ x+=p.x; y+=p.y; }
  return {x:x/verts.length, y:y/verts.length};
}
function inPoly(p, verts){
  let inside = false;
  for(let i=0, j=verts.length-1; i<verts.length; j=i++){
    if((verts[i].y>p.y) !== (verts[j].y>p.y) &&
       p.x < (verts[j].x-verts[i].x)*(p.y-verts[i].y)/(verts[j].y-verts[i].y)+verts[i].x)
      inside = !inside;
  }
  return inside;
}
function segDist(p, a, b){
  const dx=b.x-a.x, dy=b.y-a.y, l2=dx*dx+dy*dy;
  const t = l2 ? clampf(((p.x-a.x)*dx+(p.y-a.y)*dy)/l2, 0, 1) : 0;
  return Math.hypot(p.x-(a.x+t*dx), p.y-(a.y+t*dy));
}
// polys and material balls share most behaviour (material, body, patrol, pin)
function shapeOf(s){
  return s.type==='poly' ? st.lvl.polys[s.i]
       : s.type==='ball' ? st.lvl.balls[s.i] : null;
}
function shapeCentre(o){ return o.verts ? centroidOf(o.verts) : {x:o.x, y:o.y}; }
// give a pinned shape an attachment arm: the ◎ lands on the shape, and if the
// pin sits there too, lift it away so the new arm is visible and grabbable
function addAtt(o){
  if(o.att) return;
  o.att = {...shapeCentre(o)};
  if(Math.hypot(o.pin.x-o.att.x, o.pin.y-o.att.y) < 0.01) o.pin.y -= 2;
}
// every selected dynamic poly/ball — the only things that can carry a pin
function selDynamics(){
  return st.sel.filter(s=>s.type==='poly' || s.type==='ball')
    .map(shapeOf).filter(o=> o && o.body==='dynamic');
}

// ---------------- undo/redo (from marble-run, trimmed) ----------------
class History{
  constructor(o){
    this.past=[]; this.future=[]; this.max=o.maxSize||60;
    this.debounceMs=o.debounceMs||500; this.timer=null;
    this.serialize=o.serialize; this.restore=o.restore;
  }
  beginChange(){
    if(!this.timer){
      const snap = this.serialize();
      if(!this.past.length || this.past[this.past.length-1]!==snap){
        this.past.push(snap); this.future=[];
        if(this.past.length>this.max) this.past.shift();
      }
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(()=>{ this.timer=null; }, this.debounceMs);
  }
  undo(){
    if(!this.past.length) return;
    clearTimeout(this.timer); this.timer=null;
    this.future.push(this.serialize());
    this.restore(this.past.pop());
  }
  redo(){
    if(!this.future.length) return;
    clearTimeout(this.timer); this.timer=null;
    this.past.push(this.serialize());
    this.restore(this.future.pop());
  }
  clear(){ this.past=[]; this.future=[]; clearTimeout(this.timer); this.timer=null; }
}

// ---------------- state ----------------
let opts = null, active = false, rafId = 0, built = false;
let root, canvas, ctx, propBox, nameBtn, nameTxt, nameInput, wInp, hInp, snapChk, biomeSel;
const st = {
  lvl: null,
  cam: {x:9.6, y:12, scale:42},
  sel: [],                       // [{type:'poly'|'peg'|'exit', i}]
  snapOn: true, snapSize: 0.1,
  mode: 'idle', drag: null,
  keys: {},
  mat: 'wood',
};
let history = null;

const snap = v => st.snapOn ? Math.round(v/st.snapSize)*st.snapSize : v;

function rectPoly(cx, cy, hw, hh, mat){
  return {verts:[{x:cx-hw,y:cy-hh},{x:cx+hw,y:cy-hh},{x:cx+hw,y:cy+hh},{x:cx-hw,y:cy+hh}],
          mat: mat||'stone', body:'static', patrol:null};
}
function defaultLevel(){
  // a fresh draft opens already named — three random bank words, so the common
  // case is "keep it" rather than "go and name this thing"
  return {name: randomName() || 'My level', w:19.2, h:24, biome:'orchard',
    pegs:[{x:3,y:20}], exit:{x:16,y:5},
    polys:[rectPoly(9.6, 15, 3, 0.4, 'wood')], balls:[], circles:[], portals:[], coins:[]};
}
function newPatrol(){ return {pts:[{dx:3, dy:0}], speed:2, loop:false}; }
// an unlock-gate cost is a positive whole number of points, or absent
function normCost(v){ v = Math.round(v||0); return v > 0 ? v : null; }
// gate-able selected objects: polys, material balls, and enemy balls
function gateOf(s){
  return s.type==='circle' ? st.lvl.circles[s.i] : shapeOf(s);
}
// the level's total collectable points (the HUD's 🍎 Y): non-wood pegs + red coins
function totalPoints(lvl){
  return lvl.pegs.filter(p=>p.type!=='wood').length
       + (lvl.coins||[]).filter(c=>c.type!=='wind').length;
}
function normPin(p){ return p ? {x:p.x, y:p.y} : null; }
function normMotor(m){ return (m && m.speed) ? {speed:m.speed} : null; }
// patrols are waypoint lists; upgrade legacy single-offset {dx,dy} patrols
function normPatrol(p){
  if(!p) return null;
  const pts = (p.pts && p.pts.length)
    ? p.pts.map(q=>({dx:q.dx||0, dy:q.dy||0}))
    : [{dx:(p.dx!==undefined ? p.dx : 3), dy:p.dy||0}];
  return {pts, speed:p.speed||2, loop:!!p.loop};
}
// accept a game-format level (incl. legacy rect blocks) or an editor level
function normalize(def){
  // a level that omits w/h is a single-screen level: the game renders it at the
  // screen size (9.6×16 m), so match that rather than the larger new-level canvas
  const w = def.w || 9.6, h = def.h || 16;
  const lvl = {
    name: def.name || 'My level', w, h,
    biome: BIOMES[def.biome] ? def.biome : 'orchard',
    pegs: (def.pegs && def.pegs.length ? def.pegs : [{x:3, y:h-4}]).map(p=>({
      x:p.x, y:p.y, type: (p.type==='wood' || p.type==='wind') ? p.type : 'apple',
      patrol: normPatrol(p.patrol),
    })),
    exit: def.exit ? {x:def.exit.x, y:def.exit.y} : {x:w-3, y:5},
    polys: (def.polys||[]).map(pl=>({
      verts: pl.verts.map(v=>({x:v.x, y:v.y})),
      mat: pl.mat||'stone', body: pl.body||'static',
      patrol: normPatrol(pl.patrol),
      pin: normPin(pl.pin), motor: normMotor(pl.motor),
      att: normPin(pl.att), attMotor: normMotor(pl.attMotor),
      cost: normCost(pl.cost),
    })),
    balls: (def.balls||[]).map(b=>({
      x:b.x, y:b.y, r: b.r||0.6,
      mat: b.mat||'stone', body: b.body||'static',
      patrol: normPatrol(b.patrol),
      pin: normPin(b.pin), motor: normMotor(b.motor),
      att: normPin(b.att), attMotor: normMotor(b.attMotor),
      cost: normCost(b.cost),
    })),
    circles: (def.circles||[]).map(c=>({x:c.x, y:c.y, r:c.r||0.45,
      kind: ENEMY_KINDS.includes(c.kind) ? c.kind : 'passive', cost: normCost(c.cost)})),
    portals: (def.portals||[]).map(q=>({a:{x:q.a.x, y:q.a.y}, b:{x:q.b.x, y:q.b.y}})),
    coins: (def.coins||[]).map(c=>({
      x:c.x, y:c.y, type: c.type==='wind' ? 'wind' : 'red',
      patrol: normPatrol(c.patrol),
    })),
    // tutorial labels — editable by anyone holding such a level, but only the
    // admin's saves keep them (the server strips texts from everyone else's)
    texts: (def.texts||[]).map(t=>({
      x:+t.x||0, y:+t.y||0, text:String(t.text||''),
      size: clampf(+t.size||0.7, 0.2, 3),
    })),
  };
  for(const b of (def.blocks||[])) lvl.polys.push(rectPoly(b.x, b.y, b.hw, b.hh, b.mat));
  return lvl;
}

function saveDraft(){
  try{ localStorage.setItem('slingDesignerDraft', JSON.stringify(st.lvl)); }catch(e){}
}
function loadDraft(){
  try{
    const d = JSON.parse(localStorage.getItem('slingDesignerDraft'));
    return d && d.pegs ? normalize(d) : null;
  }catch(e){ return null; }
}

// ---------------- DOM ----------------
// The editor chrome derives entirely from the app design tokens (see the
// :root block in index.html) so the dev "Style" tab retunes it alongside
// everything else. The "on/primary" states use the accent (green) ramp, the
// same as the global button.on rule.
const CSS = `
#slingDesigner{position:fixed;inset:0;z-index:100;background:var(--bg);
  font-family:system-ui,Segoe UI,Roboto,sans-serif;color:var(--ink)}
#slingDesigner canvas{display:block;cursor:crosshair}
#slingDesigner canvas.pan{cursor:move}
#slingDesigner canvas.grab{cursor:grabbing}
#sdInfo{position:absolute;top:10px;left:12px;font-size:12px;opacity:.45;pointer-events:none;
  max-width:calc(100% - 340px)}
#sdMenu{position:absolute;top:10px;right:10px;width:250px;max-height:calc(100vh - 20px);
  overflow-y:auto;background:var(--card-bg);border:var(--card-bw) solid var(--card-border);
  border-radius:var(--card-radius);padding:12px 14px;font-size:12.5px}
#sdMenu h3{margin:0 0 8px;font-size:14px;display:flex;justify-content:space-between;align-items:center}
#sdMenu .sec{border-top:1px solid var(--line);margin-top:10px;padding-top:10px}
#sdMenu button{width:100%;margin:3px 0;padding:7px 8px;background:var(--btn-bg);color:var(--btn-fg);
  border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);
  cursor:pointer;font-size:12.5px;font-family:inherit}
#sdMenu button:hover{background:var(--btn-bg-hi)}
#sdMenu button.primary{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
#sdMenu button.primary:hover{background:color-mix(in srgb, var(--accent-bg) 82%, var(--c-accent))}
#sdPublish.ready{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
#sdPublish.ready:hover{background:color-mix(in srgb, var(--accent-bg) 82%, var(--c-accent))}
#sdPublish.off{opacity:.5;cursor:not-allowed}
#sdPublish.done{background:var(--btn-bg);border-color:var(--accent-line);color:var(--accent);cursor:default}
#sdName{display:flex;align-items:center;justify-content:space-between;gap:6px;text-align:left;padding:7px 9px}
#sdNameTxt{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#sdNameTxt.unnamed{font-weight:400;opacity:.55}
#sdNameEdit{font-size:10.5px;opacity:.5;flex:none}
#sdMenu button.half{width:calc(50% - 3px)}
#sdMenu .duo{display:flex;gap:6px}
#sdMenu input,#sdMenu select,#sdMenu textarea{width:100%;box-sizing:border-box;padding:6px;background:var(--bg2);
  border:var(--btn-bw) solid var(--btn-border);color:var(--ink);border-radius:var(--r-sm);
  font-size:12.5px;font-family:inherit}
#sdMenu textarea{resize:vertical;min-height:54px}
#sdMenu label{display:block;font-size:11px;opacity:.6;margin:7px 0 3px}
#sdMenu .chk{display:flex;gap:7px;align-items:center;font-size:12.5px;opacity:.9;margin-top:8px}
#sdMenu .chk input{width:auto}
#sdMats{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:4px}
#sdMats button{margin:0;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.7);border-width:2px}
#sdMats button.on{outline:2px solid #fff}
#sdBody,#sdPegType,#sdPegBody,#sdCoinType,#sdCoinBody{display:flex;gap:5px;margin-top:4px}
#sdBody button,#sdPegType button,#sdPegBody button,#sdCoinType button,#sdCoinBody button{margin:0;padding:6px 4px;font-size:11.5px}
#sdBody button.on,#sdPegType button.on,#sdPegBody button.on,#sdCoinType button.on,#sdCoinBody button.on{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
#sdEnemyKind{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:4px}
#sdEnemyKind button{margin:0;padding:6px 4px;font-size:11.5px}
#sdEnemyKind button.on{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
#sdCtx{position:fixed;display:none;z-index:120;min-width:170px;background:var(--card-bg);
  border:var(--card-bw) solid var(--card-border);border-radius:var(--r-sm);padding:4px 0;font-size:12.5px}
#sdCtx .it{padding:7px 14px;cursor:pointer}
#sdCtx .it:hover{background:var(--blue-bg)}
#sdCtx .div{height:1px;background:var(--line);margin:4px 0}

/* level importer modal — mirrors the main level selector's three sources */
#sdImportModal{position:absolute;inset:0;z-index:140;display:none;
  background:color-mix(in srgb, var(--bg) 62%, transparent);
  align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
#sdImportModal.on{display:flex}
#sdImWrap{width:min(560px,100%);max-height:calc(100vh - 40px);display:flex;flex-direction:column;
  background:var(--card-bg);border:var(--card-bw) solid var(--card-border);
  border-radius:var(--card-radius);padding:16px 18px;box-sizing:border-box;font-size:13px}
#sdImWrap h3{margin:0;font-size:15px}
#sdImHead{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
#sdImHead button{width:auto;margin:0;padding:4px 10px;background:var(--btn-bg);color:var(--btn-fg);
  border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);cursor:pointer;font-family:inherit}
#sdImTabs{display:flex;gap:6px;margin-bottom:10px}
#sdImTabs button{flex:1;padding:8px;font-size:12.5px;background:var(--btn-bg);color:var(--btn-fg);
  border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);cursor:pointer;font-family:inherit}
#sdImTabs button.on{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent);font-weight:600}
#sdImSorts{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px}
#sdImSorts button{width:auto;margin:0;padding:5px 10px;font-size:12px;background:var(--btn-bg);color:var(--btn-fg);
  border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);cursor:pointer;font-family:inherit}
#sdImSorts button.on{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
#sdImMsg{padding:20px 4px;opacity:.6;text-align:center}
#sdImList{overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding:2px}
/* the cards themselves use the global .cmCard styles (index.html), so the editor's
   importer looks identical to the main level browser; only the per-your-level
   Delete button is editor-specific */
.sdImDel{flex:none;width:auto;margin:0;padding:6px 8px;background:transparent;color:var(--ink);opacity:.5;
  border:var(--btn-bw) solid var(--btn-border);border-radius:var(--btn-radius);cursor:pointer;font-family:inherit}
.sdImDel:hover{opacity:1;color:var(--c-danger,#e5484d)}
`;

function buildDOM(){
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  root = document.createElement('div');
  root.id = 'slingDesigner';
  root.style.display = 'none';
  root.innerHTML = `
    <canvas id="sdCanvas"></canvas>
    <div id="sdInfo">Right-drag / WASD: pan · Scroll: zoom · Drag: move · Drag empty: box-select ·
      Double-click edge: add vertex · Double-click vertex: remove · H/V: flip · R: rotate 45° ·
      Ctrl+Z: undo · Right-click: options</div>
    <div id="sdMenu">
      <h3>${icon('pencil')} Level Designer <button id="sdExit" style="width:auto;padding:4px 10px">${icon('x')}</button></h3>
      <button id="sdTest" class="primary">${icon('chevron-right')} Test level</button>
      <label>Level name</label>
      <button id="sdName"><span id="sdNameTxt"></span><span id="sdNameEdit">Change</span></button>
      <input id="sdNameInput" style="display:none" maxlength="60" placeholder="Level name">
      <div class="duo">
        <button id="sdSave" class="half">${icon('save')} Save</button>
        <button id="sdPublish" class="half">${icon('upload')} Publish</button>
      </div>
      <div id="sdPublishMsg" style="display:none;font-size:11px;margin-top:4px"></div>
      <div id="sdGateMsg" style="display:none;font-size:11px;margin-top:4px;color:#ffb066"></div>
      <div class="duo">
        <span style="flex:1"><label>Width (m)</label><input id="sdW" type="number" min="9.6" max="96" step="0.1"></span>
        <span style="flex:1"><label>Height (m)</label><input id="sdH" type="number" min="16" max="96" step="0.1"></span>
      </div>
      <label>Biome (style only)</label>
      <select id="sdBiome"></select>
      <div class="chk"><input type="checkbox" id="sdSnap" checked><span>Grid snap (0.1 m)</span></div>
      <div class="sec">
        <label style="margin-top:0">Create</label>
        <div class="duo">
          <button id="sdAddPoly" class="half">▰ Polygon</button>
          <button id="sdAddBall" class="half">⬤ Ball</button>
        </div>
        <div class="duo">
          <button id="sdAddApple" class="half">${spriteImg('apple')} Apple</button>
          <button id="sdAddWood" class="half">${spriteImg('wood')} Wood peg</button>
        </div>
        <div class="duo">
          <button id="sdAddWind" class="half">${spriteImg('wind')} Wind apple</button>
          <button id="sdAddCircle" class="half">${spriteImg('enemy')} Enemy ball</button>
        </div>
        <div class="duo">
          <button id="sdAddCoin" class="half">${spriteImg('redcoin')} Red coin</button>
          <button id="sdAddWindCoin" class="half">${spriteImg('windcoin')} Wind coin</button>
        </div>
        <button id="sdAddPortal">${spriteImg('portal')} Portal pair</button>
        <button id="sdAddText" style="display:none" title="Tutorial text — admin only; other accounts' saves drop it">🅣 Text label</button>
      </div>
      <div class="sec" id="sdMatSec">
        <label style="margin-top:0">Material (new + selected)</label>
        <div id="sdMats"></div>
      </div>
      <div id="sdProps" class="sec" style="display:none">
        <label style="margin-top:0">Selection</label>
        <div id="sdSelInfo" style="opacity:.75;margin-bottom:4px"></div>
        <div id="sdBodyWrap">
          <label>Body type</label>
          <div id="sdBody">
            <button data-body="static">Static</button>
            <button data-body="dynamic">Dynamic</button>
            <button data-body="kinematic">Kinematic</button>
          </div>
        </div>
        <div id="sdCircleWrap" style="display:none">
          <label>Enemy type</label>
          <div id="sdEnemyKind">
            <button data-kind="passive">${spriteImg('enemy')} Passive</button>
            <button data-kind="ghost">${spriteImg('ghost')} Ghost</button>
            <button data-kind="rolly">${spriteImg('rolly')} Rolly</button>
            <button data-kind="jumper">${spriteImg('jumper')} Jumper</button>
          </div>
          <div id="sdEnemyHint" style="font-size:11px;opacity:.55;margin-top:4px"></div>
          <label>Enemy ball radius (m)</label>
          <input id="sdCircleR" type="number" min="0.2" max="2" step="0.05">
        </div>
        <div id="sdBallWrap" style="display:none">
          <label>Ball radius (m)</label>
          <input id="sdBallR" type="number" min="0.2" max="3" step="0.05">
        </div>
        <div id="sdGateWrap" style="display:none">
          <label>Unlock gate — vanishes at this 🍎 score (0 = never)</label>
          <input id="sdGateCost" type="number" min="0" max="1000" step="1">
        </div>
        <div id="sdPinWrap" style="display:none">
          <label>Spinner (dynamic only) — drag the ⊙ axle anywhere, even outside the shape</label>
          <button id="sdPinBtn"></button>
          <div id="sdMotorWrap" style="display:none">
            <div class="chk"><input type="checkbox" id="sdMotorOn"><span>Motor driven</span></div>
            <label>Motor speed (turns/s, − reverses)</label>
            <input id="sdMotorSpeed" type="number" min="-5" max="5" step="0.05">
            <button id="sdAttBtn"></button>
            <div id="sdAttWrap" style="display:none">
              <label>The shape hangs from an arm at the ◎ point — drag it on the shape</label>
              <div class="chk"><input type="checkbox" id="sdAttMotorOn"><span>Attachment motor driven</span></div>
              <label>Attachment speed (turns/s, − reverses)</label>
              <input id="sdAttMotorSpeed" type="number" min="-5" max="5" step="0.05">
            </div>
          </div>
        </div>
        <div id="sdPegWrap" style="display:none">
          <label>Peg type</label>
          <div id="sdPegType">
            <button data-ptype="apple">${spriteImg('apple')} Apple</button>
            <button data-ptype="wood">${spriteImg('wood')} Wood</button>
            <button data-ptype="wind">${spriteImg('wind')} Wind</button>
          </div>
          <label>Motion</label>
          <div id="sdPegBody">
            <button data-pbody="static">Static</button>
            <button data-pbody="kinematic">Kinematic</button>
          </div>
        </div>
        <div id="sdCoinWrap" style="display:none">
          <label>Coin type</label>
          <div id="sdCoinType">
            <button data-ctype="red">${spriteImg('redcoin')} Red</button>
            <button data-ctype="wind">${spriteImg('windcoin')} Wind</button>
          </div>
          <label>Motion</label>
          <div id="sdCoinBody">
            <button data-cbody="static">Static</button>
            <button data-cbody="kinematic">Kinematic</button>
          </div>
        </div>
        <div id="sdTextWrap" style="display:none">
          <label>Text (Enter for a new line)</label>
          <textarea id="sdTextBody" rows="3"></textarea>
          <label>Text size (m)</label>
          <input id="sdTextSize" type="number" min="0.2" max="3" step="0.1">
        </div>
        <div id="sdPatrolWrap" style="display:none">
          <label>Patrol speed (m/s) — drag the ◆ handles to shape the path</label>
          <input id="sdPatrolSpeed" type="number" min="0.2" max="12" step="0.1">
          <div class="chk"><input type="checkbox" id="sdPatrolLoop"><span>Loop (circuit, needs 2+ points)</span></div>
          <button id="sdAddWp">${icon('plus')} Add patrol waypoint</button>
        </div>
      </div>
      <div class="sec">
        <label style="margin-top:0">Levels</label>
        <button id="sdImport">${icon('download')} Load a level…</button>
        <button id="sdNew">${icon('plus')} New level</button>
      </div>
    </div>
    <div id="sdImportModal">
      <div id="sdImWrap">
        <div id="sdImHead">
          <h3>${icon('download')} Load a level</h3>
          <button id="sdImClose">${icon('x')}</button>
        </div>
        <div id="sdImTabs">
          <button data-src="campaign" class="on">${icon('target')} Campaign</button>
          <button data-src="community">${icon('globe')} Community</button>
          <button data-src="mine">${icon('star')} Yours</button>
        </div>
        <div id="sdImSorts" style="display:none">
          <button data-sort="new" class="on">Recent</button>
          <button data-sort="played">Most played</button>
          <button data-sort="completed">Most beaten</button>
          <button data-sort="hardest">Hardest</button>
        </div>
        <div id="sdImMsg" style="display:none"></div>
        <div id="sdImList"></div>
      </div>
    </div>
    <div id="sdCtx"></div>`;
  document.body.appendChild(root);

  canvas = root.querySelector('#sdCanvas');
  ctx = canvas.getContext('2d');
  propBox = root.querySelector('#sdProps');
  nameBtn = root.querySelector('#sdName');
  nameTxt = root.querySelector('#sdNameTxt');
  nameInput = root.querySelector('#sdNameInput');
  wInp = root.querySelector('#sdW');
  hInp = root.querySelector('#sdH');
  snapChk = root.querySelector('#sdSnap');
  biomeSel = root.querySelector('#sdBiome');
  for(const [k,B] of Object.entries(BIOMES)){
    const o = document.createElement('option');
    o.value = k; o.textContent = B.label;
    biomeSel.appendChild(o);
  }
  biomeSel.onchange = ()=>{ history.beginChange(); st.lvl.biome = biomeSel.value; };

  // material palette
  const mats = root.querySelector('#sdMats');
  for(const [k,M] of Object.entries(MATERIALS)){
    const b = document.createElement('button');
    b.dataset.mat = k;
    b.textContent = M.label;
    b.style.background = M.fill;
    b.style.borderColor = M.stroke;
    if(k===st.mat) b.classList.add('on');
    b.onclick = ()=>{
      st.mat = k;
      mats.querySelectorAll('button').forEach(x=>x.classList.toggle('on', x===b));
      const shapeSel = st.sel.filter(s=>s.type==='poly' || s.type==='ball');
      if(shapeSel.length){
        history.beginChange();
        shapeSel.forEach(s=> shapeOf(s).mat = k);
      }
    };
    mats.appendChild(b);
  }

  // body type buttons — shared by polygons and material balls
  root.querySelectorAll('#sdBody button').forEach(b=>{
    b.onclick = ()=>{
      const body = b.dataset.body;
      const shapeSel = st.sel.filter(s=>s.type==='poly' || s.type==='ball');
      if(!shapeSel.length) return;
      history.beginChange();
      shapeSel.forEach(s=>{
        const pl = shapeOf(s);
        pl.body = body;
        if(body==='kinematic' && !pl.patrol) pl.patrol = newPatrol();
      });
      updateProps();
    };
  });
  // peg type + motion buttons
  root.querySelectorAll('#sdPegType button').forEach(b=>{
    b.onclick = ()=>{
      const pegSel = st.sel.filter(s=>s.type==='peg');
      if(!pegSel.length) return;
      history.beginChange();
      pegSel.forEach(s=>{ st.lvl.pegs[s.i].type = b.dataset.ptype; });
      updateProps();
    };
  });
  root.querySelectorAll('#sdPegBody button').forEach(b=>{
    b.onclick = ()=>{
      const pegSel = st.sel.filter(s=>s.type==='peg');
      if(!pegSel.length) return;
      history.beginChange();
      pegSel.forEach(s=>{
        const p = st.lvl.pegs[s.i];
        if(b.dataset.pbody==='kinematic'){ if(!p.patrol) p.patrol = newPatrol(); }
        else p.patrol = null;
      });
      updateProps();
    };
  });
  // unlock-gate cost — shared by polygons, material balls, and enemy balls
  root.querySelector('#sdGateCost').onchange = (e)=>{
    const v = clampf(Math.round(parseFloat(e.target.value)||0), 0, 1000);
    e.target.value = v;
    const sel = st.sel.filter(s=>s.type==='poly'||s.type==='ball'||s.type==='circle');
    if(!sel.length) return;
    history.beginChange();
    sel.forEach(s=>{ gateOf(s).cost = v > 0 ? v : null; });
  };
  // coin type + motion buttons
  root.querySelectorAll('#sdCoinType button').forEach(b=>{
    b.onclick = ()=>{
      const coinSel = st.sel.filter(s=>s.type==='coin');
      if(!coinSel.length) return;
      history.beginChange();
      coinSel.forEach(s=>{ st.lvl.coins[s.i].type = b.dataset.ctype; });
      updateProps();
    };
  });
  root.querySelectorAll('#sdCoinBody button').forEach(b=>{
    b.onclick = ()=>{
      const coinSel = st.sel.filter(s=>s.type==='coin');
      if(!coinSel.length) return;
      history.beginChange();
      coinSel.forEach(s=>{
        const c = st.lvl.coins[s.i];
        if(b.dataset.cbody==='kinematic'){ if(!c.patrol) c.patrol = newPatrol(); }
        else c.patrol = null;
      });
      updateProps();
    };
  });
  // every selected object that has a patrol (kinematic polys/balls + pegs + coins)
  const selPatrols = ()=> st.sel
    .map(s=> s.type==='poly' ? st.lvl.polys[s.i]
           : s.type==='ball' ? st.lvl.balls[s.i]
           : s.type==='peg'  ? st.lvl.pegs[s.i]
           : s.type==='coin' ? st.lvl.coins[s.i] : null)
    .filter(o=> o && o.patrol);
  root.querySelector('#sdPatrolSpeed').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||2, 0.2, 12);
    e.target.value = v;
    history.beginChange();
    selPatrols().forEach(o=>{ o.patrol.speed = v; });
  };
  root.querySelector('#sdPatrolLoop').onchange = (e)=>{
    history.beginChange();
    selPatrols().forEach(o=>{ o.patrol.loop = e.target.checked; });
  };
  root.querySelector('#sdAddWp').onclick = ()=>{
    history.beginChange();
    selPatrols().forEach(o=>{
      const l = o.patrol.pts[o.patrol.pts.length-1] || {dx:0, dy:0};
      o.patrol.pts.push({dx:l.dx+1.5, dy:l.dy});
    });
  };
  // tutorial text body + size — applies to every selected label
  const selTexts = ()=> st.sel.filter(s=>s.type==='text')
    .map(s=> st.lvl.texts[s.i]).filter(Boolean);
  root.querySelector('#sdTextBody').oninput = (e)=>{
    history.beginChange();
    selTexts().forEach(t=>{ t.text = e.target.value; });
  };
  root.querySelector('#sdTextSize').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||0.7, 0.2, 3);
    e.target.value = v;
    history.beginChange();
    selTexts().forEach(t=>{ t.size = v; });
  };
  // enemy kind — replaces the material palette while enemies are selected
  root.querySelectorAll('#sdEnemyKind button').forEach(b=>{
    b.onclick = ()=>{
      const circSel = st.sel.filter(s=>s.type==='circle');
      if(!circSel.length) return;
      history.beginChange();
      circSel.forEach(s=>{ st.lvl.circles[s.i].kind = b.dataset.kind; });
      updateProps();
    };
  });
  root.querySelector('#sdCircleR').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||0.45, 0.2, 2);
    e.target.value = v;
    history.beginChange();
    st.sel.filter(s=>s.type==='circle').forEach(s=>{ st.lvl.circles[s.i].r = v; });
  };
  root.querySelector('#sdBallR').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||0.6, 0.2, 3);
    e.target.value = v;
    history.beginChange();
    st.sel.filter(s=>s.type==='ball').forEach(s=>{ st.lvl.balls[s.i].r = v; });
  };
  // spinner pin + motor — applies to every selected dynamic poly/ball
  root.querySelector('#sdPinBtn').onclick = ()=>{
    const dyn = selDynamics();
    if(!dyn.length) return;
    history.beginChange();
    const adding = dyn.some(o=>!o.pin);
    dyn.forEach(o=>{
      if(adding){ if(!o.pin) o.pin = {...shapeCentre(o)}; }
      else { o.pin = null; o.motor = null; o.att = null; o.attMotor = null; }
    });
    updateProps();
  };
  root.querySelector('#sdMotorOn').onchange = (e)=>{
    history.beginChange();
    selDynamics().filter(o=>o.pin).forEach(o=>{
      o.motor = e.target.checked ? {speed: (o.motor && o.motor.speed) || 0.5} : null;
    });
    updateProps();
  };
  root.querySelector('#sdMotorSpeed').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||0.5, -5, 5);
    e.target.value = v;
    history.beginChange();
    selDynamics().filter(o=>o.pin && o.motor).forEach(o=>{ o.motor.speed = v; });
  };
  // attachment arm — the shape-side joint; only meaningful on pinned shapes
  root.querySelector('#sdAttBtn').onclick = ()=>{
    const pinned = selDynamics().filter(o=>o.pin);
    if(!pinned.length) return;
    history.beginChange();
    const adding = pinned.some(o=>!o.att);
    pinned.forEach(o=> adding ? addAtt(o) : (o.att = null, o.attMotor = null));
    updateProps();
  };
  root.querySelector('#sdAttMotorOn').onchange = (e)=>{
    history.beginChange();
    selDynamics().filter(o=>o.pin && o.att).forEach(o=>{
      o.attMotor = e.target.checked ? {speed: (o.attMotor && o.attMotor.speed) || 0.5} : null;
    });
    updateProps();
  };
  root.querySelector('#sdAttMotorSpeed').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||0.5, -5, 5);
    e.target.value = v;
    history.beginChange();
    selDynamics().filter(o=>o.att && o.attMotor).forEach(o=>{ o.attMotor.speed = v; });
  };

  // level props
  nameBtn.onclick = ()=> pickName();
  // admin free-text name: mutate live, normalising whitespace only on blur so
  // the caret doesn't jump while typing
  nameInput.oninput = ()=> applyName(nameInput.value);
  nameInput.onblur = ()=>{ nameInput.value = nameInput.value.trim().replace(/\s+/g, ' '); applyName(nameInput.value); };
  wInp.onchange = ()=>{ history.beginChange(); st.lvl.w = clampf(parseFloat(wInp.value)||9.6, 9.6, 96); wInp.value = st.lvl.w; };
  hInp.onchange = ()=>{ history.beginChange(); st.lvl.h = clampf(parseFloat(hInp.value)||16, 16, 96); hInp.value = st.lvl.h; };
  snapChk.onchange = ()=>{ st.snapOn = snapChk.checked; };

  // actions
  root.querySelector('#sdAddPoly').onclick = ()=> addPolyAt(null);
  root.querySelector('#sdAddBall').onclick = ()=> addBallAt(null);
  root.querySelector('#sdAddApple').onclick = ()=> addPegAt(null, 'apple');
  root.querySelector('#sdAddWood').onclick = ()=> addPegAt(null, 'wood');
  root.querySelector('#sdAddWind').onclick = ()=> addPegAt(null, 'wind');
  root.querySelector('#sdAddCircle').onclick = ()=> addCircleAt(null);
  root.querySelector('#sdAddPortal').onclick = ()=> addPortalAt(null);
  root.querySelector('#sdAddCoin').onclick = ()=> addCoinAt(null, 'red');
  root.querySelector('#sdAddWindCoin').onclick = ()=> addCoinAt(null, 'wind');
  root.querySelector('#sdAddText').onclick = ()=> addTextAt(null);
  root.querySelector('#sdExit').onclick = ()=>{ hide(); opts.onExit && opts.onExit(); };
  root.querySelector('#sdTest').onclick = ()=>{
    saveDraft();
    hide();
    opts.onTest(deep(st.lvl));
  };
  root.querySelector('#sdSave').onclick = ()=>{
    const name = opts.store.save(deep(st.lvl));
    st.lvl.name = name; refreshName();
    const b = root.querySelector('#sdSave'), o = b.textContent;
    b.textContent = 'Saved ✓'; setTimeout(()=>b.textContent = o, 900);
    saveDraft();
    updatePublishBtn();      // a fresh save resets the win-gate
    // solvability heads-up: a gate priced above the level's total points can
    // never open — warn, don't block (it may be intentional decoration)
    const pts = totalPoints(st.lvl);
    const over = [...st.lvl.polys, ...(st.lvl.balls||[]), ...(st.lvl.circles||[])]
      .some(o=>o.cost && o.cost > pts);
    const gm = root.querySelector('#sdGateMsg');
    gm.style.display = over ? '' : 'none';
    if(over) gm.textContent = `⚠ A gate needs more points than the level has (${pts})`;
  };
  root.querySelector('#sdPublish').onclick = ()=> onPublishClick();
  root.querySelector('#sdImport').onclick = openImport;
  root.querySelector('#sdImClose').onclick = closeImport;
  root.querySelector('#sdImportModal').addEventListener('click', e=>{
    if(e.target.id === 'sdImportModal') closeImport();   // click the backdrop to dismiss
  });
  root.querySelector('#sdNew').onclick = ()=> loadLevel(defaultLevel());

  // canvas input
  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('dblclick', onDbl);
  canvas.addEventListener('wheel', onWheel, {passive:false});
  canvas.addEventListener('contextmenu', e=>{ e.preventDefault(); e.stopPropagation(); });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', e=>{ st.keys[e.key.toLowerCase()] = false; });
  window.addEventListener('resize', resize);
  document.addEventListener('click', e=>{
    const m = root.querySelector('#sdCtx');
    if(m && !m.contains(e.target)) m.style.display = 'none';
  });

  history = new History({
    serialize: ()=> JSON.stringify(st.lvl),
    restore: (snap)=>{ st.lvl = JSON.parse(snap); st.sel = []; syncInputs(); updateProps(); },
  });
  built = true;
}

// ---------------- level name (three words from the server's bank) ----------
// For everyone but the admin, the name field isn't a text box: it shows the
// current name and opens the word picker. See ui/nameBuilder.js — the words come
// from the server, which validates them, so a level can't carry a name the API
// would reject. The admin curates and names freely, so they get a plain text
// input instead (the server holds them to the same rule).
// A level counts as named when it can be published: a real word-bank name for
// everyone, or any non-empty text for the admin.
function isNamed(name){
  return isBankName(name) || (SlangAPI.isAdmin() && !!(name || '').trim());
}
function refreshName(){
  if(!nameTxt) return;
  const admin = SlangAPI.isAdmin();
  const name = (st.lvl && st.lvl.name) || '';
  // admin: the input is the field; others: the picker button
  nameBtn.style.display = admin ? 'none' : '';
  nameInput.style.display = admin ? '' : 'none';
  if(admin){
    if(document.activeElement !== nameInput) nameInput.value = name;  // don't clobber mid-typing
  } else {
    nameTxt.textContent = name || 'Unnamed level';
    nameTxt.classList.toggle('unnamed', !isNamed(name));
    nameBtn.title = hasWordBank() ? 'Pick three words to name this level'
                                  : 'Naming needs the server';
  }
}
function applyName(name){
  st.lvl.name = name;
  refreshName();
  saveDraft();
  updatePublishBtn();            // renaming can un-gate (or re-gate) publishing
}
function pickName(){
  const opened = openNameBuilder(st.lvl && st.lvl.name, applyName);
  if(!opened) showPublishMsg('Naming needs the server — reconnect to name this level', false);
}

// ---------------- publish button (win-gated) ----------------
// Reflects the saved record's status: publishable only once the level has been
// saved to the API, given a word-bank name, AND beaten by its creator since the
// last save.
function updatePublishBtn(){
  if(!root) return;
  const btn = root.querySelector('#sdPublish');
  const msg = root.querySelector('#sdPublishMsg');
  if(!btn) return;
  const name = st.lvl ? st.lvl.name : '';
  const status = (opts && opts.store && opts.store.status) ? opts.store.status(name) : null;
  btn.classList.remove('ready', 'off', 'done');
  if(msg) msg.style.display = 'none';
  if(!status){                              // no API / store — hide the affordance
    btn.classList.add('off'); btn.title = 'Publishing needs the server';
    btn.innerHTML = icon('upload') + ' Publish'; btn.dataset.reason = 'Publishing needs the server'; return;
  }
  if(status.published){
    btn.classList.add('done'); btn.innerHTML = icon('check') + ' Published';
    btn.title = 'This level is public'; btn.dataset.reason = ''; return;
  }
  btn.innerHTML = icon('upload') + ' Publish';
  if(status.saved && status.beaten && isNamed(name)){
    btn.classList.add('ready'); btn.title = 'Publish this level'; btn.dataset.reason = '';
  } else {
    btn.classList.add('off');
    btn.dataset.reason = !status.saved ? 'Save this level first'
                       : !isNamed(name) ? (SlangAPI.isAdmin() ? 'Name this level first'
                                                              : 'Name this level first — pick three words')
                       : 'Win this level before publishing';
    btn.title = btn.dataset.reason;
  }
}
function showPublishMsg(text, ok){
  const msg = root && root.querySelector('#sdPublishMsg');
  if(!msg) return;
  msg.textContent = text;
  msg.style.display = 'block';
  msg.style.color = ok ? '#8ef0a0' : '#ff9a9a';
}
async function onPublishClick(){
  const btn = root.querySelector('#sdPublish');
  if(btn.classList.contains('done')) return;
  if(!btn.classList.contains('ready')){        // greyed → explain why on click
    showPublishMsg(btn.dataset.reason || 'Win this level before publishing', false);
    return;
  }
  btn.textContent = 'Publishing…';
  try{
    await opts.store.publish(st.lvl.name);
    updatePublishBtn();
    showPublishMsg('Published — it’s public now! 🎉', true);
  }catch(e){
    updatePublishBtn();
    showPublishMsg(e.message || 'Publish failed', false);
  }
}

function resize(){
  if(!active) return;
  const dpr = Math.min(window.devicePixelRatio||1, 2);
  canvas.width = window.innerWidth*dpr;
  canvas.height = window.innerHeight*dpr;
  canvas.style.width = window.innerWidth+'px';
  canvas.style.height = window.innerHeight+'px';
  ctx.setTransform(dpr,0,0,dpr,0,0);
}

function syncInputs(){
  refreshName();
  wInp.value = st.lvl.w;
  hInp.value = st.lvl.h;
  biomeSel.value = BIOMES[st.lvl.biome] ? st.lvl.biome : 'orchard';
}
// ---------------- level importer ----------------
// A modal that loads a level into the editor using the shared LevelBrowser — the
// same three-source list (Campaign / Community / Yours) as the main menu. Picking
// a level here always replaces the current draft, which is the whole point.
let browser = null;

function ensureBrowser(){
  if(browser) return browser;
  browser = createLevelBrowser({
    els: {
      tabs:  root.querySelector('#sdImTabs'),
      sorts: root.querySelector('#sdImSorts'),
      list:  root.querySelector('#sdImList'),
      msg:   root.querySelector('#sdImMsg'),
    },
    sources: opts.browse,
    hasApi: opts.browse.hasApi,
    strings: { verb: 'Load' },   // cards read "Load …" instead of "Play …"
    // your-own cards get a Delete button; removing re-renders the list in place
    decorateCard: (card, info)=>{
      if(info.kind !== 'mine') return;
      const del = document.createElement('button');
      del.className = 'sdImDel'; del.title = 'Delete'; del.innerHTML = icon('trash-2');
      del.onclick = (e)=>{
        e.stopPropagation();                        // don't also load the level
        if(confirm(`Delete "${info.item.name}"?`)){
          opts.store.remove(info.item.name);
          browser.renderSource();
        }
      };
      card.appendChild(del);
    },
    onSelect: (info)=>{
      // community picks arrive as the full API record; the rest are level defs
      chooseImport(info.kind==='community' ? info.level.level_data : info.level);
    },
  });
  return browser;
}
function openImport(){
  ensureBrowser();
  root.querySelector('#sdImportModal').classList.add('on');
  browser.selectSource(browser.source());          // re-render the last-used source
}
function closeImport(){
  if(browser) browser.cancel();                    // drop any in-flight community fetch
  root.querySelector('#sdImportModal').classList.remove('on');
}
// drop the chosen level into the editor, replacing the current draft
function chooseImport(lvl){
  loadLevel(normalize(deep(lvl)));
  saveDraft();
  closeImport();
}
function loadLevel(lvl){
  st.lvl = lvl;
  st.sel = [];
  history.clear();
  syncInputs(); updateProps(); fitCamera(); updatePublishBtn();
}
function fitCamera(){
  const vw = window.innerWidth - 300, vh = window.innerHeight - 40;
  st.cam.scale = clampf(Math.min(vw/st.lvl.w, vh/st.lvl.h)*0.92, 8, 120);
  st.cam.x = st.lvl.w/2; st.cam.y = st.lvl.h/2;
}

// ---------------- coordinates & hit testing ----------------
function screenToWorld(sx, sy){
  return {
    x: (sx - (window.innerWidth/2  - st.cam.x*st.cam.scale)) / st.cam.scale,
    y: (sy - (window.innerHeight/2 - st.cam.y*st.cam.scale)) / st.cam.scale,
  };
}
function hitRadius(){ return Math.max(0.25, 9/st.cam.scale); }

function objAt(p){
  for(let i=st.lvl.pegs.length-1;i>=0;i--)
    if(Math.hypot(p.x-st.lvl.pegs[i].x, p.y-st.lvl.pegs[i].y) < 0.5) return {type:'peg', i};
  for(let i=(st.lvl.coins||[]).length-1;i>=0;i--)
    if(Math.hypot(p.x-st.lvl.coins[i].x, p.y-st.lvl.coins[i].y) < 0.4) return {type:'coin', i};
  if(Math.hypot(p.x-st.lvl.exit.x, p.y-st.lvl.exit.y) < 0.8) return {type:'exit', i:0};
  for(let i=(st.lvl.circles||[]).length-1;i>=0;i--){
    const c = st.lvl.circles[i];
    if(Math.hypot(p.x-c.x, p.y-c.y) < Math.max(c.r, 0.35)) return {type:'circle', i};
  }
  for(let i=(st.lvl.portals||[]).length-1;i>=0;i--)
    for(const end of ['a','b']){
      const q = st.lvl.portals[i][end];
      if(Math.hypot(p.x-q.x, p.y-q.y) < 0.55) return {type:'portal', i, end};
    }
  for(let i=(st.lvl.balls||[]).length-1;i>=0;i--){
    const b = st.lvl.balls[i];
    if(Math.hypot(p.x-b.x, p.y-b.y) < Math.max(b.r, 0.35)) return {type:'ball', i};
  }
  // labels sit visually behind shapes but hit-test before polys, or a label
  // over a big platform could never be grabbed (its bounds are cached by draw)
  for(let i=(st.lvl.texts||[]).length-1;i>=0;i--){
    const t = st.lvl.texts[i], size = t.size||0.7;
    const lines = String(t.text||'').split('\n').length;
    const hw = Math.max((t._w||0)/2, 0.5);
    if(Math.abs(p.x-t.x) < hw && p.y > t.y - size && p.y < t.y + size*lines*1.3)
      return {type:'text', i};
  }
  for(let i=st.lvl.polys.length-1;i>=0;i--)
    if(inPoly(p, st.lvl.polys[i].verts)) return {type:'poly', i};
  return null;
}
function selectedPoly(){
  if(st.sel.length!==1 || st.sel[0].type!=='poly') return null;
  return st.lvl.polys[st.sel[0].i] || null;
}
function selectedPeg(){
  if(st.sel.length!==1 || st.sel[0].type!=='peg') return null;
  return st.lvl.pegs[st.sel[0].i] || null;
}
function selectedCoin(){
  if(st.sel.length!==1 || st.sel[0].type!=='coin') return null;
  return st.lvl.coins[st.sel[0].i] || null;
}
function selectedBall(){
  if(st.sel.length!==1 || st.sel[0].type!=='ball') return null;
  return st.lvl.balls[st.sel[0].i] || null;
}
function handleAt(p){
  const r = hitRadius();
  const wpAt = (ox, oy, pts)=>{
    for(let i=0;i<pts.length;i++)
      if(Math.hypot(p.x-(ox+pts[i].dx), p.y-(oy+pts[i].dy)) < r*1.3) return i;
    return -1;
  };
  const pl = selectedPoly();
  if(pl){
    if(pl.body==='kinematic' && pl.patrol){
      const c = centroidOf(pl.verts);
      const wp = wpAt(c.x, c.y, pl.patrol.pts);
      if(wp >= 0) return {type:'patrol', wp};
    }
    for(let i=0;i<pl.verts.length;i++)
      if(Math.hypot(p.x-pl.verts[i].x, p.y-pl.verts[i].y) < r) return {type:'vertex', i};
    if(pl.body==='dynamic' && pl.pin && pl.att &&
       Math.hypot(p.x-pl.att.x, p.y-pl.att.y) < r*1.3) return {type:'att'};
    if(pl.body==='dynamic' && pl.pin &&
       Math.hypot(p.x-pl.pin.x, p.y-pl.pin.y) < r*1.3) return {type:'pin'};
    return null;
  }
  const bl = selectedBall();
  if(bl){
    if(bl.body==='kinematic' && bl.patrol){
      const wp = wpAt(bl.x, bl.y, bl.patrol.pts);
      if(wp >= 0) return {type:'ballPatrol', wp};
    }
    if(bl.body==='dynamic' && bl.pin && bl.att &&
       Math.hypot(p.x-bl.att.x, p.y-bl.att.y) < r*1.3) return {type:'att'};
    if(bl.body==='dynamic' && bl.pin &&
       Math.hypot(p.x-bl.pin.x, p.y-bl.pin.y) < r*1.3) return {type:'pin'};
    return null;
  }
  const pg = selectedPeg();
  if(pg && pg.patrol){
    const wp = wpAt(pg.x, pg.y, pg.patrol.pts);
    if(wp >= 0) return {type:'pegPatrol', wp};
  }
  const co = selectedCoin();
  if(co && co.patrol){
    const wp = wpAt(co.x, co.y, co.patrol.pts);
    if(wp >= 0) return {type:'coinPatrol', wp};
  }
  return null;
}
function edgeAt(p){
  const pl = selectedPoly();
  if(!pl) return null;
  const r = hitRadius();
  for(let i=0;i<pl.verts.length;i++){
    const a = pl.verts[i], b = pl.verts[(i+1)%pl.verts.length];
    if(segDist(p, a, b) < r){
      const dx=b.x-a.x, dy=b.y-a.y, l2=dx*dx+dy*dy;
      const t = l2 ? clampf(((p.x-a.x)*dx+(p.y-a.y)*dy)/l2, 0, 1) : 0;
      return {i, pos:{x:a.x+t*dx, y:a.y+t*dy}};
    }
  }
  return null;
}

// ---------------- operations ----------------
function addPolyAt(pos){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  st.lvl.polys.push(rectPoly(snap(c.x), snap(c.y), 1.5, 0.5, st.mat));
  st.sel = [{type:'poly', i:st.lvl.polys.length-1}];
  updateProps();
}
function addPegAt(pos, type){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  st.lvl.pegs.push({x:snap(c.x), y:snap(c.y), type:type||'apple', patrol:null});
  st.sel = [{type:'peg', i:st.lvl.pegs.length-1}];
  updateProps();
}
function addCircleAt(pos){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  if(!st.lvl.circles) st.lvl.circles = [];
  st.lvl.circles.push({x:snap(c.x), y:snap(c.y), r:0.45, kind:'passive'});
  st.sel = [{type:'circle', i:st.lvl.circles.length-1}];
  updateProps();
}
function addBallAt(pos){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  if(!st.lvl.balls) st.lvl.balls = [];
  st.lvl.balls.push({x:snap(c.x), y:snap(c.y), r:0.6, mat:st.mat, body:'static',
                     patrol:null, pin:null, motor:null, att:null, attMotor:null});
  st.sel = [{type:'ball', i:st.lvl.balls.length-1}];
  updateProps();
}
function addCoinAt(pos, type){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  if(!st.lvl.coins) st.lvl.coins = [];
  st.lvl.coins.push({x:snap(c.x), y:snap(c.y), type:type||'red', patrol:null});
  st.sel = [{type:'coin', i:st.lvl.coins.length-1}];
  updateProps();
}
function addTextAt(pos){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  if(!st.lvl.texts) st.lvl.texts = [];
  st.lvl.texts.push({x:snap(c.x), y:snap(c.y), text:'Tutorial tip', size:0.7});
  st.sel = [{type:'text', i:st.lvl.texts.length-1}];
  updateProps();
  root.querySelector('#sdTextBody').focus();
}
function addPortalAt(pos){
  history.beginChange();
  const c = pos || {x:st.cam.x, y:st.cam.y};
  if(!st.lvl.portals) st.lvl.portals = [];
  st.lvl.portals.push({a:{x:snap(c.x), y:snap(c.y)}, b:{x:snap(c.x+3), y:snap(c.y)}});
  st.sel = [{type:'portal', i:st.lvl.portals.length-1, end:'b'}];
  updateProps();
}
function deleteSelected(){
  if(!st.sel.length) return;
  history.beginChange();
  const polyIdx = st.sel.filter(s=>s.type==='poly').map(s=>s.i).sort((a,b)=>b-a);
  const pegIdx  = st.sel.filter(s=>s.type==='peg' && s.i>0).map(s=>s.i).sort((a,b)=>b-a);
  const coinIdx = st.sel.filter(s=>s.type==='coin').map(s=>s.i).sort((a,b)=>b-a);
  const circIdx = st.sel.filter(s=>s.type==='circle').map(s=>s.i).sort((a,b)=>b-a);
  const ballIdx = st.sel.filter(s=>s.type==='ball').map(s=>s.i).sort((a,b)=>b-a);
  const textIdx = st.sel.filter(s=>s.type==='text').map(s=>s.i).sort((a,b)=>b-a);
  // selecting either end deletes the whole pair
  const portIdx = [...new Set(st.sel.filter(s=>s.type==='portal').map(s=>s.i))].sort((a,b)=>b-a);
  polyIdx.forEach(i=> st.lvl.polys.splice(i,1));
  pegIdx.forEach(i=> st.lvl.pegs.splice(i,1));
  coinIdx.forEach(i=> st.lvl.coins.splice(i,1));
  circIdx.forEach(i=> st.lvl.circles.splice(i,1));
  ballIdx.forEach(i=> st.lvl.balls.splice(i,1));
  textIdx.forEach(i=> st.lvl.texts.splice(i,1));
  portIdx.forEach(i=> st.lvl.portals.splice(i,1));
  st.sel = [];
  updateProps();
}
function duplicateSelected(){
  const polySel = st.sel.filter(s=>s.type==='poly');
  const pegSel = st.sel.filter(s=>s.type==='peg');
  const coinSel = st.sel.filter(s=>s.type==='coin');
  const circSel = st.sel.filter(s=>s.type==='circle');
  const ballSel = st.sel.filter(s=>s.type==='ball');
  const textSel = st.sel.filter(s=>s.type==='text');
  if(!polySel.length && !pegSel.length && !coinSel.length && !circSel.length
     && !ballSel.length && !textSel.length) return;
  history.beginChange();
  const newSel = [];
  polySel.forEach(s=>{
    const pl = deep(st.lvl.polys[s.i]);
    pl.verts.forEach(v=>{ v.x+=1; v.y+=1; });
    if(pl.pin){ pl.pin.x+=1; pl.pin.y+=1; }
    if(pl.att){ pl.att.x+=1; pl.att.y+=1; }
    st.lvl.polys.push(pl);
    newSel.push({type:'poly', i:st.lvl.polys.length-1});
  });
  ballSel.forEach(s=>{
    const b = deep(st.lvl.balls[s.i]);
    b.x+=1; b.y+=1;
    if(b.pin){ b.pin.x+=1; b.pin.y+=1; }
    if(b.att){ b.att.x+=1; b.att.y+=1; }
    st.lvl.balls.push(b);
    newSel.push({type:'ball', i:st.lvl.balls.length-1});
  });
  pegSel.forEach(s=>{
    const p = st.lvl.pegs[s.i];
    st.lvl.pegs.push({x:p.x+1, y:p.y+1, type:p.type, patrol:p.patrol ? deep(p.patrol) : null});
    newSel.push({type:'peg', i:st.lvl.pegs.length-1});
  });
  coinSel.forEach(s=>{
    const c = st.lvl.coins[s.i];
    st.lvl.coins.push({x:c.x+1, y:c.y+1, type:c.type, patrol:c.patrol ? deep(c.patrol) : null});
    newSel.push({type:'coin', i:st.lvl.coins.length-1});
  });
  circSel.forEach(s=>{
    const c = st.lvl.circles[s.i];
    st.lvl.circles.push({x:c.x+1, y:c.y+1, r:c.r, kind:c.kind||'passive', cost:c.cost||null});
    newSel.push({type:'circle', i:st.lvl.circles.length-1});
  });
  textSel.forEach(s=>{
    const t = st.lvl.texts[s.i];
    st.lvl.texts.push({x:t.x+1, y:t.y+1, text:t.text, size:t.size});
    newSel.push({type:'text', i:st.lvl.texts.length-1});
  });
  st.sel = newSel;
  updateProps();
}
function transformSelectedShapes(fn){
  const polySel = st.sel.filter(s=>s.type==='poly');
  const ballSel = st.sel.filter(s=>s.type==='ball');
  if(!polySel.length && !ballSel.length) return;
  history.beginChange();
  // one shared pivot (bounding-box centre of the whole selection) so a
  // multi-select flips/rotates as a group, not each piece in place
  let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
  polySel.forEach(s=> st.lvl.polys[s.i].verts.forEach(v=>{
    minX=Math.min(minX,v.x); maxX=Math.max(maxX,v.x);
    minY=Math.min(minY,v.y); maxY=Math.max(maxY,v.y);
  }));
  ballSel.forEach(s=>{
    const b = st.lvl.balls[s.i];
    minX=Math.min(minX,b.x-b.r); maxX=Math.max(maxX,b.x+b.r);
    minY=Math.min(minY,b.y-b.r); maxY=Math.max(maxY,b.y+b.r);
  });
  const c = {x:(minX+maxX)/2, y:(minY+maxY)/2};
  const transformExtras = o => {
    if(o.pin) fn(o.pin, c);
    if(o.att) fn(o.att, c);
    if(o.patrol) for(const q of o.patrol.pts){
      const p = {x:c.x+q.dx, y:c.y+q.dy};
      fn(p, c);
      q.dx = p.x-c.x; q.dy = p.y-c.y;
    }
  };
  polySel.forEach(s=>{
    const pl = st.lvl.polys[s.i];
    pl.verts.forEach(v=> fn(v, c));
    transformExtras(pl);
  });
  ballSel.forEach(s=>{
    const b = st.lvl.balls[s.i];
    fn(b, c);
    transformExtras(b);
  });
}
const flipH = ()=> transformSelectedShapes((v,c)=>{ v.x = 2*c.x - v.x; });
const flipV = ()=> transformSelectedShapes((v,c)=>{ v.y = 2*c.y - v.y; });
const rot45 = ()=> transformSelectedShapes((v,c)=>{
  const dx=v.x-c.x, dy=v.y-c.y, a=Math.PI/4;
  v.x = c.x + dx*Math.cos(a) - dy*Math.sin(a);
  v.y = c.y + dx*Math.sin(a) + dy*Math.cos(a);
});
function removeVertex(pl, i){
  if(pl.verts.length <= 3) return;
  history.beginChange();
  pl.verts.splice(i,1);
}
function makeStart(i){
  if(i===0) return;
  history.beginChange();
  const t = st.lvl.pegs[0];
  st.lvl.pegs[0] = st.lvl.pegs[i];
  st.lvl.pegs[i] = t;
  st.sel = [{type:'peg', i:0}];
}

// ---------------- properties panel ----------------
function updateProps(){
  const polySel = st.sel.filter(s=>s.type==='poly');
  const ballSel = st.sel.filter(s=>s.type==='ball');
  const shapeSel = st.sel.filter(s=>s.type==='poly' || s.type==='ball');
  const pegSel = st.sel.filter(s=>s.type==='peg');
  const coinSel = st.sel.filter(s=>s.type==='coin');
  const circSel = st.sel.filter(s=>s.type==='circle');
  // enemies have no material — while the selection is enemies only, the
  // material palette gives way to the enemy options (in sdCircleWrap below)
  root.querySelector('#sdMatSec').style.display =
    (circSel.length && !shapeSel.length) ? 'none' : '';
  if(!st.sel.length){ propBox.style.display = 'none'; return; }
  propBox.style.display = '';
  const bits = [];
  if(polySel.length) bits.push(`${polySel.length} polygon${polySel.length>1?'s':''}`);
  if(ballSel.length) bits.push(`${ballSel.length} ball${ballSel.length>1?'s':''}`);
  if(pegSel.length) bits.push(`${pegSel.length} apple${pegSel.length>1?'s':''}`);
  if(coinSel.length) bits.push(`${coinSel.length} coin${coinSel.length>1?'s':''}`);
  if(circSel.length) bits.push(`${circSel.length} enemy ball${circSel.length>1?'s':''}`);
  const textSel = st.sel.filter(s=>s.type==='text');
  if(textSel.length) bits.push(`${textSel.length} text label${textSel.length>1?'s':''}`);
  const portSel = st.sel.filter(s=>s.type==='portal');
  if(portSel.length) bits.push(`${portSel.length} portal end${portSel.length>1?'s':''}`);
  if(st.sel.some(s=>s.type==='exit')) bits.push('exit door');
  root.querySelector('#sdSelInfo').textContent = bits.join(' · ');

  const bodyWrap = root.querySelector('#sdBodyWrap');
  bodyWrap.style.display = shapeSel.length ? '' : 'none';
  let patrolFirst = null;
  if(shapeSel.length){
    const first = shapeOf(shapeSel[0]);
    root.querySelectorAll('#sdBody button').forEach(b=>
      b.classList.toggle('on', shapeSel.every(s=> shapeOf(s).body===b.dataset.body)));
    if(first && first.body==='kinematic' && first.patrol) patrolFirst = first.patrol;
    // reflect the first selected shape's material in the palette
    if(first) root.querySelectorAll('#sdMats button').forEach(b=>
      b.classList.toggle('on', b.dataset.mat === first.mat));
  }
  // spinner pin + motor (any selected dynamic poly/ball)
  {
    const dyn = selDynamics();
    const pinWrap = root.querySelector('#sdPinWrap');
    pinWrap.style.display = dyn.length ? '' : 'none';
    if(dyn.length){
      const adding = dyn.some(o=>!o.pin);
      root.querySelector('#sdPinBtn').textContent =
        adding ? '⊙ Add spinner pin' : 'Remove spinner pin';
      const pinned = dyn.filter(o=>o.pin);
      root.querySelector('#sdMotorWrap').style.display = pinned.length ? '' : 'none';
      if(pinned.length){
        const m = pinned[0].motor;
        root.querySelector('#sdMotorOn').checked = !!m;
        root.querySelector('#sdMotorSpeed').value = m ? m.speed : 0.5;
        root.querySelector('#sdMotorSpeed').disabled = !m;
        root.querySelector('#sdAttBtn').textContent =
          pinned.some(o=>!o.att) ? '◎ Add attachment arm' : 'Remove attachment arm';
        const withAtt = pinned.filter(o=>o.att);
        root.querySelector('#sdAttWrap').style.display = withAtt.length ? '' : 'none';
        if(withAtt.length){
          const am = withAtt[0].attMotor;
          root.querySelector('#sdAttMotorOn').checked = !!am;
          root.querySelector('#sdAttMotorSpeed').value = am ? am.speed : 0.5;
          root.querySelector('#sdAttMotorSpeed').disabled = !am;
        }
      }
    }
  }
  // unlock-gate cost (shapes + enemy balls)
  {
    const gateSel = [...shapeSel, ...circSel];
    root.querySelector('#sdGateWrap').style.display = gateSel.length ? '' : 'none';
    if(gateSel.length)
      root.querySelector('#sdGateCost').value = gateOf(gateSel[0]).cost || 0;
  }
  root.querySelector('#sdCircleWrap').style.display = circSel.length ? '' : 'none';
  if(circSel.length){
    root.querySelector('#sdCircleR').value = st.lvl.circles[circSel[0].i].r;
    root.querySelectorAll('#sdEnemyKind button').forEach(b=>
      b.classList.toggle('on', circSel.every(s=>
        (st.lvl.circles[s.i].kind||'passive')===b.dataset.kind)));
    const HINTS = {
      passive: 'Rolls free under gravity. Deadly on touch.',
      ghost:   'Floats through walls, drifting toward the player.',
      rolly:   'Motor-driven — rolls toward the player on any surface.',
      jumper:  'Waits in ambush; winds up and pounces when the player is near.',
    };
    root.querySelector('#sdEnemyHint').textContent =
      HINTS[st.lvl.circles[circSel[0].i].kind || 'passive'];
  }
  root.querySelector('#sdBallWrap').style.display = ballSel.length ? '' : 'none';
  if(ballSel.length)
    root.querySelector('#sdBallR').value = st.lvl.balls[ballSel[0].i].r;
  const pegWrap = root.querySelector('#sdPegWrap');
  pegWrap.style.display = pegSel.length ? '' : 'none';
  if(pegSel.length){
    const firstPeg = st.lvl.pegs[pegSel[0].i];
    root.querySelectorAll('#sdPegType button').forEach(b=>
      b.classList.toggle('on', pegSel.every(s=> (st.lvl.pegs[s.i].type||'apple')===b.dataset.ptype)));
    root.querySelectorAll('#sdPegBody button').forEach(b=>
      b.classList.toggle('on', pegSel.every(s=>
        (st.lvl.pegs[s.i].patrol ? 'kinematic' : 'static')===b.dataset.pbody)));
    if(!patrolFirst && firstPeg && firstPeg.patrol) patrolFirst = firstPeg.patrol;
  }
  const coinWrap = root.querySelector('#sdCoinWrap');
  coinWrap.style.display = coinSel.length ? '' : 'none';
  if(coinSel.length){
    const firstCoin = st.lvl.coins[coinSel[0].i];
    root.querySelectorAll('#sdCoinType button').forEach(b=>
      b.classList.toggle('on', coinSel.every(s=> (st.lvl.coins[s.i].type||'red')===b.dataset.ctype)));
    root.querySelectorAll('#sdCoinBody button').forEach(b=>
      b.classList.toggle('on', coinSel.every(s=>
        (st.lvl.coins[s.i].patrol ? 'kinematic' : 'static')===b.dataset.cbody)));
    if(!patrolFirst && firstCoin && firstCoin.patrol) patrolFirst = firstCoin.patrol;
  }
  const textWrap = root.querySelector('#sdTextWrap');
  textWrap.style.display = textSel.length ? '' : 'none';
  if(textSel.length){
    const firstText = st.lvl.texts[textSel[0].i];
    const body = root.querySelector('#sdTextBody');
    // don't clobber the textarea mid-typing — oninput mutates the model live
    if(document.activeElement !== body) body.value = firstText.text;
    root.querySelector('#sdTextSize').value = firstText.size || 0.7;
  }
  root.querySelector('#sdPatrolWrap').style.display = patrolFirst ? '' : 'none';
  if(patrolFirst){
    root.querySelector('#sdPatrolSpeed').value = patrolFirst.speed;
    root.querySelector('#sdPatrolLoop').checked = !!patrolFirst.loop;
  }
}

// ---------------- context menu ----------------
function showCtx(cx, cy, items){
  const m = root.querySelector('#sdCtx');
  m.innerHTML = '';
  items.forEach(it=>{
    if(it==='---'){
      const d = document.createElement('div'); d.className='div'; m.appendChild(d);
    } else {
      const el = document.createElement('div');
      el.className = 'it'; el.textContent = it.label;
      el.onclick = ()=>{ m.style.display='none'; it.action(); };
      m.appendChild(el);
    }
  });
  m.style.display = 'block';
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(cx+2, window.innerWidth - r.width - 8)+'px';
  m.style.top  = Math.min(cy, window.innerHeight - r.height - 8)+'px';
}
function contextAt(cx, cy, world){
  const handle = handleAt(world);
  const edge = !handle && edgeAt(world);
  const hit = objAt(world);
  let items = [];

  if(handle && handle.type==='vertex'){
    const pl = selectedPoly();
    items.push({label:'Remove vertex', action:()=> { removeVertex(pl, handle.i); }});
  }
  if(handle && (handle.type==='patrol' || handle.type==='pegPatrol' ||
                handle.type==='coinPatrol' || handle.type==='ballPatrol')){
    const o = handle.type==='patrol' ? selectedPoly()
            : handle.type==='ballPatrol' ? selectedBall()
            : handle.type==='pegPatrol' ? selectedPeg() : selectedCoin();
    if(o && o.patrol && o.patrol.pts.length > 1)
      items.push({label:'Remove waypoint', action:()=>{
        history.beginChange();
        o.patrol.pts.splice(handle.wp, 1);
      }});
  }
  if(handle && handle.type==='pin'){
    const o = selectedPoly() || selectedBall();
    if(o) items.push({label:'Remove spinner pin', action:()=>{
      history.beginChange();
      o.pin = null; o.motor = null; o.att = null; o.attMotor = null;
      updateProps();
    }});
  }
  if(handle && handle.type==='att'){
    const o = selectedPoly() || selectedBall();
    if(o) items.push({label:'Remove attachment arm', action:()=>{
      history.beginChange();
      o.att = null; o.attMotor = null;
      updateProps();
    }});
  }
  if(edge){
    items.push({label:'Add vertex here', action:()=>{
      history.beginChange();
      selectedPoly().verts.splice(edge.i+1, 0, {x:snap(edge.pos.x), y:snap(edge.pos.y)});
    }});
  }
  if(hit && !handle){
    if(!st.sel.some(s=>sameSel(s, hit))){ st.sel=[hit]; updateProps(); }
    if(items.length) items.push('---');
    if(hit.type==='poly'){
      items.push({label:'Duplicate', action:duplicateSelected});
      items.push({label:'Delete', action:deleteSelected});
      items.push('---');
      items.push({label:'Flip horizontal (H)', action:flipH});
      items.push({label:'Flip vertical (V)', action:flipV});
      items.push({label:'Rotate 45° (R)', action:rot45});
      items.push('---');
      for(const b of ['static','dynamic','kinematic'])
        items.push({label:`Make ${b}`, action:()=>{
          history.beginChange();
          st.sel.filter(s=>s.type==='poly').forEach(s=>{
            const pl = st.lvl.polys[s.i];
            pl.body = b;
            if(b==='kinematic' && !pl.patrol) pl.patrol = newPatrol();
          });
          updateProps();
        }});
      const hp = st.lvl.polys[hit.i];
      if(hp.body==='kinematic' && hp.patrol)
        items.push({label:'Add patrol waypoint', action:()=>{
          history.beginChange();
          const l = hp.patrol.pts[hp.patrol.pts.length-1] || {dx:0, dy:0};
          hp.patrol.pts.push({dx:l.dx+1.5, dy:l.dy});
        }});
      if(hp.body==='dynamic') pushPinItems(items, hp);
      items.push(gateItem(hp));
    } else if(hit.type==='ball'){
      items.push({label:'Duplicate', action:duplicateSelected});
      items.push({label:'Delete', action:deleteSelected});
      items.push('---');
      items.push({label:'Flip horizontal (H)', action:flipH});
      items.push({label:'Flip vertical (V)', action:flipV});
      items.push({label:'Rotate 45° (R)', action:rot45});
      items.push('---');
      for(const b of ['static','dynamic','kinematic'])
        items.push({label:`Make ${b}`, action:()=>{
          history.beginChange();
          st.sel.filter(s=>s.type==='ball').forEach(s=>{
            const bl = st.lvl.balls[s.i];
            bl.body = b;
            if(b==='kinematic' && !bl.patrol) bl.patrol = newPatrol();
          });
          updateProps();
        }});
      const hb = st.lvl.balls[hit.i];
      if(hb.body==='kinematic' && hb.patrol)
        items.push({label:'Add patrol waypoint', action:()=>{
          history.beginChange();
          const l = hb.patrol.pts[hb.patrol.pts.length-1] || {dx:0, dy:0};
          hb.patrol.pts.push({dx:l.dx+1.5, dy:l.dy});
        }});
      if(hb.body==='dynamic') pushPinItems(items, hb);
      items.push(gateItem(hb));
    } else if(hit.type==='circle'){
      items.push({label:'Duplicate', action:duplicateSelected});
      items.push({label:'Delete', action:deleteSelected});
      items.push(gateItem(st.lvl.circles[hit.i]));
    } else if(hit.type==='portal'){
      items.push({label:'Delete portal pair', action:deleteSelected});
    } else if(hit.type==='peg'){
      items.push({label:'Duplicate', action:duplicateSelected});
      const setPegs = fn => ()=>{
        history.beginChange();
        st.sel.filter(s=>s.type==='peg').forEach(s=> fn(st.lvl.pegs[s.i]));
        updateProps();
      };
      const cur = st.lvl.pegs[hit.i].type || 'apple';
      if(cur!=='apple') items.push({label:'Make apple 🍎 (falls)', action:setPegs(p=>{ p.type='apple'; })});
      if(cur!=='wood')  items.push({label:'Make wood peg 🪵 (stays)', action:setPegs(p=>{ p.type='wood'; })});
      if(cur!=='wind')  items.push({label:'Make wind apple 💨 (puffs)', action:setPegs(p=>{ p.type='wind'; })});
      items.push(st.lvl.pegs[hit.i].patrol
        ? {label:'Make static', action:setPegs(p=>{ p.patrol=null; })}
        : {label:'Make kinematic', action:setPegs(p=>{ if(!p.patrol) p.patrol=newPatrol(); })});
      if(st.lvl.pegs[hit.i].patrol)
        items.push({label:'Add patrol waypoint', action:setPegs(p=>{
          if(!p.patrol) return;
          const l = p.patrol.pts[p.patrol.pts.length-1] || {dx:0, dy:0};
          p.patrol.pts.push({dx:l.dx+1.5, dy:l.dy});
        })});
      if(hit.i>0){
        items.push({label:'Delete peg', action:deleteSelected});
        items.push({label:'Make this the start', action:()=>makeStart(hit.i)});
      }
    } else if(hit.type==='text'){
      items.push({label:'Duplicate', action:duplicateSelected});
      items.push({label:'Delete text', action:deleteSelected});
    } else if(hit.type==='coin'){
      items.push({label:'Duplicate', action:duplicateSelected});
      const setCoins = fn => ()=>{
        history.beginChange();
        st.sel.filter(s=>s.type==='coin').forEach(s=> fn(st.lvl.coins[s.i]));
        updateProps();
      };
      const cur = st.lvl.coins[hit.i].type || 'red';
      if(cur!=='red')  items.push({label:'Make red coin 🔴 (scores)', action:setCoins(c=>{ c.type='red'; })});
      if(cur!=='wind') items.push({label:'Make wind coin 🔵 (puffs)', action:setCoins(c=>{ c.type='wind'; })});
      items.push(st.lvl.coins[hit.i].patrol
        ? {label:'Make static', action:setCoins(c=>{ c.patrol=null; })}
        : {label:'Make kinematic', action:setCoins(c=>{ if(!c.patrol) c.patrol=newPatrol(); })});
      if(st.lvl.coins[hit.i].patrol)
        items.push({label:'Add patrol waypoint', action:setCoins(c=>{
          if(!c.patrol) return;
          const l = c.patrol.pts[c.patrol.pts.length-1] || {dx:0, dy:0};
          c.patrol.pts.push({dx:l.dx+1.5, dy:l.dy});
        })});
      items.push({label:'Delete coin', action:deleteSelected});
    }
  }
  if(!hit && !handle && !edge){
    items = [
      {label:'Add polygon here', action:()=>addPolyAt(world)},
      {label:'Add ball here', action:()=>addBallAt(world)},
      {label:'Add apple here', action:()=>addPegAt(world, 'apple')},
      {label:'Add wood peg here', action:()=>addPegAt(world, 'wood')},
      {label:'Add red coin here', action:()=>addCoinAt(world, 'red')},
      {label:'Add wind coin here', action:()=>addCoinAt(world, 'wind')},
      {label:'Add enemy ball here', action:()=>addCircleAt(world)},
      {label:'Add portal pair here', action:()=>addPortalAt(world)},
      ...(SlangAPI.isAdmin() ? [{label:'Add text here', action:()=>addTextAt(world)}] : []),
      '---',
      {label:'Move exit here', action:()=>{
        history.beginChange();
        st.lvl.exit = {x:snap(world.x), y:snap(world.y)};
      }},
      {label:'Move start here', action:()=>{
        history.beginChange();
        st.lvl.pegs[0].x = snap(world.x); st.lvl.pegs[0].y = snap(world.y);
      }},
    ];
  }
  if(items.length) showCtx(cx, cy, items);
}
// unlock-gate toggle for a poly/ball/circle: on = vanishes at 1 point (tune the
// threshold in the panel input); off = a normal permanent element
function gateItem(o){
  return o.cost
    ? {label:'Remove unlock gate', action:()=>{
        history.beginChange(); o.cost = null; updateProps();
      }}
    : {label:'Make unlock gate 🍎', action:()=>{
        history.beginChange(); o.cost = 1; updateProps();
      }};
}
// spinner items for a dynamic poly/ball: pin toggle, then motor toggle when pinned
function pushPinItems(items, o){
  items.push(o.pin
    ? {label:'Remove spinner pin', action:()=>{
        history.beginChange(); o.pin = null; o.motor = null; o.att = null; o.attMotor = null;
        updateProps();
      }}
    : {label:'Add spinner pin ⊙', action:()=>{
        history.beginChange(); o.pin = {...shapeCentre(o)}; updateProps();
      }});
  if(o.pin) items.push(o.motor
    ? {label:'Motor off (free spin)', action:()=>{
        history.beginChange(); o.motor = null; updateProps();
      }}
    : {label:'Motor on (driven)', action:()=>{
        history.beginChange(); o.motor = {speed:0.5}; updateProps();
      }});
  if(o.pin) items.push(o.att
    ? {label:'Remove attachment arm', action:()=>{
        history.beginChange(); o.att = null; o.attMotor = null; updateProps();
      }}
    : {label:'Add attachment arm ◎', action:()=>{
        history.beginChange(); addAtt(o); updateProps();
      }});
  if(o.pin && o.att) items.push(o.attMotor
    ? {label:'Attachment motor off (free swing)', action:()=>{
        history.beginChange(); o.attMotor = null; updateProps();
      }}
    : {label:'Attachment motor on (driven)', action:()=>{
        history.beginChange(); o.attMotor = {speed:0.5}; updateProps();
      }});
}

// ---------------- input ----------------
function objPos(s){
  if(s.type==='peg') return st.lvl.pegs[s.i];
  if(s.type==='coin') return st.lvl.coins[s.i];
  if(s.type==='text') return st.lvl.texts[s.i];
  if(s.type==='circle') return st.lvl.circles[s.i];
  if(s.type==='ball') return st.lvl.balls[s.i];
  if(s.type==='portal') return st.lvl.portals[s.i][s.end];
  if(s.type==='exit') return st.lvl.exit;
  return centroidOf(st.lvl.polys[s.i].verts);
}
// portal selections carry an `end` — two ends of one pair are distinct
const sameSel = (s, o)=> s.type===o.type && s.i===o.i && s.end===o.end;
function onDown(e){
  // A canvas click runs before the browser moves focus off a panel field, and
  // the selection it makes calls updateProps(), which rewrites every input from
  // the model — that write clears the field's dirty flag, so the blur that
  // follows fires no `change` and a half-typed value is lost. Blur first: the
  // field's `change` handler commits, and only then does the click take effect.
  const el = document.activeElement;
  if(el && (el.tagName==='INPUT' || el.tagName==='SELECT')) el.blur();
  const world = screenToWorld(e.clientX, e.clientY);
  if(e.button === 2){
    st.mode = 'rightPending';
    st.drag = {sx:e.clientX, sy:e.clientY, cx:st.cam.x, cy:st.cam.y, world, moved:false};
    return;
  }
  if(e.button !== 0) return;

  const handle = handleAt(world);
  if(handle){
    history.beginChange();
    st.mode = 'dragHandle';
    st.drag = {handle};
    canvas.classList.add('grab');
    return;
  }
  const hit = objAt(world);
  if(hit){
    const already = st.sel.some(s=>sameSel(s, hit));
    if(e.shiftKey){
      if(already) st.sel = st.sel.filter(s=>!sameSel(s, hit));
      else st.sel.push(hit);
    } else if(!already){
      st.sel = [hit];
    }
    updateProps();
    history.beginChange();
    st.mode = 'dragShape';
    st.drag = {
      startWorld: world,
      starts: st.sel.map(s=>{
        const o = shapeOf(s);   // poly/ball: snapshot the pin + arm so they ride along
        return {s, pos:{...objPos(s)},
                pin: o && o.pin ? {...o.pin} : null,
                att: o && o.att ? {...o.att} : null};
      }),
    };
    canvas.classList.add('pan');
    return;
  }
  if(!e.shiftKey) st.sel = [];
  updateProps();
  st.mode = 'box';
  st.drag = {start:world, end:world, keep:e.shiftKey ? st.sel.slice() : []};
}
function onMove(e){
  if(!active) return;
  const world = screenToWorld(e.clientX, e.clientY);
  if(st.mode === 'dragHandle'){
    if(st.drag.handle.type==='pegPatrol' || st.drag.handle.type==='coinPatrol' ||
       st.drag.handle.type==='ballPatrol'){
      const o = st.drag.handle.type==='pegPatrol' ? selectedPeg()
              : st.drag.handle.type==='ballPatrol' ? selectedBall() : selectedCoin();
      const q = o && o.patrol && o.patrol.pts[st.drag.handle.wp];
      if(!q){ st.mode='idle'; return; }
      q.dx = snap(world.x - o.x);
      q.dy = snap(world.y - o.y);
      return;
    }
    if(st.drag.handle.type==='pin' || st.drag.handle.type==='att'){
      // the pin can go anywhere — including outside the shape (that's the point)
      const o = selectedPoly() || selectedBall();
      const pt = o && (st.drag.handle.type==='pin' ? o.pin : o.att);
      if(!pt){ st.mode='idle'; return; }
      pt.x = snap(world.x);
      pt.y = snap(world.y);
      return;
    }
    const pl = selectedPoly();
    if(!pl){ st.mode='idle'; return; }
    if(st.drag.handle.type==='vertex'){
      pl.verts[st.drag.handle.i].x = snap(world.x);
      pl.verts[st.drag.handle.i].y = snap(world.y);
    } else if(st.drag.handle.type==='patrol'){
      const q = pl.patrol && pl.patrol.pts[st.drag.handle.wp];
      if(!q){ st.mode='idle'; return; }
      const c = centroidOf(pl.verts);
      q.dx = snap(world.x - c.x);
      q.dy = snap(world.y - c.y);
    }
  } else if(st.mode === 'dragShape'){
    const dx = snap(world.x - st.drag.startWorld.x);
    const dy = snap(world.y - st.drag.startWorld.y);
    for(const {s, pos, pin, att} of st.drag.starts){
      if(s.type==='peg'){
        const p = st.lvl.pegs[s.i]; if(!p) continue;
        p.x = pos.x+dx; p.y = pos.y+dy;
      } else if(s.type==='coin'){
        const c = st.lvl.coins[s.i]; if(!c) continue;
        c.x = pos.x+dx; c.y = pos.y+dy;
      } else if(s.type==='circle'){
        const c = st.lvl.circles[s.i]; if(!c) continue;
        c.x = pos.x+dx; c.y = pos.y+dy;
      } else if(s.type==='text'){
        const t = st.lvl.texts[s.i]; if(!t) continue;
        t.x = pos.x+dx; t.y = pos.y+dy;
      } else if(s.type==='ball'){
        const b = st.lvl.balls[s.i]; if(!b) continue;
        b.x = pos.x+dx; b.y = pos.y+dy;
        if(pin && b.pin){ b.pin.x = pin.x+dx; b.pin.y = pin.y+dy; }
        if(att && b.att){ b.att.x = att.x+dx; b.att.y = att.y+dy; }
      } else if(s.type==='portal'){
        const q = st.lvl.portals[s.i] && st.lvl.portals[s.i][s.end]; if(!q) continue;
        q.x = pos.x+dx; q.y = pos.y+dy;
      } else if(s.type==='exit'){
        st.lvl.exit.x = pos.x+dx; st.lvl.exit.y = pos.y+dy;
      } else {
        const pl = st.lvl.polys[s.i]; if(!pl) continue;
        const cur = centroidOf(pl.verts);
        const mx = pos.x+dx-cur.x, my = pos.y+dy-cur.y;
        pl.verts.forEach(v=>{ v.x+=mx; v.y+=my; });
        if(pin && pl.pin){ pl.pin.x = pin.x+dx; pl.pin.y = pin.y+dy; }
        if(att && pl.att){ pl.att.x = att.x+dx; pl.att.y = att.y+dy; }
      }
    }
  } else if(st.mode === 'box'){
    st.drag.end = world;
  } else if(st.mode === 'rightPending' || st.mode === 'pan'){
    const d = Math.hypot(e.clientX-st.drag.sx, e.clientY-st.drag.sy);
    if(d > 5){ st.mode = 'pan'; st.drag.moved = true; canvas.classList.add('pan'); }
    if(st.mode === 'pan'){
      st.cam.x = st.drag.cx - (e.clientX-st.drag.sx)/st.cam.scale;
      st.cam.y = st.drag.cy - (e.clientY-st.drag.sy)/st.cam.scale;
    }
  } else {
    canvas.style.cursor = handleAt(world) ? 'grab' : 'crosshair';
  }
}
function onUp(e){
  if(!active) return;
  if(st.mode === 'box' && st.drag){
    const {start, end, keep} = st.drag;
    const x0=Math.min(start.x,end.x), x1=Math.max(start.x,end.x);
    const y0=Math.min(start.y,end.y), y1=Math.max(start.y,end.y);
    const sel = keep.slice();
    const has = (t,i)=> sel.some(s=>s.type===t && s.i===i);
    st.lvl.polys.forEach((pl,i)=>{
      if(!has('poly',i) && pl.verts.some(v=>v.x>=x0&&v.x<=x1&&v.y>=y0&&v.y<=y1))
        sel.push({type:'poly', i});
    });
    st.lvl.pegs.forEach((p,i)=>{
      if(!has('peg',i) && p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1) sel.push({type:'peg', i});
    });
    (st.lvl.coins||[]).forEach((c,i)=>{
      if(!has('coin',i) && c.x>=x0&&c.x<=x1&&c.y>=y0&&c.y<=y1) sel.push({type:'coin', i});
    });
    (st.lvl.circles||[]).forEach((c,i)=>{
      if(!has('circle',i) && c.x>=x0&&c.x<=x1&&c.y>=y0&&c.y<=y1) sel.push({type:'circle', i});
    });
    (st.lvl.balls||[]).forEach((b,i)=>{
      if(!has('ball',i) && b.x>=x0&&b.x<=x1&&b.y>=y0&&b.y<=y1) sel.push({type:'ball', i});
    });
    (st.lvl.texts||[]).forEach((t,i)=>{
      if(!has('text',i) && t.x>=x0&&t.x<=x1&&t.y>=y0&&t.y<=y1) sel.push({type:'text', i});
    });
    st.sel = sel;
    updateProps();
  } else if(st.mode === 'rightPending' && st.drag && !st.drag.moved){
    contextAt(e.clientX, e.clientY, st.drag.world);
  } else if(st.mode === 'dragHandle' || st.mode === 'dragShape'){
    saveDraft();
  }
  st.mode = 'idle';
  st.drag = null;
  canvas.classList.remove('pan','grab');
}
function onDbl(e){
  const world = screenToWorld(e.clientX, e.clientY);
  const handle = handleAt(world);
  if(handle && handle.type==='vertex'){
    removeVertex(selectedPoly(), handle.i);
    return;
  }
  const edge = edgeAt(world);
  if(edge){
    history.beginChange();
    selectedPoly().verts.splice(edge.i+1, 0, {x:snap(edge.pos.x), y:snap(edge.pos.y)});
  }
}
function onWheel(e){
  if(!active) return;
  e.preventDefault();
  const before = screenToWorld(e.clientX, e.clientY);
  st.cam.scale = clampf(st.cam.scale * (e.deltaY>0 ? 0.9 : 1.1), 8, 160);
  const after = screenToWorld(e.clientX, e.clientY);
  st.cam.x -= after.x - before.x;
  st.cam.y -= after.y - before.y;
}
function onKeyDown(e){
  if(!active) return;
  // let the field own every key while typing — TEXTAREA (the label editor)
  // included, or shortcuts like h/r/Backspace would fire mid-word
  const tag = e.target.tagName;
  if(tag==='INPUT' || tag==='SELECT' || tag==='TEXTAREA' || e.target.isContentEditable) return;
  const k = e.key.toLowerCase();
  st.keys[k] = true;
  if((e.ctrlKey||e.metaKey) && k==='z'){ e.preventDefault(); e.shiftKey ? history.redo() : history.undo(); updateProps(); return; }
  if((e.ctrlKey||e.metaKey) && k==='y'){ e.preventDefault(); history.redo(); updateProps(); return; }
  if((e.ctrlKey||e.metaKey) && k==='d'){ e.preventDefault(); duplicateSelected(); return; }
  if(e.key==='Delete' || e.key==='Backspace'){ e.preventDefault(); deleteSelected(); }
  if(k==='h'){ e.preventDefault(); flipH(); }
  if(k==='v' && !(e.ctrlKey||e.metaKey)){ e.preventDefault(); flipV(); }
  if(k==='r'){ e.preventDefault(); rot45(); }
  if(e.key==='Escape'){ st.sel=[]; updateProps(); }
}

// ---------------- rendering ----------------
function drawPolyShape(pl, alpha){
  const sc = st.cam.scale;
  ctx.globalAlpha = alpha;
  // path + texture in shape-local space (origin at the bounds corner), seeded
  // by size only — dragging the shape must not reshuffle its pattern
  let x0=1e9, y0=1e9, x1=-1e9, y1=-1e9;
  for(const v of pl.verts){
    x0=Math.min(x0,v.x); y0=Math.min(y0,v.y);
    x1=Math.max(x1,v.x); y1=Math.max(y1,v.y);
  }
  const path = new Path2D();
  pl.verts.forEach((v,i)=>{
    const X = (v.x-x0)*sc, Y = (v.y-y0)*sc;
    i ? path.lineTo(X, Y) : path.moveTo(X, Y);
  });
  path.closePath();
  ctx.save();
  ctx.translate(x0*sc, y0*sc);
  paintMaterial(ctx, pl.mat, path, {x0:0, y0:0, x1:(x1-x0)*sc, y1:(y1-y0)*sc}, sc,
                {seed: (x1-x0)*57.3 + (y1-y0)*91.7});
  ctx.restore();
  if(pl.mat==='thorns'){
    const c = centroidOf(pl.verts);
    drawSpikeFringe(ctx, pl.verts.map(v=>({x:v.x*sc, y:v.y*sc})), c.x*sc, c.y*sc, sc);
  }
  ctx.globalAlpha = 1;
}
function draw(now){
  const vw = window.innerWidth, vh = window.innerHeight;
  const sc = st.cam.scale;
  const L = st.lvl;

  // backdrop — live biome sky so designers see the mood while building
  const camLeft = st.cam.x - vw/(2*sc), camTop2 = st.cam.y - vh/(2*sc);
  Tree.drawSky(ctx, {w:vw, h:vh, camX:camLeft, camY:camTop2, S:sc,
                     groundY:L.h, biome:L.biome, t:now});

  ctx.save();
  ctx.translate(vw/2 - st.cam.x*sc, vh/2 - st.cam.y*sc);

  // dim the outside of the level, grid inside
  ctx.fillStyle = 'rgba(255,255,255,.03)';
  ctx.fillRect(0, 0, L.w*sc, L.h*sc);
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for(let gx=0; gx<=L.w; gx+=1){ ctx.moveTo(gx*sc, 0); ctx.lineTo(gx*sc, L.h*sc); }
  for(let gy=0; gy<=L.h; gy+=1){ ctx.moveTo(0, gy*sc); ctx.lineTo(L.w*sc, gy*sc); }
  ctx.stroke();

  // biome structures + ground (patrolling pegs float free, no branch)
  const trunks = trunksFor(L.w);
  Tree.draw(ctx, {camX:camLeft, camY:camTop2, viewW:vw/sc, viewH:vh/sc,
                  groundY:L.h, trunks, S:sc, biome:L.biome, t:now,
                  branches: L.pegs.filter(p=>!p.patrol).map(p=>Tree.makeBranch(p, trunks))});

  // bounds
  ctx.setLineDash([8,6]);
  ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, L.w*sc, L.h*sc);
  ctx.setLineDash([]);

  // patrol path through every waypoint (dashed), diamond handle per point;
  // loops close back to the rest pose
  const drawPatrolPath = (ox, oy, pat)=>{
    const pts = pat.pts || [];
    if(!pts.length) return;
    ctx.setLineDash([5,5]);
    ctx.strokeStyle = 'rgba(255,215,120,.7)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ox*sc, oy*sc);
    for(const q of pts) ctx.lineTo((ox+q.dx)*sc, (oy+q.dy)*sc);
    if(pat.loop && pts.length > 1) ctx.lineTo(ox*sc, oy*sc);
    ctx.stroke();
    ctx.setLineDash([]);
    for(const q of pts){
      ctx.save();
      ctx.translate((ox+q.dx)*sc, (oy+q.dy)*sc); ctx.rotate(Math.PI/4);
      ctx.fillStyle = '#ffd778';
      ctx.fillRect(-5,-5,10,10);
      ctx.restore();
    }
  };

  // tutorial labels — same flat look as in-game (behind the playable stuff);
  // the measured width is cached on the label (world units) for hit testing
  (L.texts||[]).forEach((t)=>{
    const size = t.size||0.7;
    ctx.font = `600 ${size*sc}px system-ui,sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    const lines = String(t.text||'').split('\n');
    let w = 0;
    lines.forEach((ln, i)=>{
      w = Math.max(w, ctx.measureText(ln).width);
      ctx.fillText(ln, t.x*sc, (t.y + i*size*1.3)*sc);
    });
    t._w = w/sc;
  });

  // polygons
  L.polys.forEach((pl)=>{
    drawPolyShape(pl, 1);
    const c = centroidOf(pl.verts);
    if(pl.body==='kinematic' && pl.patrol){
      drawPatrolPath(c.x, c.y, pl.patrol);
      // ghost at the last waypoint
      const lq = pl.patrol.pts[pl.patrol.pts.length-1];
      if(lq){
        ctx.save();
        ctx.translate(lq.dx*sc, lq.dy*sc);
        drawPolyShape(pl, 0.18);
        ctx.restore();
      }
    }
    if(pl.body!=='static'){
      ctx.fillStyle = pl.body==='dynamic' ? 'rgba(255,170,80,.9)' : 'rgba(255,215,120,.9)';
      ctx.font = `${Math.max(9, sc*0.22)}px ui-monospace,monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(pl.body==='dynamic' ? 'DYN' : 'KIN',
                   c.x*sc, c.y*sc + sc*0.08);
    }
  });

  // material balls — the polygons' round siblings
  (L.balls||[]).forEach((b)=>{
    drawMaterialBall(ctx, b.x*sc, b.y*sc, b.r*sc, b.mat, {S:sc});
    if(b.body==='kinematic' && b.patrol){
      drawPatrolPath(b.x, b.y, b.patrol);
      const lq = b.patrol.pts[b.patrol.pts.length-1];
      if(lq){
        ctx.globalAlpha = 0.18;
        drawMaterialBall(ctx, (b.x+lq.dx)*sc, (b.y+lq.dy)*sc, b.r*sc, b.mat, {S:sc});
        ctx.globalAlpha = 1;
      }
    }
    if(b.body!=='static'){
      ctx.fillStyle = b.body==='dynamic' ? 'rgba(255,170,80,.9)' : 'rgba(255,215,120,.9)';
      ctx.font = `${Math.max(9, sc*0.22)}px ui-monospace,monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(b.body==='dynamic' ? 'DYN' : 'KIN', b.x*sc, b.y*sc + sc*0.08);
    }
  });

  // spinner pins on dynamic shapes: strut + axle (+ motor gear), same art as
  // in-game so what you place is what you get
  const allShapes = [...L.polys.map(pl=>({o:pl, c:centroidOf(pl.verts)})),
                     ...(L.balls||[]).map(b=>({o:b, c:{x:b.x, y:b.y}}))];
  for(const {o, c} of allShapes){
    if(o.body!=='dynamic' || !o.pin) continue;
    if(o.att){
      // arm rig: pivot strut pin→◎, then the attachment axle bracketed on the shape
      drawPinJoint(ctx, o.pin.x*sc, o.pin.y*sc, o.att.x*sc, o.att.y*sc, sc,
                   {motor: !!(o.motor && o.motor.speed), spin: now*0.002*Math.sign(o.motor?.speed||0)});
      drawPinJoint(ctx, o.att.x*sc, o.att.y*sc, c.x*sc, c.y*sc, sc,
                   {motor: !!(o.attMotor && o.attMotor.speed), spin: now*0.002*Math.sign(o.attMotor?.speed||0)});
    } else {
      drawPinJoint(ctx, o.pin.x*sc, o.pin.y*sc, c.x*sc, c.y*sc, sc,
                   {motor: !!(o.motor && o.motor.speed), spin: now*0.002*Math.sign(o.motor?.speed||0)});
    }
  }

  // enemy balls — drawn as their kind so the level reads at a glance
  (L.circles||[]).forEach((c)=>{
    drawEnemyBall(ctx, c.x*sc, c.y*sc, c.r*sc, {kind:c.kind, t:now*0.06});
  });

  // unlock-gate badges — same art as in-game, at each gated element's centre
  const badge = (x, y, n)=> drawGateBadge(ctx, x*sc, y*sc, Math.max(sc*0.2, 8), n);
  L.polys.forEach(pl=>{
    if(pl.cost){ const c = centroidOf(pl.verts); badge(c.x, c.y, pl.cost); }
  });
  (L.balls||[]).forEach(b=>{ if(b.cost) badge(b.x, b.y, b.cost); });
  // enemy balls have a face — the badge floats above it, same as in-game
  (L.circles||[]).forEach(c=>{ if(c.cost) badge(c.x, c.y - c.r - 0.4, c.cost); });

  // portal pairs — matching rings + a faint link line so pairing is obvious
  (L.portals||[]).forEach((pr, i)=>{
    const col = PORTAL_COLS[i%PORTAL_COLS.length];
    ctx.setLineDash([3,7]);
    ctx.strokeStyle = col; ctx.globalAlpha = 0.35; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(pr.a.x*sc, pr.a.y*sc); ctx.lineTo(pr.b.x*sc, pr.b.y*sc); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    for(const end of [pr.a, pr.b])
      drawPortalRing(ctx, end.x*sc, end.y*sc, 0.55*sc, col, now*0.002);
  });

  // exit: round burrow door — shared with the game runtime (art.js) so the two
  // never drift. Static in the editor (open=0); the beacon breathes off `now`.
  drawDoor(ctx, L.exit.x*sc, L.exit.y*sc, 0.7*sc, now*0.06, 0);

  // pegs (apples + wood stubs)
  const drawPegSprite = (x, y, p)=>{
    if(p.type==='wood') drawWoodPeg(ctx, x, y, 0.18*sc);
    else if(p.type==='wind') drawWindApple(ctx, x, y, 0.2*sc);
    else drawAppleSprite(ctx, x, y, 0.2*sc);
  };
  L.pegs.forEach((p,i)=>{
    drawPegSprite(p.x*sc, p.y*sc, p);
    if(p.patrol){
      drawPatrolPath(p.x, p.y, p.patrol);
      const lq = p.patrol.pts[p.patrol.pts.length-1];
      if(lq){
        ctx.globalAlpha = 0.25;
        drawPegSprite((p.x+lq.dx)*sc, (p.y+lq.dy)*sc, p);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = 'rgba(255,215,120,.9)';
      ctx.font = `${Math.max(9, sc*0.22)}px ui-monospace,monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('KIN', p.x*sc, (p.y+0.55)*sc);
    }
    if(i===0){
      ctx.strokeStyle = 'rgba(142,240,160,.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x*sc, p.y*sc, 0.34*sc, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(142,240,160,.9)';
      ctx.font = `${Math.max(9, sc*0.2)}px system-ui,sans-serif`; ctx.textAlign = 'center';
      ctx.fillText('START', p.x*sc, (p.y-0.5)*sc);
    }
  });

  // coins — spin in the editor too so they read the same as in play
  const drawCoinSprite = (x, y, c)=>{
    const fn = c.type==='wind' ? drawWindCoin : drawCoin;
    fn(ctx, x, y, 0.17*sc, {spin: now*0.003 + c.x});
  };
  (L.coins||[]).forEach((c)=>{
    drawCoinSprite(c.x*sc, c.y*sc, c);
    if(c.patrol){
      drawPatrolPath(c.x, c.y, c.patrol);
      const lq = c.patrol.pts[c.patrol.pts.length-1];
      if(lq){
        ctx.globalAlpha = 0.25;
        drawCoinSprite((c.x+lq.dx)*sc, (c.y+lq.dy)*sc, c);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = 'rgba(255,215,120,.9)';
      ctx.font = `${Math.max(9, sc*0.22)}px ui-monospace,monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('KIN', c.x*sc, (c.y+0.5)*sc);
    }
  });

  // selection
  ctx.setLineDash([4,4]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
  for(const s of st.sel){
    if(s.type==='poly' && st.lvl.polys[s.i]){
      const pl = st.lvl.polys[s.i];
      ctx.beginPath();
      pl.verts.forEach((v,i)=> ctx[i?'lineTo':'moveTo'](v.x*sc, v.y*sc));
      ctx.closePath(); ctx.stroke();
    } else if(s.type==='peg' && st.lvl.pegs[s.i]){
      const p = st.lvl.pegs[s.i];
      ctx.beginPath(); ctx.arc(p.x*sc, p.y*sc, 0.45*sc, 0, TAU); ctx.stroke();
    } else if(s.type==='coin' && st.lvl.coins[s.i]){
      const c = st.lvl.coins[s.i];
      ctx.beginPath(); ctx.arc(c.x*sc, c.y*sc, 0.35*sc, 0, TAU); ctx.stroke();
    } else if(s.type==='circle' && st.lvl.circles[s.i]){
      const c = st.lvl.circles[s.i];
      ctx.beginPath(); ctx.arc(c.x*sc, c.y*sc, (c.r+0.15)*sc, 0, TAU); ctx.stroke();
      if(c.kind==='jumper'){
        // the pounce trigger range, so ambushes can be placed deliberately
        ctx.save();
        ctx.strokeStyle = 'rgba(255,176,102,.5)';
        ctx.beginPath(); ctx.arc(c.x*sc, c.y*sc, ENEMY.jumpRange*sc, 0, TAU); ctx.stroke();
        ctx.restore();
      }
    } else if(s.type==='ball' && st.lvl.balls[s.i]){
      const b = st.lvl.balls[s.i];
      ctx.beginPath(); ctx.arc(b.x*sc, b.y*sc, (b.r+0.15)*sc, 0, TAU); ctx.stroke();
    } else if(s.type==='portal' && st.lvl.portals[s.i]){
      const q = st.lvl.portals[s.i][s.end];
      ctx.beginPath(); ctx.arc(q.x*sc, q.y*sc, 0.7*sc, 0, TAU); ctx.stroke();
    } else if(s.type==='exit'){
      ctx.beginPath(); ctx.arc(L.exit.x*sc, L.exit.y*sc, 0.85*sc, 0, TAU); ctx.stroke();
    } else if(s.type==='text' && st.lvl.texts[s.i]){
      const t = st.lvl.texts[s.i], size = t.size||0.7;
      const lines = String(t.text||'').split('\n').length;
      const hw = Math.max((t._w||0)/2 + 0.2, 0.6);
      ctx.strokeRect((t.x-hw)*sc, (t.y-size)*sc, hw*2*sc, (size*(lines*1.3+0.4))*sc);
    }
  }
  ctx.setLineDash([]);

  // vertex handles on single selected polygon
  const selPl = selectedPoly();
  if(selPl){
    for(const v of selPl.verts){
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#101827'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.rect(v.x*sc-4.5, v.y*sc-4.5, 9, 9);
      ctx.fill(); ctx.stroke();
    }
  }

  // pin handle ring on the selected shape, so the axle reads as draggable
  {
    const o = selPl || selectedBall();
    if(o && o.body==='dynamic' && o.pin){
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.setLineDash([3,3]);
      ctx.beginPath(); ctx.arc(o.pin.x*sc, o.pin.y*sc, Math.max(7, sc*0.24), 0, TAU); ctx.stroke();
      if(o.att){
        ctx.beginPath(); ctx.arc(o.att.x*sc, o.att.y*sc, Math.max(7, sc*0.24), 0, TAU); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  // box select
  if(st.mode==='box' && st.drag){
    const {start, end} = st.drag;
    ctx.fillStyle = 'rgba(120,180,255,.08)';
    ctx.strokeStyle = 'rgba(120,180,255,.6)'; ctx.lineWidth = 1;
    const x = Math.min(start.x,end.x)*sc, y = Math.min(start.y,end.y)*sc;
    const w = Math.abs(end.x-start.x)*sc, h = Math.abs(end.y-start.y)*sc;
    ctx.fillRect(x,y,w,h); ctx.strokeRect(x,y,w,h);
  }

  ctx.restore();

  // footer status
  ctx.fillStyle = 'rgba(170,182,212,.6)';
  ctx.font = '12px system-ui,sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(
    `${L.name} — ${L.w}×${L.h} m · 🍎 ${L.pegs.length}${(L.coins||[]).length?` · 🪙 ${L.coins.length}`:''} · ${L.polys.length + (L.balls||[]).length} shapes · zoom ${st.cam.scale.toFixed(0)} px/m`,
    12, vh-12);
}

function loop(now){
  if(!active) return;
  // WASD pan — constant on-screen speed regardless of zoom
  const sp = 14/st.cam.scale;
  if(st.keys['w']) st.cam.y -= sp;
  if(st.keys['s']) st.cam.y += sp;
  if(st.keys['a']) st.cam.x -= sp;
  if(st.keys['d']) st.cam.x += sp;
  draw(now);
  rafId = requestAnimationFrame(loop);
}

// ---------------- lifecycle ----------------
function hide(){
  active = false;
  cancelAnimationFrame(rafId);
  if(root) root.style.display = 'none';
  document.body.classList.remove('designing');
  saveDraft();
}
function open(o){
  opts = o;
  if(!built) buildDOM();
  // Always resume the working draft. On a cold start (no in-memory st.lvl) fall
  // back to the localStorage draft, then to a blank level. We never load some
  // other level here — that only happens when the user picks one from the
  // importer or starts a New level, so opening the editor can't clobber work.
  if(!st.lvl){
    st.lvl = loadDraft() || defaultLevel();
    syncInputs(); fitCamera();
  } else {
    syncInputs();
  }
  updateProps();
  updatePublishBtn();
  // the text tool is admin-only: anyone else's save would lose the labels
  // server-side anyway, so don't offer the trap (existing labels in an
  // imported level stay selectable/editable regardless)
  root.querySelector('#sdAddText').style.display = SlangAPI.isAdmin() ? '' : 'none';
  root.style.display = 'block';
  document.body.classList.add('designing');
  active = true;
  resize();
  rafId = requestAnimationFrame(loop);
}

// renameDraft: a level can also be named from the win screen (at the moment you
// publish it). If the editor is holding that same level as its draft, it has to
// learn the new name too — the name is the level's key, so a stale draft would
// save a second copy under the old one.
function renameDraft(from, to){
  if(!st.lvl || st.lvl.name !== from) return;
  st.lvl.name = to;
  refreshName();
  saveDraft();
}

return { open, close: hide, isActive: ()=>active, renameDraft };
})();
