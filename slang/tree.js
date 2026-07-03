// tree.js — the procedurally generated apple tree the axolotl climbs.
// Everything is deterministic from world position, so the tree looks the
// same every frame with no stored state except one branch record per apple.
// All inputs are in world meters; `S` converts to px at draw time.
(function(){
'use strict';
const TAU = Math.PI*2;
const hash = n => { const s = Math.sin(n*127.1 + 311.7)*43758.5453; return s - Math.floor(s); };

// the trunk meanders as it climbs
function trunkX(y, mxm){
  return mxm/2 + Math.sin(y*0.13)*1.05 + Math.sin(y*0.047 + 2)*0.85;
}
function trunkW(y, mym){
  const h = Math.max(0, mym - 1 - y);             // meters above the ground
  let w = Math.max(0.6, 1.5 - h*0.004);           // gently slimmer with height
  const root = y - (mym - 1.6);
  if(root > 0) w += root*root*1.1;                // flare into roots at the base
  return w;
}

// one branch per apple: from the trunk out to just above the apple, so the
// randomly placed pegs all look supported
function makeBranch(peg, mxm){
  const seed = peg.x*13.37 + peg.y*7.77;
  return {
    y0: peg.y + 0.5 + hash(seed)*1.1,             // attaches below the tip → rises outward
    tipX: peg.x,
    tipY: peg.y - 0.55,
    seed
  };
}

function branchPts(b, mxm, S){
  const ax = trunkX(b.y0, mxm)*S, ay = b.y0*S;
  const tx = b.tipX*S, ty = b.tipY*S;
  const cx = ax + (tx-ax)*0.45;
  const cy = Math.min(ay, ty) - (0.5 + hash(b.seed+2)*0.7)*S;
  const pts = [];
  for(let i=0;i<=8;i++){
    const u = i/8, v = 1-u;
    pts.push({x: v*v*ax + 2*v*u*cx + u*u*tx,
              y: v*v*ay + 2*v*u*cy + u*u*ty, u});
  }
  return pts;
}

function drawBranch(ctx, b, mxm, S){
  const pts = branchPts(b, mxm, S);
  const w = u => (0.17*(1-u) + 0.05)*S;           // tapered ribbon
  ctx.beginPath();
  for(let i=0;i<pts.length;i++) ctx[i?'lineTo':'moveTo'](pts[i].x, pts[i].y - w(pts[i].u));
  for(let i=pts.length-1;i>=0;i--) ctx.lineTo(pts[i].x, pts[i].y + w(pts[i].u));
  ctx.closePath();
  ctx.fillStyle = '#4a3226';
  ctx.fill();
  // leaf clusters at the tip, sometimes one mid-branch
  leafClump(ctx, pts[8].x, pts[8].y - 0.15*S, (0.55 + hash(b.seed+3)*0.25)*S, b.seed+4);
  if(hash(b.seed+5) > 0.35)
    leafClump(ctx, pts[5].x, pts[5].y - 0.1*S, 0.4*S, b.seed+6);
}

function leafClump(ctx, x, y, r, seed){
  const blobs = [[0,0,1],[-0.7,-0.35,0.72],[0.65,-0.3,0.66],[0.05,-0.75,0.6]];
  for(let i=0;i<blobs.length;i++){
    const [ox,oy,f] = blobs[i];
    const j = (hash(seed+i)-0.5)*0.3;
    ctx.fillStyle = i%2 ? '#2f6e49' : '#3c8258';
    ctx.beginPath();
    ctx.ellipse(x+(ox+j)*r, y+oy*r, r*f, r*f*0.78, j, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(120,190,130,.35)';        // canopy highlight
  ctx.beginPath(); ctx.ellipse(x-r*0.3, y-r*0.45, r*0.5, r*0.34, -0.3, 0, TAU); ctx.fill();
}

function drawTrunk(ctx, camY, mxm, mym, S){
  const y0 = camY - 1, y1 = Math.min(camY + mym + 1, mym + 0.4), step = 0.4;
  // trunk body
  ctx.beginPath();
  let first = true;
  for(let y=y0; y<=y1; y+=step){
    ctx[first?'moveTo':'lineTo']((trunkX(y,mxm) - trunkW(y,mym)/2)*S, y*S); first = false;
  }
  for(let y=y1; y>=y0; y-=step){
    ctx.lineTo((trunkX(y,mxm) + trunkW(y,mym)/2)*S, y*S);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient((mxm/2-1.6)*S, 0, (mxm/2+1.6)*S, 0);
  g.addColorStop(0,'#3a291d'); g.addColorStop(.45,'#5a4030'); g.addColorStop(1,'#33241b');
  ctx.fillStyle = g; ctx.fill();
  // bark streaks
  ctx.strokeStyle = 'rgba(20,12,8,.35)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  for(const off of [-0.28, 0.02, 0.3]){
    ctx.beginPath(); first = true;
    for(let y=y0; y<=y1; y+=step){
      const x = trunkX(y,mxm) + off*trunkW(y,mym) + Math.sin(y*1.9 + off*20)*0.05;
      ctx[first?'moveTo':'lineTo'](x*S, y*S); first = false;
    }
    ctx.stroke();
  }
  // leafy side tufts every few meters, deterministic per height band
  for(let k = Math.floor(y0/2.5); k <= Math.ceil(y1/2.5); k++){
    const r1 = hash(k*17.3);
    if(r1 < 0.45) continue;
    const y = k*2.5 + (r1-0.5)*1.4;
    if(y > mym-2 || y < y0 || y > y1) continue;
    const side = hash(k*17.3+1) > 0.5 ? 1 : -1;
    const x = trunkX(y,mxm) + side*(trunkW(y,mym)/2 + 0.15);
    ctx.strokeStyle = '#4a3226'; ctx.lineWidth = 0.09*S;
    ctx.beginPath(); ctx.moveTo((x-side*0.3)*S, y*S);
    ctx.quadraticCurveTo(x*S, (y-0.15)*S, (x+side*0.35)*S, (y-0.3)*S);
    ctx.stroke();
    leafClump(ctx, (x+side*0.4)*S, (y-0.45)*S, 0.38*S, k*3.1);
  }
}

// draw(ctx, {camY, mxm, mym, S, branches})
// Call inside the camera transform; only the visible slice is rendered.
function draw(ctx, o){
  drawTrunk(ctx, o.camY, o.mxm, o.mym, o.S);
  const lo = o.camY - 4, hi = o.camY + o.mym + 4;
  for(const b of o.branches){
    if(b.y0 < lo || b.y0 > hi) continue;
    drawBranch(ctx, b, o.mxm, o.S);
  }
}

window.Tree = { makeBranch, draw, trunkX };
})();
