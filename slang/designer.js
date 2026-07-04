// designer.js — rich desktop level designer (marble-run style).
// Fullscreen overlay with its own canvas, side menu, and context menu.
// Polygons carry a MATERIAL (physics + look, from art.js) and a BODY type:
// static, dynamic (falls, pushable), or kinematic (patrols between two points).
//
// window.Designer.open(opts) with:
//   getCurrent()        → level def currently being played (to remix), or null
//   store.list()        → saved custom levels
//   store.save(lvl)     → persist, returns saved name
//   store.remove(name)  → delete a saved level
//   onTest(lvl)         → play this (unsaved) level now
//   onExit()            → user closed the designer
(function(){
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
let root, canvas, ctx, propBox, savedSel, nameInp, wInp, hInp, snapChk, biomeSel;
const st = {
  lvl: null,
  cam: {x:9.6, y:12, scale:42},
  sel: [],                       // [{type:'poly'|'peg'|'exit', i}]
  snapOn: true, snapSize: 0.2,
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
  return {name:'My level', w:19.2, h:24, biome:'orchard',
    pegs:[{x:3,y:20}], exit:{x:16,y:5},
    polys:[rectPoly(9.6, 15, 3, 0.4, 'wood')]};
}
// accept a game-format level (incl. legacy rect blocks) or an editor level
function normalize(def){
  const w = def.w || 19.2, h = def.h || 24;
  const lvl = {
    name: def.name || 'My level', w, h,
    biome: BIOMES[def.biome] ? def.biome : 'orchard',
    pegs: (def.pegs && def.pegs.length ? def.pegs : [{x:3, y:h-4}]).map(p=>({
      x:p.x, y:p.y, type: (p.type==='wood' || p.type==='wind') ? p.type : 'apple',
      patrol: p.patrol ? {...p.patrol} : null,
    })),
    exit: def.exit ? {x:def.exit.x, y:def.exit.y} : {x:w-3, y:5},
    polys: (def.polys||[]).map(pl=>({
      verts: pl.verts.map(v=>({x:v.x, y:v.y})),
      mat: pl.mat||'stone', body: pl.body||'static',
      patrol: pl.patrol ? {...pl.patrol} : null,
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
const CSS = `
#slingDesigner{position:fixed;inset:0;z-index:100;background:#101827;
  font-family:system-ui,Segoe UI,Roboto,sans-serif;color:#cdd6e4}
#slingDesigner canvas{display:block;cursor:crosshair}
#slingDesigner canvas.pan{cursor:move}
#slingDesigner canvas.grab{cursor:grabbing}
#sdInfo{position:absolute;top:10px;left:12px;font-size:12px;opacity:.45;pointer-events:none;
  max-width:calc(100% - 340px)}
#sdMenu{position:absolute;top:10px;right:10px;width:250px;max-height:calc(100vh - 20px);
  overflow-y:auto;background:rgba(16,22,36,.96);border:1px solid #2a3a5c;border-radius:10px;
  padding:12px 14px;font-size:12.5px}
#sdMenu h3{margin:0 0 8px;font-size:14px;display:flex;justify-content:space-between;align-items:center}
#sdMenu .sec{border-top:1px solid #223052;margin-top:10px;padding-top:10px}
#sdMenu button{width:100%;margin:3px 0;padding:7px 8px;background:#24314a;color:#cdd6e4;
  border:1px solid #38496b;border-radius:7px;cursor:pointer;font-size:12.5px;font-family:inherit}
#sdMenu button:hover{background:#2f3f5e}
#sdMenu button.primary{background:#1d4230;border-color:#4fbf7f;color:#8ef0a0}
#sdMenu button.primary:hover{background:#255a3f}
#sdMenu button.half{width:calc(50% - 3px)}
#sdMenu .duo{display:flex;gap:6px}
#sdMenu input,#sdMenu select{width:100%;box-sizing:border-box;padding:6px;background:#1a2438;
  border:1px solid #38496b;color:#cdd6e4;border-radius:6px;font-size:12.5px;font-family:inherit}
#sdMenu label{display:block;font-size:11px;opacity:.6;margin:7px 0 3px}
#sdMenu .chk{display:flex;gap:7px;align-items:center;font-size:12.5px;opacity:.9;margin-top:8px}
#sdMenu .chk input{width:auto}
#sdMats{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:4px}
#sdMats button{margin:0;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.7);border-width:2px}
#sdMats button.on{outline:2px solid #fff}
#sdBody,#sdPegType,#sdPegBody{display:flex;gap:5px;margin-top:4px}
#sdBody button,#sdPegType button,#sdPegBody button{margin:0;padding:6px 4px;font-size:11.5px}
#sdBody button.on,#sdPegType button.on,#sdPegBody button.on{background:#1d4230;border-color:#4fbf7f;color:#8ef0a0}
#sdCtx{position:fixed;display:none;z-index:120;min-width:170px;background:rgba(16,22,36,.98);
  border:1px solid #2a3a5c;border-radius:8px;padding:4px 0;font-size:12.5px}
#sdCtx .it{padding:7px 14px;cursor:pointer}
#sdCtx .it:hover{background:rgba(120,180,255,.12)}
#sdCtx .div{height:1px;background:#223052;margin:4px 0}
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
      <h3>✏️ Level Designer <button id="sdExit" style="width:auto;padding:4px 10px">✕</button></h3>
      <button id="sdTest" class="primary">▶ Test level</button>
      <label>Level name</label>
      <input id="sdName" maxlength="30">
      <button id="sdSave">💾 Save</button>
      <div class="duo">
        <span style="flex:1"><label>Width (m)</label><input id="sdW" type="number" min="9.6" max="96" step="0.1"></span>
        <span style="flex:1"><label>Height (m)</label><input id="sdH" type="number" min="16" max="96" step="0.1"></span>
      </div>
      <label>Biome (style only)</label>
      <select id="sdBiome"></select>
      <div class="chk"><input type="checkbox" id="sdSnap" checked><span>Grid snap (0.2 m)</span></div>
      <div class="sec">
        <label style="margin-top:0">Create</label>
        <div class="duo">
          <button id="sdAddPoly" class="half">▰ Polygon</button>
          <button id="sdAddApple" class="half">🍎 Apple</button>
        </div>
        <div class="duo">
          <button id="sdAddWood" class="half">🪵 Wood peg</button>
          <button id="sdAddWind" class="half">💨 Wind apple</button>
        </div>
      </div>
      <div class="sec">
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
        <div id="sdPegWrap" style="display:none">
          <label>Peg type</label>
          <div id="sdPegType">
            <button data-ptype="apple">🍎 Apple</button>
            <button data-ptype="wood">🪵 Wood</button>
            <button data-ptype="wind">💨 Wind</button>
          </div>
          <label>Motion</label>
          <div id="sdPegBody">
            <button data-pbody="static">Static</button>
            <button data-pbody="kinematic">Kinematic</button>
          </div>
        </div>
        <div id="sdPatrolWrap" style="display:none">
          <label>Patrol speed (m/s) — drag the ◆ handle to set the path</label>
          <input id="sdPatrolSpeed" type="number" min="0.2" max="12" step="0.1">
        </div>
      </div>
      <div class="sec">
        <label style="margin-top:0">Saved levels</label>
        <select id="sdSaved"><option value="">— choose —</option></select>
        <div class="duo" style="margin-top:4px">
          <button id="sdLoad" class="half">Load</button>
          <button id="sdDelete" class="half">🗑 Delete</button>
        </div>
        <button id="sdImport">⤓ Load playing level</button>
        <button id="sdNew">✚ New level</button>
      </div>
    </div>
    <div id="sdCtx"></div>`;
  document.body.appendChild(root);

  canvas = root.querySelector('#sdCanvas');
  ctx = canvas.getContext('2d');
  propBox = root.querySelector('#sdProps');
  savedSel = root.querySelector('#sdSaved');
  nameInp = root.querySelector('#sdName');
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
      const polySel = st.sel.filter(s=>s.type==='poly');
      if(polySel.length){
        history.beginChange();
        polySel.forEach(s=> st.lvl.polys[s.i].mat = k);
      }
    };
    mats.appendChild(b);
  }

  // body type buttons
  root.querySelectorAll('#sdBody button').forEach(b=>{
    b.onclick = ()=>{
      const body = b.dataset.body;
      const polySel = st.sel.filter(s=>s.type==='poly');
      if(!polySel.length) return;
      history.beginChange();
      polySel.forEach(s=>{
        const pl = st.lvl.polys[s.i];
        pl.body = body;
        if(body==='kinematic' && !pl.patrol) pl.patrol = {dx:3, dy:0, speed:2};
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
        if(b.dataset.pbody==='kinematic'){ if(!p.patrol) p.patrol = {dx:3, dy:0, speed:2}; }
        else p.patrol = null;
      });
      updateProps();
    };
  });
  root.querySelector('#sdPatrolSpeed').onchange = (e)=>{
    const v = clampf(parseFloat(e.target.value)||2, 0.2, 12);
    e.target.value = v;
    history.beginChange();
    st.sel.forEach(s=>{
      const o = s.type==='poly' ? st.lvl.polys[s.i] : s.type==='peg' ? st.lvl.pegs[s.i] : null;
      if(o && o.patrol) o.patrol.speed = v;
    });
  };

  // level props
  nameInp.oninput = ()=>{ st.lvl.name = nameInp.value; };
  wInp.onchange = ()=>{ history.beginChange(); st.lvl.w = clampf(parseFloat(wInp.value)||9.6, 9.6, 96); wInp.value = st.lvl.w; };
  hInp.onchange = ()=>{ history.beginChange(); st.lvl.h = clampf(parseFloat(hInp.value)||16, 16, 96); hInp.value = st.lvl.h; };
  snapChk.onchange = ()=>{ st.snapOn = snapChk.checked; };

  // actions
  root.querySelector('#sdAddPoly').onclick = ()=> addPolyAt(null);
  root.querySelector('#sdAddApple').onclick = ()=> addPegAt(null, 'apple');
  root.querySelector('#sdAddWood').onclick = ()=> addPegAt(null, 'wood');
  root.querySelector('#sdAddWind').onclick = ()=> addPegAt(null, 'wind');
  root.querySelector('#sdExit').onclick = ()=>{ hide(); opts.onExit && opts.onExit(); };
  root.querySelector('#sdTest').onclick = ()=>{
    saveDraft();
    hide();
    opts.onTest(deep(st.lvl));
  };
  root.querySelector('#sdSave').onclick = ()=>{
    st.lvl.name = nameInp.value;
    const name = opts.store.save(deep(st.lvl));
    st.lvl.name = name; nameInp.value = name;
    refreshSaved();
    const b = root.querySelector('#sdSave'), o = b.textContent;
    b.textContent = 'Saved ✓'; setTimeout(()=>b.textContent = o, 900);
    saveDraft();
  };
  root.querySelector('#sdLoad').onclick = ()=>{
    if(savedSel.value==='') return;
    const L = opts.store.list()[+savedSel.value];
    if(!L) return;
    loadLevel(normalize(deep(L)));
  };
  root.querySelector('#sdDelete').onclick = ()=>{
    if(savedSel.value==='') return;
    const L = opts.store.list()[+savedSel.value];
    if(L && confirm(`Delete "${L.name}"?`)){
      opts.store.remove(L.name);
      refreshSaved();
    }
  };
  root.querySelector('#sdImport').onclick = ()=>{
    const cur = opts.getCurrent && opts.getCurrent();
    if(cur) loadLevel(normalize(deep(cur)));
  };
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
  nameInp.value = st.lvl.name;
  wInp.value = st.lvl.w;
  hInp.value = st.lvl.h;
  biomeSel.value = BIOMES[st.lvl.biome] ? st.lvl.biome : 'orchard';
}
function refreshSaved(){
  savedSel.innerHTML = '<option value="">— choose —</option>';
  opts.store.list().forEach((L,i)=>{
    const o = document.createElement('option');
    o.value = i; o.textContent = L.name;
    savedSel.appendChild(o);
  });
}
function loadLevel(lvl){
  st.lvl = lvl;
  st.sel = [];
  history.clear();
  syncInputs(); updateProps(); fitCamera();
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
  if(Math.hypot(p.x-st.lvl.exit.x, p.y-st.lvl.exit.y) < 0.8) return {type:'exit', i:0};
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
function handleAt(p){
  const r = hitRadius();
  const pl = selectedPoly();
  if(pl){
    if(pl.body==='kinematic' && pl.patrol){
      const c = centroidOf(pl.verts);
      if(Math.hypot(p.x-(c.x+pl.patrol.dx), p.y-(c.y+pl.patrol.dy)) < r*1.3)
        return {type:'patrol'};
    }
    for(let i=0;i<pl.verts.length;i++)
      if(Math.hypot(p.x-pl.verts[i].x, p.y-pl.verts[i].y) < r) return {type:'vertex', i};
    return null;
  }
  const pg = selectedPeg();
  if(pg && pg.patrol &&
     Math.hypot(p.x-(pg.x+pg.patrol.dx), p.y-(pg.y+pg.patrol.dy)) < r*1.3)
    return {type:'pegPatrol'};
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
function deleteSelected(){
  if(!st.sel.length) return;
  history.beginChange();
  const polyIdx = st.sel.filter(s=>s.type==='poly').map(s=>s.i).sort((a,b)=>b-a);
  const pegIdx  = st.sel.filter(s=>s.type==='peg' && s.i>0).map(s=>s.i).sort((a,b)=>b-a);
  polyIdx.forEach(i=> st.lvl.polys.splice(i,1));
  pegIdx.forEach(i=> st.lvl.pegs.splice(i,1));
  st.sel = [];
  updateProps();
}
function duplicateSelected(){
  const polySel = st.sel.filter(s=>s.type==='poly');
  const pegSel = st.sel.filter(s=>s.type==='peg');
  if(!polySel.length && !pegSel.length) return;
  history.beginChange();
  const newSel = [];
  polySel.forEach(s=>{
    const pl = deep(st.lvl.polys[s.i]);
    pl.verts.forEach(v=>{ v.x+=1; v.y+=1; });
    st.lvl.polys.push(pl);
    newSel.push({type:'poly', i:st.lvl.polys.length-1});
  });
  pegSel.forEach(s=>{
    const p = st.lvl.pegs[s.i];
    st.lvl.pegs.push({x:p.x+1, y:p.y+1, type:p.type, patrol:p.patrol ? {...p.patrol} : null});
    newSel.push({type:'peg', i:st.lvl.pegs.length-1});
  });
  st.sel = newSel;
  updateProps();
}
function transformSelectedPolys(fn){
  const polySel = st.sel.filter(s=>s.type==='poly');
  if(!polySel.length) return;
  history.beginChange();
  // one shared pivot (bounding-box centre of the whole selection) so a
  // multi-select flips/rotates as a group, not each piece in place
  let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
  polySel.forEach(s=> st.lvl.polys[s.i].verts.forEach(v=>{
    minX=Math.min(minX,v.x); maxX=Math.max(maxX,v.x);
    minY=Math.min(minY,v.y); maxY=Math.max(maxY,v.y);
  }));
  const c = {x:(minX+maxX)/2, y:(minY+maxY)/2};
  polySel.forEach(s=>{
    const pl = st.lvl.polys[s.i];
    pl.verts.forEach(v=> fn(v, c));
    if(pl.patrol){
      const d = {x:pl.patrol.dx, y:pl.patrol.dy};
      const o = {x:c.x+d.x, y:c.y+d.y};
      fn(o, c);
      pl.patrol.dx = o.x-c.x; pl.patrol.dy = o.y-c.y;
    }
  });
}
const flipH = ()=> transformSelectedPolys((v,c)=>{ v.x = 2*c.x - v.x; });
const flipV = ()=> transformSelectedPolys((v,c)=>{ v.y = 2*c.y - v.y; });
const rot45 = ()=> transformSelectedPolys((v,c)=>{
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
  const pegSel = st.sel.filter(s=>s.type==='peg');
  if(!st.sel.length){ propBox.style.display = 'none'; return; }
  propBox.style.display = '';
  const bits = [];
  if(polySel.length) bits.push(`${polySel.length} polygon${polySel.length>1?'s':''}`);
  if(pegSel.length) bits.push(`${pegSel.length} apple${pegSel.length>1?'s':''}`);
  if(st.sel.some(s=>s.type==='exit')) bits.push('exit vortex');
  root.querySelector('#sdSelInfo').textContent = bits.join(' · ');

  const bodyWrap = root.querySelector('#sdBodyWrap');
  bodyWrap.style.display = polySel.length ? '' : 'none';
  let patrolFirst = null;
  if(polySel.length){
    const first = st.lvl.polys[polySel[0].i];
    root.querySelectorAll('#sdBody button').forEach(b=>
      b.classList.toggle('on', polySel.every(s=> st.lvl.polys[s.i].body===b.dataset.body)));
    if(first && first.body==='kinematic' && first.patrol) patrolFirst = first.patrol;
    // reflect the first selected poly's material in the palette
    if(first) root.querySelectorAll('#sdMats button').forEach(b=>
      b.classList.toggle('on', b.dataset.mat === first.mat));
  }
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
  root.querySelector('#sdPatrolWrap').style.display = patrolFirst ? '' : 'none';
  if(patrolFirst) root.querySelector('#sdPatrolSpeed').value = patrolFirst.speed;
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
  if(edge){
    items.push({label:'Add vertex here', action:()=>{
      history.beginChange();
      selectedPoly().verts.splice(edge.i+1, 0, {x:snap(edge.pos.x), y:snap(edge.pos.y)});
    }});
  }
  if(hit && !handle){
    if(!st.sel.some(s=>s.type===hit.type && s.i===hit.i)){ st.sel=[hit]; updateProps(); }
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
            if(b==='kinematic' && !pl.patrol) pl.patrol = {dx:3, dy:0, speed:2};
          });
          updateProps();
        }});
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
        : {label:'Make kinematic', action:setPegs(p=>{ if(!p.patrol) p.patrol={dx:3, dy:0, speed:2}; })});
      if(hit.i>0){
        items.push({label:'Delete peg', action:deleteSelected});
        items.push({label:'Make this the start', action:()=>makeStart(hit.i)});
      }
    }
  }
  if(!hit && !handle && !edge){
    items = [
      {label:'Add polygon here', action:()=>addPolyAt(world)},
      {label:'Add apple here', action:()=>addPegAt(world, 'apple')},
      {label:'Add wood peg here', action:()=>addPegAt(world, 'wood')},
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

// ---------------- input ----------------
function objPos(s){
  if(s.type==='peg') return st.lvl.pegs[s.i];
  if(s.type==='exit') return st.lvl.exit;
  return centroidOf(st.lvl.polys[s.i].verts);
}
function onDown(e){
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
    const already = st.sel.some(s=>s.type===hit.type && s.i===hit.i);
    if(e.shiftKey){
      if(already) st.sel = st.sel.filter(s=>!(s.type===hit.type && s.i===hit.i));
      else st.sel.push(hit);
    } else if(!already){
      st.sel = [hit];
    }
    updateProps();
    history.beginChange();
    st.mode = 'dragShape';
    st.drag = {
      startWorld: world,
      starts: st.sel.map(s=>({s, pos:{...objPos(s)}})),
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
    if(st.drag.handle.type==='pegPatrol'){
      const pg = selectedPeg();
      if(!pg || !pg.patrol){ st.mode='idle'; return; }
      pg.patrol.dx = snap(world.x - pg.x);
      pg.patrol.dy = snap(world.y - pg.y);
      return;
    }
    const pl = selectedPoly();
    if(!pl){ st.mode='idle'; return; }
    if(st.drag.handle.type==='vertex'){
      pl.verts[st.drag.handle.i].x = snap(world.x);
      pl.verts[st.drag.handle.i].y = snap(world.y);
    } else if(st.drag.handle.type==='patrol'){
      const c = centroidOf(pl.verts);
      pl.patrol.dx = snap(world.x - c.x);
      pl.patrol.dy = snap(world.y - c.y);
    }
  } else if(st.mode === 'dragShape'){
    const dx = snap(world.x - st.drag.startWorld.x);
    const dy = snap(world.y - st.drag.startWorld.y);
    for(const {s, pos} of st.drag.starts){
      if(s.type==='peg'){
        const p = st.lvl.pegs[s.i]; if(!p) continue;
        p.x = pos.x+dx; p.y = pos.y+dy;
      } else if(s.type==='exit'){
        st.lvl.exit.x = pos.x+dx; st.lvl.exit.y = pos.y+dy;
      } else {
        const pl = st.lvl.polys[s.i]; if(!pl) continue;
        const cur = centroidOf(pl.verts);
        const mx = pos.x+dx-cur.x, my = pos.y+dy-cur.y;
        pl.verts.forEach(v=>{ v.x+=mx; v.y+=my; });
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
  if(e.target.tagName==='INPUT' || e.target.tagName==='SELECT' || e.target.isContentEditable) return;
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
  const M = MATERIALS[pl.mat] || MATERIALS.stone;
  const sc = st.cam.scale;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  pl.verts.forEach((v,i)=> ctx[i?'lineTo':'moveTo'](v.x*sc, v.y*sc));
  ctx.closePath();
  ctx.fillStyle = M.fill; ctx.fill();
  ctx.strokeStyle = M.stroke; ctx.lineWidth = 1.5; ctx.stroke();
  if(pl.mat==='bouncy'){ ctx.strokeStyle='rgba(255,127,168,.5)'; ctx.lineWidth=3.5; ctx.stroke(); }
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

  // polygons
  L.polys.forEach((pl)=>{
    drawPolyShape(pl, 1);
    const c = centroidOf(pl.verts);
    if(pl.body==='kinematic' && pl.patrol){
      // patrol path + ghost at the far end
      const tx = c.x+pl.patrol.dx, ty = c.y+pl.patrol.dy;
      ctx.setLineDash([5,5]);
      ctx.strokeStyle = 'rgba(255,215,120,.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(c.x*sc, c.y*sc); ctx.lineTo(tx*sc, ty*sc); ctx.stroke();
      ctx.setLineDash([]);
      ctx.save();
      ctx.translate(pl.patrol.dx*sc, pl.patrol.dy*sc);
      drawPolyShape(pl, 0.18);
      ctx.restore();
      // diamond handle
      ctx.save();
      ctx.translate(tx*sc, ty*sc); ctx.rotate(Math.PI/4);
      ctx.fillStyle = '#ffd778';
      ctx.fillRect(-5,-5,10,10);
      ctx.restore();
    }
    if(pl.body!=='static'){
      ctx.fillStyle = pl.body==='dynamic' ? 'rgba(255,170,80,.9)' : 'rgba(255,215,120,.9)';
      ctx.font = `${Math.max(9, sc*0.22)}px ui-monospace,monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(pl.body==='dynamic' ? 'DYN' : 'KIN', c.x*sc, c.y*sc + sc*0.08);
    }
  });

  // exit vortex
  {
    const ex = L.exit.x*sc, ey = L.exit.y*sc, spin = now*0.0018;
    for(let i=3;i>=0;i--){
      ctx.beginPath();
      ctx.arc(ex, ey, (0.2+i*0.14)*sc, spin*(i+1)*0.4, spin*(i+1)*0.4 + Math.PI*1.6);
      ctx.strokeStyle = `rgba(120,180,255,${0.15+i*0.12})`; ctx.lineWidth = 3; ctx.stroke();
    }
  }

  // pegs (apples + wood stubs)
  const drawPegSprite = (x, y, p)=>{
    if(p.type==='wood') drawWoodPeg(ctx, x, y, 0.18*sc);
    else if(p.type==='wind') drawWindApple(ctx, x, y, 0.2*sc);
    else drawAppleSprite(ctx, x, y, 0.2*sc);
  };
  L.pegs.forEach((p,i)=>{
    drawPegSprite(p.x*sc, p.y*sc, p);
    if(p.patrol){
      // patrol path + ghost at the far end + diamond handle
      const tx = p.x+p.patrol.dx, ty = p.y+p.patrol.dy;
      ctx.setLineDash([5,5]);
      ctx.strokeStyle = 'rgba(255,215,120,.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(p.x*sc, p.y*sc); ctx.lineTo(tx*sc, ty*sc); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.25;
      drawPegSprite(tx*sc, ty*sc, p);
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(tx*sc, ty*sc); ctx.rotate(Math.PI/4);
      ctx.fillStyle = '#ffd778';
      ctx.fillRect(-5,-5,10,10);
      ctx.restore();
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
    } else if(s.type==='exit'){
      ctx.beginPath(); ctx.arc(L.exit.x*sc, L.exit.y*sc, 0.85*sc, 0, TAU); ctx.stroke();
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
    `${L.name} — ${L.w}×${L.h} m · 🍎 ${L.pegs.length} · ${L.polys.length} shapes · zoom ${st.cam.scale.toFixed(0)} px/m`,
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
  saveDraft();
}
function open(o){
  opts = o;
  if(!built) buildDOM();
  if(o.level){
    loadLevel(normalize(deep(o.level)));
  } else if(!st.lvl){
    st.lvl = loadDraft() || defaultLevel();
    syncInputs(); fitCamera();
  } else {
    syncInputs();
  }
  refreshSaved();
  updateProps();
  root.style.display = 'block';
  active = true;
  resize();
  rafId = requestAnimationFrame(loop);
}

window.Designer = { open, close: hide, isActive: ()=>active };
})();
