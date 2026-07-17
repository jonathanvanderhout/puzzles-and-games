// tree.js — biome-aware background + support-structure renderer.
// A BIOME is pure style: it decides the sky, the far parallax layers, the
// structures that hold the pegs up (trees / ice spires / rock pillars /
// beanstalks / kelp), the ground band, and the ambient weather particles.
// Physics never looks in here.
//
// Everything is deterministic from world position + time, so there is no
// stored state except one branch record per peg (same data for all biomes).
// All inputs are world meters; `S` converts to px at draw time.
//
// Three passes, all optional except draw():
//   Tree.drawSky(ctx, {w,h,camX,camY,S,biome,t})   screen space, behind all
//   Tree.draw(ctx, {camX,camY,viewW,viewH,groundY,trunks,S,branches,biome,t})
//                                                   inside the camera
//   Tree.drawFront(ctx, {w,h,camX,camY,S,biome,t}) screen space, over all
const _treeModule = (function(){
'use strict';
const TAU = Math.PI*2;
const hash = n => { const s = Math.sin(n*127.1 + 311.7)*43758.5453; return s - Math.floor(s); };
const clamp01 = v => Math.min(Math.max(v,0),1);
const wrap = (v,m) => { v%=m; return v<0 ? v+m : v; };

// ---------------- shared skeleton (identical in every biome) ----------------
// each trunk/spire/stalk meanders as it climbs; baseX feeds the phase
function trunkX(y, baseX){
  return baseX + Math.sin(y*0.13 + baseX*0.7)*1.05 + Math.sin(y*0.047 + 2 + baseX)*0.85;
}
function trunkW(y, groundY){
  const h = Math.max(0, groundY - 1 - y);         // meters above the ground
  let w = Math.max(0.6, 1.5 - h*0.004);           // gently slimmer with height
  const root = y - (groundY - 1.6);
  if(root > 0) w += root*root*1.1;                // flare into roots at the base
  return w;
}
// one branch per peg, grown from the nearest trunk, so the randomly
// placed pegs all look supported — biomes restyle it, the data is shared
function makeBranch(peg, trunks){
  let tx = trunks[0];
  for(const t of trunks) if(Math.abs(peg.x-t) < Math.abs(peg.x-tx)) tx = t;
  const seed = peg.x*13.37 + peg.y*7.77;
  return {
    tx,
    y0: peg.y + 0.5 + hash(seed)*1.1,
    tipX: peg.x,
    tipY: peg.y - 0.55,
    seed
  };
}
// axOverride (px): where the branch meets the stalk. Biomes whose structure
// damps the trunk meander must pass their own centerline here, otherwise the
// branch root floats in mid-air beside the stalk.
function branchPts(b, S, axOverride){
  const ax = axOverride !== undefined ? axOverride : trunkX(b.y0, b.tx)*S;
  const ay = b.y0*S;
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
function ribbonPath(ctx, pts, S, w0, w1){        // tapered ribbon along pts
  const w = u => (w0*(1-u) + w1)*S;
  ctx.beginPath();
  for(let i=0;i<pts.length;i++) ctx[i?'lineTo':'moveTo'](pts[i].x, pts[i].y - w(pts[i].u));
  for(let i=pts.length-1;i>=0;i--) ctx.lineTo(pts[i].x, pts[i].y + w(pts[i].u));
  ctx.closePath();
}
function vgrad(ctx, h, stops){
  const g = ctx.createLinearGradient(0,0,0,h);
  for(const [u,c] of stops) g.addColorStop(u,c);
  return g;
}
function cloudBlob(ctx, x, y, r, color){
  ctx.fillStyle = color;
  for(const [ox,oy,f] of [[0,0,1],[-0.8,0.15,0.7],[0.8,0.18,0.75],[0.3,-0.4,0.6],[-0.45,-0.32,0.5]]){
    ctx.beginPath(); ctx.ellipse(x+ox*r, y+oy*r, r*f, r*f*0.62, 0, 0, TAU); ctx.fill();
  }
}
// silhouette ridge line anchored to the ground, sliding away as you climb.
// f = parallax depth (smaller = further). Returns the ridge base screen y.
function ridgeBase(o, f){
  return o.h - f*(o.camY*o.S + o.h - o.groundY*o.S);
}
function ridge(ctx, o, f, amp, color, seed){
  const base = ridgeBase(o, f);
  if(base > o.h + amp + 40) return;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-20, o.h+20);
  const step = 24;
  for(let x=-20; x<=o.w+20; x+=step){
    const u = (x + o.camX*o.S*f)*0.011 + seed;
    const yy = base - amp*(0.35 + 0.65*Math.abs(Math.sin(u)*0.6 + Math.sin(u*2.7)*0.4));
    ctx.lineTo(x, yy);
  }
  ctx.lineTo(o.w+20, o.h+20);
  ctx.closePath(); ctx.fill();
}
function leafClump(ctx, x, y, r, seed, cols){
  cols = cols || ['#2f6e49', '#3c8258', 'rgba(120,190,130,.35)'];
  const blobs = [[0,0,1],[-0.7,-0.35,0.72],[0.65,-0.3,0.66],[0.05,-0.75,0.6]];
  for(let i=0;i<blobs.length;i++){
    const [ox,oy,f] = blobs[i];
    const j = (hash(seed+i)-0.5)*0.3;
    ctx.fillStyle = i%2 ? cols[0] : cols[1];
    ctx.beginPath();
    ctx.ellipse(x+(ox+j)*r, y+oy*r, r*f, r*f*0.78, j, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = cols[2];
  ctx.beginPath(); ctx.ellipse(x-r*0.3, y-r*0.45, r*0.5, r*0.34, -0.3, 0, TAU); ctx.fill();
}
function stars(ctx, o, alpha){
  if(alpha <= 0.02) return;
  for(let i=0;i<42;i++){
    const x = hash(i*3.1)*o.w;
    const y = wrap(hash(i*3.1+50)*o.h - o.camY*o.S*0.06, o.h);
    const tw = 0.45 + 0.55*Math.abs(Math.sin(o.t*0.0016 + i*2.2));
    ctx.fillStyle = `rgba(255,255,255,${(alpha*tw*0.85).toFixed(3)})`;
    ctx.fillRect(x, y, 1.6, 1.6);
  }
}
// ground band, drawn just below groundY across the visible strip
function groundBand(ctx, o, fill, topStroke){
  if(o.camY + o.viewH < o.groundY - 0.5) return;
  const x0 = (o.camX-2)*o.S, x1 = (o.camX + o.viewW + 2)*o.S;
  ctx.fillStyle = fill;
  ctx.fillRect(x0, o.groundY*o.S, x1-x0, 1.4*o.S);
  ctx.strokeStyle = topStroke; ctx.lineWidth = 3; ctx.lineCap='round';
  ctx.beginPath(); ctx.moveTo(x0, o.groundY*o.S); ctx.lineTo(x1, o.groundY*o.S); ctx.stroke();
}

// ====================================================================
// ORCHARD — the original: dusk sky, drifting clouds, apple trees.
// ====================================================================
function skyOrchard(ctx, o){
  ctx.fillStyle = vgrad(ctx, o.h, [[0,'#1d3557'],[0.55,'#152743'],[1,'#0f1d33']]);
  ctx.fillRect(0,0,o.w,o.h);
  stars(ctx, o, clamp01((-o.camY - 4)/30));      // stars fade in as you climb high
  for(let i=0;i<7;i++){
    const r = 26 + hash(i*9)*40;
    const x = wrap(hash(i*9+1)*(o.w+300) + o.t*(0.004+hash(i*9+2)*0.006) - o.camX*o.S*0.08, o.w+300)-150;
    const y = wrap(hash(i*9+3)*(o.h+200) - o.camY*o.S*0.10, o.h+200)-100;
    cloudBlob(ctx, x, y, r, `rgba(96,126,180,${0.10+hash(i*9+4)*0.08})`);
  }
  ridge(ctx, o, 0.22, 90, 'rgba(23,42,58,.9)', 3.7);
  ridge(ctx, o, 0.38, 60, 'rgba(17,32,44,.95)', 8.1);
}
function drawTrunkOrchard(ctx, baseX, y0, y1, groundY, S){
  const step = 0.4;
  ctx.beginPath();
  let first = true;
  for(let y=y0; y<=y1; y+=step){
    ctx[first?'moveTo':'lineTo']((trunkX(y,baseX) - trunkW(y,groundY)/2)*S, y*S); first = false;
  }
  for(let y=y1; y>=y0; y-=step){
    ctx.lineTo((trunkX(y,baseX) + trunkW(y,groundY)/2)*S, y*S);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient((baseX-1.6)*S, 0, (baseX+1.6)*S, 0);
  g.addColorStop(0,'#3a291d'); g.addColorStop(.45,'#5a4030'); g.addColorStop(1,'#33241b');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(20,12,8,.35)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  for(const off of [-0.28, 0.02, 0.3]){
    ctx.beginPath(); first = true;
    for(let y=y0; y<=y1; y+=step){
      const x = trunkX(y,baseX) + off*trunkW(y,groundY) + Math.sin(y*1.9 + off*20)*0.05;
      ctx[first?'moveTo':'lineTo'](x*S, y*S); first = false;
    }
    ctx.stroke();
  }
  for(let k = Math.floor(y0/2.5); k <= Math.ceil(y1/2.5); k++){
    const r1 = hash(k*17.3 + baseX*3.7);
    if(r1 < 0.45) continue;
    const y = k*2.5 + (r1-0.5)*1.4;
    if(y > groundY-2 || y < y0 || y > y1) continue;
    const side = hash(k*17.3 + baseX*3.7 + 1) > 0.5 ? 1 : -1;
    const x = trunkX(y,baseX) + side*(trunkW(y,groundY)/2 + 0.15);
    ctx.strokeStyle = '#4a3226'; ctx.lineWidth = 0.09*S;
    ctx.beginPath(); ctx.moveTo((x-side*0.3)*S, y*S);
    ctx.quadraticCurveTo(x*S, (y-0.15)*S, (x+side*0.35)*S, (y-0.3)*S);
    ctx.stroke();
    leafClump(ctx, (x+side*0.4)*S, (y-0.45)*S, 0.38*S, k*3.1 + baseX);
  }
}
function branchOrchard(ctx, b, S){
  const pts = branchPts(b, S);
  ribbonPath(ctx, pts, S, 0.17, 0.05);
  ctx.fillStyle = '#4a3226';
  ctx.fill();
  leafClump(ctx, pts[8].x, pts[8].y - 0.15*S, (0.55 + hash(b.seed+3)*0.25)*S, b.seed+4);
  if(hash(b.seed+5) > 0.35)
    leafClump(ctx, pts[5].x, pts[5].y - 0.1*S, 0.4*S, b.seed+6);
}

// ====================================================================
// FROSTPEAK — aurora, snowy ridges, ice spires with snow shelves, snowfall.
// ====================================================================
function skyTundra(ctx, o){
  ctx.fillStyle = vgrad(ctx, o.h, [[0,'#0a1626'],[0.5,'#14304a'],[1,'#1d4258']]);
  ctx.fillRect(0,0,o.w,o.h);
  stars(ctx, o, 0.55);
  // aurora: translucent sine ribbons breathing across the top half
  for(let k=0;k<3;k++){
    const cols = ['rgba(90,240,170,', 'rgba(120,190,255,', 'rgba(190,130,255,'];
    const base = o.h*(0.12 + k*0.11) - o.camY*o.S*0.05;
    ctx.beginPath();
    for(let x=-10;x<=o.w+10;x+=16){
      const y = base + Math.sin(x*0.012 + o.t*0.0005 + k*2.1)*34
                     + Math.sin(x*0.03 - o.t*0.0003 + k)*14;
      ctx[x<0?'moveTo':'lineTo'](x, y);
    }
    ctx.strokeStyle = cols[k] + (0.10 + 0.05*Math.sin(o.t*0.0007+k*3)) + ')';
    ctx.lineWidth = 26 - k*6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ridge(ctx, o, 0.20, 210, 'rgba(50,84,110,.65)', 12.3);
  ridge(ctx, o, 0.34, 150, 'rgba(30,56,80,.85)', 5.9);
  // snow caps on the nearer ridge
  ctx.save(); ctx.globalAlpha = 0.5;
  ridge(ctx, o, 0.34, 156, 'rgba(220,240,255,.35)', 5.9);
  ctx.restore();
  ridge(ctx, o, 0.5, 90, 'rgba(16,34,52,.95)', 21.7);
}
function drawSpire(ctx, baseX, y0, y1, groundY, S, t){
  const step = 0.4;
  const sx = y => baseX + (trunkX(y,baseX)-baseX)*0.35;
  const sw = y => trunkW(y,groundY)*0.8;
  ctx.beginPath();
  let first = true;
  for(let y=y0;y<=y1;y+=step){ ctx[first?'moveTo':'lineTo']((sx(y)-sw(y)/2)*S, y*S); first=false; }
  for(let y=y1;y>=y0;y-=step){ ctx.lineTo((sx(y)+sw(y)/2)*S, y*S); }
  ctx.closePath();
  const g = ctx.createLinearGradient((baseX-1.4)*S,0,(baseX+1.4)*S,0);
  g.addColorStop(0,'#bfe6f7'); g.addColorStop(.5,'#6fb1d6'); g.addColorStop(1,'#2e6284');
  ctx.fillStyle = g; ctx.fill();
  // facet seams
  ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1.5;
  for(const off of [-0.22, 0.1, 0.32]){
    ctx.beginPath(); first = true;
    for(let y=y0;y<=y1;y+=step){
      ctx[first?'moveTo':'lineTo']((sx(y)+off*sw(y))*S, y*S); first=false;
    }
    ctx.stroke();
  }
  // twinkling glints
  for(let k=Math.floor(y0/2); k<=Math.ceil(y1/2); k++){
    const r1 = hash(k*11.7 + baseX*5.1);
    if(r1 < 0.55) continue;
    const y = k*2 + (r1-0.5), x = sx(y) + (hash(k*11.7+baseX*5.1+1)-0.5)*sw(y)*0.7;
    // kept subdued: full-white sparkles read as collectibles and fight the game layer
    const a = 0.25 + 0.3*Math.abs(Math.sin(t*0.002 + k*3.3));
    ctx.strokeStyle = `rgba(220,240,255,${(a*0.9).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    const r = (0.08 + r1*0.06)*S;
    ctx.beginPath();
    ctx.moveTo(x*S - r, y*S); ctx.lineTo(x*S + r, y*S);
    ctx.moveTo(x*S, y*S - r); ctx.lineTo(x*S, y*S + r);
    ctx.stroke();
  }
}
function branchTundra(ctx, b, S, t){
  // root on the spire's damped centerline (matches sx in drawSpire)
  const pts = branchPts(b, S, (b.tx + (trunkX(b.y0,b.tx)-b.tx)*0.35)*S);
  ribbonPath(ctx, pts, S, 0.15, 0.05);
  ctx.fillStyle = '#5b9fc4';
  ctx.fill();
  // snow lying on top
  ctx.strokeStyle = 'rgba(240,250,255,.9)'; ctx.lineWidth = 0.09*S; ctx.lineCap='round';
  ctx.beginPath();
  for(let i=0;i<pts.length;i++)
    ctx[i?'lineTo':'moveTo'](pts[i].x, pts[i].y - (0.15*(1-pts[i].u)+0.05)*S);
  ctx.stroke();
  // icicles
  for(const u of [0.45, 0.7, 0.92]){
    const i = Math.round(u*8), p = pts[i];
    const len = (0.18 + hash(b.seed+i)*0.22)*S;
    ctx.fillStyle = 'rgba(190,230,247,.85)';
    ctx.beginPath();
    ctx.moveTo(p.x - 3, p.y + 0.04*S);
    ctx.lineTo(p.x + 3, p.y + 0.04*S);
    ctx.lineTo(p.x, p.y + len);
    ctx.closePath(); ctx.fill();
  }
}
function frontTundra(ctx, o){
  for(let i=0;i<70;i++){
    const sp = 0.02 + hash(i*4.7)*0.04;
    const x = wrap(hash(i*4.7+1)*o.w + Math.sin(o.t*0.001 + i)*24 - o.camX*o.S*0.5, o.w);
    const y = wrap(hash(i*4.7+2)*o.h + o.t*sp - o.camY*o.S*0.5, o.h);
    const r = 1 + hash(i*4.7+3)*1.8;
    ctx.fillStyle = `rgba(255,255,255,${0.25 + hash(i*4.7+4)*0.4})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
}

// ====================================================================
// CRYSTAL CAVERN — pitch dark, drifting spores, rock pillars studded
// with glowing crystals, jagged silhouettes floating in the deep.
// ====================================================================
function skyCavern(ctx, o){
  ctx.fillStyle = vgrad(ctx, o.h, [[0,'#150d22'],[0.5,'#1d1230'],[1,'#0b0614']]);
  ctx.fillRect(0,0,o.w,o.h);
  // faraway rock masses, two depths, wrapping both axes
  for(const [f, alpha, n, seed] of [[0.12, 0.5, 5, 40], [0.25, 0.75, 4, 90]]){
    for(let i=0;i<n;i++){
      const x = wrap(hash(seed+i*6)* (o.w+320) - o.camX*o.S*f, o.w+320)-160;
      const y = wrap(hash(seed+i*6+1)*(o.h+320) - o.camY*o.S*f, o.h+320)-160;
      const r = 50 + hash(seed+i*6+2)*90;
      ctx.fillStyle = `rgba(28,20,46,${alpha})`;
      ctx.beginPath();
      for(let k=0;k<=7;k++){
        const a = k/7*TAU, rr = r*(0.6+hash(seed+i*6+3+k)*0.45);
        ctx[k?'lineTo':'moveTo'](x+Math.cos(a)*rr, y+Math.sin(a)*rr*0.7);
      }
      ctx.closePath(); ctx.fill();
      // one faint glowing vein per mass
      const ga = 0.10 + 0.06*Math.sin(o.t*0.001 + i*2.4);
      ctx.strokeStyle = `rgba(101,230,255,${ga.toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x-r*0.4, y+r*0.15); ctx.lineTo(x+r*0.35, y-r*0.2); ctx.stroke();
    }
  }
}
// the pulsing halo around a crystal: a radial gradient is identical every
// frame except for its strength, so bake one sprite per colour and let
// globalAlpha carry the pulse (gradient creation per crystal per frame was
// measurable once the desktop wide view multiplied the crystal count)
const glowSprites = new Map();
function glowSprite(col){
  let c = glowSprites.get(col);
  if(!c){
    c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64,64,0, 64,64,64);
    grad.addColorStop(0, col.replace('ALPHA', '0.25'));
    grad.addColorStop(1, col.replace('ALPHA', '0'));
    g.fillStyle = grad;
    g.beginPath(); g.arc(64,64,64,0,TAU); g.fill();
    glowSprites.set(col, c);
  }
  return c;
}
function crystal(ctx, x, y, size, ang, col, glow){
  ctx.save();
  ctx.translate(x, y); ctx.rotate(ang);
  if(glow > 0.02){
    const r = size*2.4;
    ctx.globalAlpha = glow;
    ctx.drawImage(glowSprite(col), -r, -r, r*2, r*2);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = col.replace('ALPHA','0.6');
  ctx.beginPath();
  ctx.moveTo(0,-size); ctx.lineTo(size*0.4,-size*0.2); ctx.lineTo(size*0.28,size*0.5);
  ctx.lineTo(-size*0.28,size*0.5); ctx.lineTo(-size*0.4,-size*0.2);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0,-size); ctx.lineTo(0,size*0.5); ctx.stroke();
  ctx.restore();
}
const CRYSTAL_COLS = ['rgba(101,230,255,ALPHA)', 'rgba(192,123,255,ALPHA)', 'rgba(255,150,220,ALPHA)'];
function drawPillar(ctx, baseX, y0, y1, groundY, S, t){
  const step = 0.4;
  const px = y => baseX + (trunkX(y,baseX)-baseX)*0.5 + (hash(Math.floor(y*2)+baseX)-0.5)*0.12;
  const pw = y => trunkW(y,groundY)*0.9;
  ctx.beginPath();
  let first = true;
  for(let y=y0;y<=y1;y+=step){ ctx[first?'moveTo':'lineTo']((px(y)-pw(y)/2)*S, y*S); first=false; }
  for(let y=y1;y>=y0;y-=step){ ctx.lineTo((px(y)+pw(y)/2)*S, y*S); }
  ctx.closePath();
  const g = ctx.createLinearGradient((baseX-1.5)*S,0,(baseX+1.5)*S,0);
  g.addColorStop(0,'#3a3252'); g.addColorStop(.5,'#2a2340'); g.addColorStop(1,'#181226');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 2;
  for(const off of [-0.25, 0.15]){
    ctx.beginPath(); first = true;
    for(let y=y0;y<=y1;y+=step){
      ctx[first?'moveTo':'lineTo']((px(y)+off*pw(y))*S, y*S); first=false;
    }
    ctx.stroke();
  }
  // embedded glowing crystals, pulsing out of phase
  for(let k=Math.floor(y0/1.8); k<=Math.ceil(y1/1.8); k++){
    const r1 = hash(k*23.9 + baseX*7.7);
    if(r1 < 0.5) continue;
    const y = k*1.8 + (r1-0.5)*1.2;
    if(y < y0 || y > y1) continue;
    const side = hash(k*23.9+baseX*7.7+1) > 0.5 ? 1 : -1;
    const x = px(y) + side*pw(y)*0.42;
    const glow = 0.3 + 0.2*Math.sin(t*0.0016 + k*2.7);   // gentle pulse — scenery, not a beacon
    crystal(ctx, x*S, y*S, (0.14+r1*0.12)*S, side*0.9 + (r1-0.5),
            CRYSTAL_COLS[Math.abs(k)%3], glow);
  }
}
function branchCavern(ctx, b, S, t){
  // root on the pillar's damped centerline (matches px in drawPillar)
  const pts = branchPts(b, S, (b.tx + (trunkX(b.y0,b.tx)-b.tx)*0.5)*S);
  ribbonPath(ctx, pts, S, 0.15, 0.05);
  ctx.fillStyle = '#2a2340';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.5; ctx.stroke();
  // quartz cluster at the tip, cradling the peg
  const tip = pts[8];
  const glow = 0.3 + 0.2*Math.sin(t*0.0018 + b.seed);
  const col = CRYSTAL_COLS[Math.floor(hash(b.seed+9)*3)];
  for(const [da, ds] of [[-0.7,0.7],[0,1],[0.7,0.65]]){
    crystal(ctx, tip.x + da*0.12*S, tip.y + 0.05*S,
            (0.2+hash(b.seed+da)*0.1)*ds*S, da, col, glow*ds);
  }
}
function frontCavern(ctx, o){
  for(let i=0;i<26;i++){
    const x = wrap(hash(i*6.1)*o.w + Math.sin(o.t*0.0004 + i*1.7)*40 - o.camX*o.S*0.4, o.w);
    const y = wrap(hash(i*6.1+1)*o.h - o.t*(0.006+hash(i*6.1+2)*0.008) - o.camY*o.S*0.4, o.h);
    const a = (0.25 + 0.45*Math.abs(Math.sin(o.t*0.0012 + i*3.1)));
    ctx.fillStyle = `rgba(140,240,255,${(a*0.6).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x, y, 1.3 + hash(i*6.1+3)*1.4, 0, TAU); ctx.fill();
  }
}

// ====================================================================
// CLOUDTOP — bright day, sun, rolling cloud banks, a giant beanstalk.
// ====================================================================
function skyCloudtop(ctx, o){
  ctx.fillStyle = vgrad(ctx, o.h, [[0,'#7ec8f5'],[0.55,'#4e9fe0'],[1,'#2f6fc0']]);
  ctx.fillRect(0,0,o.w,o.h);
  // sun with a soft halo, drifting very slightly with the camera
  const sx = o.w*0.78 - o.camX*o.S*0.03, sy = o.h*0.14 - o.camY*o.S*0.04;
  const g = ctx.createRadialGradient(sx,sy,4, sx,sy,110);
  g.addColorStop(0,'rgba(255,244,200,.95)'); g.addColorStop(0.25,'rgba(255,238,170,.5)');
  g.addColorStop(1,'rgba(255,238,170,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(sx,sy,110,0,TAU); ctx.fill();
  // far cloud banks (two depths), drifting
  for(const [f, n, col, seed] of [[0.08, 6, 'rgba(255,255,255,.35)', 60],
                                   [0.18, 5, 'rgba(255,255,255,.6)', 130]]){
    for(let i=0;i<n;i++){
      const r = 30 + hash(seed+i*8)*46;
      const x = wrap(hash(seed+i*8+1)*(o.w+360) + o.t*(0.008+hash(seed+i*8+2)*0.01) - o.camX*o.S*f, o.w+360)-180;
      const y = wrap(hash(seed+i*8+3)*(o.h+260) - o.camY*o.S*f, o.h+260)-130;
      cloudBlob(ctx, x, y, r, col);
    }
  }
  // distant birds — pairs of little wing strokes
  ctx.strokeStyle = 'rgba(30,50,90,.55)'; ctx.lineWidth = 1.6; ctx.lineCap='round';
  for(let i=0;i<4;i++){
    const bx = wrap(hash(i*31)*o.w + o.t*(0.02+hash(i*31+1)*0.02), o.w+120)-60;
    const by = wrap(hash(i*31+2)*o.h*0.6 - o.camY*o.S*0.07, o.h);
    const flap = Math.sin(o.t*0.008 + i*2)*3;
    for(const s of [-1,1]){
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + s*5, by - 3 - flap, bx + s*9, by - 1 - flap*0.4);
      ctx.stroke();
    }
  }
}
function drawBeanstalk(ctx, baseX, y0, y1, groundY, S, t){
  const step = 0.35;
  const vx = y => baseX + (trunkX(y,baseX)-baseX)*0.3;
  // two intertwined stems
  for(const [s, col, lw] of [[1,'#2e6b3a',0.20],[-1,'#3f8f4f',0.17]]){
    ctx.strokeStyle = col; ctx.lineWidth = lw*S; ctx.lineCap='round';
    ctx.beginPath();
    let first = true;
    for(let y=y0;y<=y1;y+=step){
      const x = vx(y) + s*Math.sin(y*1.05)*0.28;
      ctx[first?'moveTo':'lineTo'](x*S, y*S); first=false;
    }
    ctx.stroke();
  }
  // leaves sprouting where the stems cross outward
  for(let k=Math.floor(y0/1.5); k<=Math.ceil(y1/1.5); k++){
    const r1 = hash(k*13.1 + baseX*2.9);
    if(r1 < 0.35) continue;
    const y = k*1.5 + (r1-0.5)*0.8;
    if(y < y0 || y > y1 || y > groundY-1) continue;
    const side = hash(k*13.1+baseX*2.9+1) > 0.5 ? 1 : -1;
    const x = vx(y) + side*0.35;
    const sway = Math.sin(t*0.0012 + k)*0.06;
    ctx.save();
    ctx.translate(x*S, y*S);
    ctx.rotate(side*(0.7+sway));
    ctx.fillStyle = k%2 ? '#4fae5c' : '#57b868';
    ctx.beginPath(); ctx.ellipse(0.28*S, 0, 0.34*S, 0.16*S, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(20,60,30,.5)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(0.55*S, 0); ctx.stroke();
    ctx.restore();
  }
}
function branchCloudtop(ctx, b, S, t){
  // root on the outer stem of the beanstalk (vx in drawBeanstalk ± the twist)
  const vx = b.tx + (trunkX(b.y0,b.tx)-b.tx)*0.3;
  const pts = branchPts(b, S, (vx + Math.sin(b.y0*1.05)*0.28)*S);
  // slim green tendril
  ctx.strokeStyle = '#3f8f4f'; ctx.lineWidth = 0.11*S; ctx.lineCap='round';
  ctx.beginPath();
  for(let i=0;i<pts.length;i++) ctx[i?'lineTo':'moveTo'](pts[i].x, pts[i].y);
  ctx.stroke();
  // spiral curl past the tip
  const tip = pts[8], prev = pts[7];
  const a0 = Math.atan2(tip.y-prev.y, tip.x-prev.x);
  ctx.lineWidth = 0.07*S;
  ctx.beginPath();
  for(let k=0;k<=20;k++){
    const u = k/20, a = a0 + u*TAU*1.4, r = 0.16*S*(1-u*0.75);
    const x = tip.x + Math.cos(a)*r + Math.cos(a0)*u*0.1*S;
    const y = tip.y + Math.sin(a)*r + Math.sin(a0)*u*0.1*S;
    ctx[k?'lineTo':'moveTo'](x, y);
  }
  ctx.stroke();
  // a leaf and a puff of cloud cradling the peg
  cloudBlob(ctx, tip.x, tip.y + 0.28*S, 0.22*S, 'rgba(255,255,255,.75)');
  ctx.save();
  ctx.translate(pts[5].x, pts[5].y); ctx.rotate(hash(b.seed+7)*1.2-0.6);
  ctx.fillStyle = '#57b868';
  ctx.beginPath(); ctx.ellipse(0.2*S, 0, 0.3*S, 0.13*S, 0, 0, TAU); ctx.fill();
  ctx.restore();
}

// ====================================================================
// KELP ABYSS — underwater: god rays, bubbles, fish, swaying kelp.
// ====================================================================
function skyAbyss(ctx, o){
  ctx.fillStyle = vgrad(ctx, o.h, [[0,'#0d4257'],[0.5,'#083145'],[1,'#041d2c']]);
  ctx.fillRect(0,0,o.w,o.h);
  // god rays swinging slowly from the surface
  for(let i=0;i<4;i++){
    const cx = o.w*(0.1+i*0.26) + Math.sin(o.t*0.00023 + i*1.9)*50 - o.camX*o.S*0.06;
    const spread = 60 + hash(i*5)*70;
    const lean = 60 + Math.sin(o.t*0.00017 + i)*30;
    ctx.fillStyle = `rgba(150,225,255,${0.05 + hash(i*5+1)*0.04})`;
    ctx.beginPath();
    ctx.moveTo(cx-14, -10); ctx.lineTo(cx+14, -10);
    ctx.lineTo(cx+lean+spread, o.h+10); ctx.lineTo(cx+lean-spread, o.h+10);
    ctx.closePath(); ctx.fill();
  }
  // far fish, drifting in small schools
  for(let i=0;i<9;i++){
    const dir = hash(i*8.3) > 0.5 ? 1 : -1;
    const x = wrap(hash(i*8.3+1)*o.w + dir*o.t*(0.012+hash(i*8.3+2)*0.015) - o.camX*o.S*0.15, o.w+80)-40;
    const y = wrap(hash(i*8.3+3)*o.h + Math.sin(o.t*0.0011+i)*10 - o.camY*o.S*0.15, o.h);
    const s = 3 + hash(i*8.3+4)*4;
    ctx.fillStyle = 'rgba(8,40,56,.75)';
    ctx.beginPath(); ctx.ellipse(x, y, s, s*0.45, 0, 0, TAU); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - dir*s, y);
    ctx.lineTo(x - dir*s*1.7, y - s*0.5);
    ctx.lineTo(x - dir*s*1.7, y + s*0.5);
    ctx.closePath(); ctx.fill();
  }
}
function drawKelp(ctx, baseX, y0, y1, groundY, S, t){
  const step = 0.35;
  const kx = y => baseX + (trunkX(y,baseX)-baseX)*0.25
                + Math.sin(y*0.55 + t*0.0011 + baseX*2)*0.45;
  // stalk
  ctx.strokeStyle = '#3d6b35'; ctx.lineWidth = 0.17*S; ctx.lineCap='round';
  ctx.beginPath();
  let first = true;
  for(let y=y0;y<=y1;y+=step){ ctx[first?'moveTo':'lineTo'](kx(y)*S, y*S); first=false; }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(40,72,31,.8)'; ctx.lineWidth = 0.06*S;
  ctx.beginPath(); first = true;
  for(let y=y0;y<=y1;y+=step){ ctx[first?'moveTo':'lineTo'](kx(y)*S + 0.04*S, y*S); first=false; }
  ctx.stroke();
  // blades + air bladders, alternating sides, waving
  for(let k=Math.floor(y0/1.1); k<=Math.ceil(y1/1.1); k++){
    const r1 = hash(k*19.3 + baseX*4.3);
    if(r1 < 0.2) continue;
    const y = k*1.1 + (r1-0.5)*0.5;
    if(y < y0 || y > y1 || y > groundY-0.5) continue;
    const side = k%2 ? 1 : -1;
    const x = kx(y);
    const wave = Math.sin(t*0.0014 + k*1.3)*0.25;
    ctx.save();
    ctx.translate(x*S, y*S);
    ctx.rotate(side*(0.9 + wave) - Math.PI/2 + side*Math.PI/2);
    ctx.fillStyle = k%3 ? 'rgba(76,143,71,.85)' : 'rgba(96,163,81,.85)';
    ctx.beginPath();
    ctx.ellipse(side*0.42*S, 0, 0.44*S, 0.11*S, side*0.18, 0, TAU);
    ctx.fill();
    if(r1 > 0.75){                                 // buoyant bladder bulb
      ctx.fillStyle = '#7fc46a';
      ctx.beginPath(); ctx.arc(side*0.14*S, -0.03*S, 0.07*S, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.4)';
      ctx.beginPath(); ctx.arc(side*0.12*S, -0.05*S, 0.025*S, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
}
function branchAbyss(ctx, b, S, t){
  // root rides the swaying kelp stalk (matches kx in drawKelp, incl. time)
  const kx = b.tx + (trunkX(b.y0,b.tx)-b.tx)*0.25
           + Math.sin(b.y0*0.55 + t*0.0011 + b.tx*2)*0.45;
  const pts = branchPts(b, S, kx*S).map(p => ({
    x: p.x, u: p.u,
    y: p.y + Math.sin(p.u*5 + t*0.0016 + b.seed)*0.08*S*p.u,
  }));
  ribbonPath(ctx, pts, S, 0.12, 0.04);
  ctx.fillStyle = 'rgba(76,143,71,.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,72,31,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  // float bulb right under the peg — it's what holds the frond up
  const tip = pts[8];
  ctx.fillStyle = '#8fd47f';
  ctx.beginPath(); ctx.arc(tip.x, tip.y + 0.1*S, 0.13*S, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  ctx.beginPath(); ctx.arc(tip.x - 0.04*S, tip.y + 0.06*S, 0.045*S, 0, TAU); ctx.fill();
}
function frontAbyss(ctx, o){
  for(let i=0;i<34;i++){
    const sp = 0.02 + hash(i*5.3)*0.05;
    const x = wrap(hash(i*5.3+1)*o.w + Math.sin(o.t*0.0016 + i*2.1)*12 - o.camX*o.S*0.5, o.w);
    const y = wrap(hash(i*5.3+2)*o.h - o.t*sp - o.camY*o.S*0.55, o.h);
    const r = 1.2 + hash(i*5.3+3)*3;
    ctx.strokeStyle = `rgba(210,240,255,${0.18 + hash(i*5.3+4)*0.2})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.beginPath(); ctx.arc(x - r*0.3, y - r*0.3, r*0.25, 0, TAU); ctx.fill();
  }
}

// ====================================================================
// registry + entry points
// ====================================================================
const BIOMES = {
  orchard: {label:'Orchard',
    sky: skyOrchard, structure: drawTrunkOrchard, branch: branchOrchard,
    ground: ['#1d2a20', 'rgba(63,143,79,.8)']},
  tundra: {label:'Frostpeak',
    sky: skyTundra, structure: drawSpire, branch: branchTundra,
    front: frontTundra, ground: ['#dfeefc', 'rgba(255,255,255,.9)']},
  cavern: {label:'Crystal cavern',
    sky: skyCavern, structure: drawPillar, branch: branchCavern,
    front: frontCavern, ground: ['#1c1530', 'rgba(101,230,255,.35)']},
  cloudtop: {label:'Cloudtop',
    sky: skyCloudtop, structure: drawBeanstalk, branch: branchCloudtop,
    ground: ['rgba(255,255,255,.85)', 'rgba(255,255,255,.9)']},
  abyss: {label:'Kelp abyss',
    sky: skyAbyss, structure: drawKelp, branch: branchAbyss,
    front: frontAbyss, ground: ['#8a7a55', 'rgba(196,178,128,.9)']},
};
const biomeOf = name => BIOMES[name] || BIOMES.orchard;

// screen space, before the camera transform
function drawSky(ctx, o){
  o = Object.assign({camX:0, camY:0, S:50, t:0, groundY:16}, o);
  biomeOf(o.biome).sky(ctx, o);
}
// inside the camera transform: structures + branches + ground
function draw(ctx, o){
  o = Object.assign({camX:0, viewW:9.6, t:0}, o);
  const B = biomeOf(o.biome);
  const y0 = o.camY - 1, y1 = Math.min(o.camY + o.viewH + 1, o.groundY + 0.4);
  for(const baseX of o.trunks) B.structure(ctx, baseX, y0, y1, o.groundY, o.S, o.t);
  const lo = o.camY - 4, hi = o.camY + o.viewH + 4;
  for(const b of o.branches){
    if(!b || b.y0 < lo || b.y0 > hi) continue;
    B.branch(ctx, b, o.S, o.t);
  }
  groundBand(ctx, o, B.ground[0], B.ground[1]);
}
// screen space, after the camera transform (weather in front of the world)
function drawFront(ctx, o){
  o = Object.assign({camX:0, camY:0, S:50, t:0}, o);
  const B = biomeOf(o.biome);
  if(B.front) B.front(ctx, o);
}

return { Tree: { makeBranch, draw, drawSky, drawFront, trunkX }, BIOMES };
})();

export const { Tree, BIOMES } = _treeModule;
