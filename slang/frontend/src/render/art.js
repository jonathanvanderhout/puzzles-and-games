// art.js — the axolotl character + apple sprites.
// Everything scales to `r`, the physics ball radius in px (headRadius * S).
'use strict';
const TAU = Math.PI*2;

// ====================================================================
// MATERIALS — what a surface is made of. Physics + look in one place,
// shared by the game runtime and the level designer.
// fRule:'min' lets low friction win the contact (ice actually slides);
// rRule:'max' lets high restitution win (bouncy actually launches).
// density matters for dynamic bodies.
// ====================================================================
const MATERIALS = {
  stone:  {label:'Stone',  friction:1.0,  restitution:0.3,  density:2.0, fill:'#22304d', stroke:'#38496b'},
  wood:   {label:'Wood',   friction:1.2,  restitution:0.8,  density:0.7, fill:'#4a3226', stroke:'#6b4a36'},
  ice:    {label:'Ice',    friction:0.04, restitution:0.05, density:0.9, fill:'#274c66', stroke:'#7fd4ff', fRule:'min'},
  bouncy: {label:'Bouncy', friction:0.9,  restitution:0.95, density:0.5, fill:'#5a2440', stroke:'#ff7fa8', rRule:'max'},
  thorns: {label:'☠ Thorns', friction:1.0, restitution:0.2, density:1.5, fill:'#5a2430', stroke:'#a03a50', deadly:true},
};

// spiked fringe around a polygon outline (the deadly THORNS look).
// pts are in px, spikes point outward; S = px per meter. cx,cy are unused now
// (kept for call-site compatibility) — the outward direction comes from the
// polygon winding, which stays correct on concave edges where a centroid test
// would flip a spike inward inside a notch.
function drawSpikeFringe(ctx, pts, cx, cy, S){
  ctx.fillStyle = '#7a3448';
  ctx.strokeStyle = 'rgba(255,140,160,.35)';
  ctx.lineWidth = 1;
  // signed area: its sign fixes which 90° rotation of each edge points outward,
  // consistently for the whole outline regardless of convex/concave.
  let area = 0;
  for(let i=0;i<pts.length;i++){
    const a = pts[i], b = pts[(i+1)%pts.length];
    area += a.x*b.y - b.x*a.y;
  }
  const w = area >= 0 ? 1 : -1;
  const spike = 0.26*S, half = 0.15*S, step = 0.42*S;
  for(let i=0;i<pts.length;i++){
    const a = pts[i], b = pts[(i+1)%pts.length];
    const dx = b.x-a.x, dy = b.y-a.y, len = Math.hypot(dx,dy);
    if(len < 1e-3) continue;
    const ux = dx/len, uy = dy/len;
    const nx = w*uy, ny = -w*ux;                    // outward normal
    // at least one spike per edge — short edges (e.g. a ball's rim facets) used
    // to fall through the stepping loop and get no spikes at all
    const n = Math.max(1, Math.round(len/step));
    const hw = Math.min(half, len/(2*n)*0.9);       // base stays within its slot
    for(let j=0;j<n;j++){
      const d = (j+0.5)/n*len;
      const px = a.x+ux*d, py = a.y+uy*d;
      ctx.beginPath();
      ctx.moveTo(px-ux*hw, py-uy*hw);
      ctx.lineTo(px+nx*spike, py+ny*spike);
      ctx.lineTo(px+ux*hw, py+uy*hw);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
  }
}

// deterministic per-shape RNG — textures are re-drawn every frame, so they
// must come out identical each time or the surface shimmers
function texRng(seed){
  let s = (Math.imul(seed|0, 2654435761) >>> 0) || 1;
  return ()=>{ s ^= s<<13; s ^= s>>>17; s ^= s<<5; s >>>= 0; return s/4294967296; };
}

// ====================================================================
// paintMaterial(ctx, mat, path, b, S, o) — the one shared look for every
// material surface: blocks, designer polygons and material balls all call
// this so the game and the editor render identically.
//   path  Path2D of the shape, in the ctx's current coordinate space
//   b     {x0,y0,x1,y1} the path's bounds (px) — drives gradients + texture
//   S     px per metre, so texture features keep their world size
//   o.round  the shape is a disc (wood switches to end-grain rings)
//   o.seed   texture variation seed; defaults to one derived from the bounds
// Flat fill → clipped texture → outline stroke. Deliberately no lighting
// (no gradients, bevels or sheens) — the game's look is flat + textured.
// ====================================================================
function paintMaterial(ctx, mat, path, b, S, o={}){
  const M = MATERIALS[mat] || MATERIALS.stone;
  const w = b.x1-b.x0, h = b.y1-b.y0;
  if(!(w > 0 && h > 0)) return;
  const R = texRng(o.seed !== undefined
    ? Math.round(o.seed*97.7)
    : Math.round(b.x0*7.13 + b.y0*13.7 + w*29.3 + h*31.7));

  ctx.fillStyle = M.fill; ctx.fill(path);

  ctx.save();
  ctx.clip(path);
  ctx.lineCap = 'round';

  if(mat === 'stone'){
    // mineral speckle, light and dark
    const n = Math.min(26, Math.max(6, Math.round(w*h/(S*S)*2.5)));
    for(let i=0;i<n;i++){
      const x = b.x0 + R()*w, y = b.y0 + R()*h, r = S*(0.02 + R()*0.035);
      ctx.fillStyle = R() < 0.45 ? 'rgba(190,210,245,.07)' : 'rgba(8,12,26,.18)';
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
    // a few hairline cracks wandering downward
    ctx.strokeStyle = 'rgba(8,12,26,.35)'; ctx.lineWidth = 1;
    const cracks = Math.min(4, Math.max(1, Math.round(w*h/(S*S*2.5))));
    for(let i=0;i<cracks;i++){
      let x = b.x0 + (0.15 + R()*0.7)*w, y = b.y0 + (0.05 + R()*0.4)*h;
      let a = Math.PI*(0.3 + R()*0.4);
      ctx.beginPath(); ctx.moveTo(x, y);
      const segs = 3 + Math.floor(R()*3);
      for(let j=0;j<segs;j++){
        a += (R()-0.5)*1.1;
        x += Math.cos(a)*S*(0.15 + R()*0.3);
        y += Math.abs(Math.sin(a))*S*(0.15 + R()*0.3);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
  else if(mat === 'wood' && o.round){
    // end grain: growth rings + radial shakes + an off-centre knot, so a
    // rolling log's spin stays readable
    const cx = (b.x0+b.x1)/2, cy = (b.y0+b.y1)/2, r = Math.min(w, h)/2;
    ctx.strokeStyle = 'rgba(20,12,8,.4)'; ctx.lineWidth = 1.2;
    for(const f of [0.78, 0.55, 0.33]){
      ctx.beginPath(); ctx.arc(cx, cy, r*f, 0, TAU); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(20,12,8,.28)'; ctx.lineWidth = 1;
    for(let i=0;i<3;i++){
      const a = R()*TAU;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a)*r*0.15, cy + Math.sin(a)*r*0.15);
      ctx.lineTo(cx + Math.cos(a)*r*0.95, cy + Math.sin(a)*r*0.95);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(20,12,8,.5)';
    ctx.beginPath(); ctx.arc(cx + r*0.3, cy - r*0.12, r*0.1, 0, TAU); ctx.fill();
  }
  else if(mat === 'wood'){
    const along = w >= h;                        // planks run the long way
    const span  = along ? w : h, thick = along ? h : w;
    // wavering grain lines running with the planks
    ctx.strokeStyle = 'rgba(20,12,8,.28)'; ctx.lineWidth = 1;
    const rows = Math.min(10, Math.max(2, Math.round(thick/(0.22*S))));
    for(let i=0;i<rows;i++){
      const c0  = (along ? b.y0 : b.x0) + (i+0.5)/rows*thick + (R()-0.5)*0.08*S;
      const amp = (0.5 + R())*0.03*S, ph = R()*TAU, fr = (2 + R()*3)*TAU/span;
      const steps = Math.min(20, Math.max(6, Math.round(span/(0.35*S))));
      ctx.beginPath();
      for(let j=0;j<=steps;j++){
        const u = (along ? b.x0 : b.y0) + j/steps*span;
        const v = c0 + Math.sin(u*fr + ph)*amp;
        if(along) j ? ctx.lineTo(u, v) : ctx.moveTo(u, v);
        else      j ? ctx.lineTo(v, u) : ctx.moveTo(v, u);
      }
      ctx.stroke();
    }
    // plank seams across, each with a light bevel edge (the door's trick)
    const pitch = Math.max(0.55*S, span/10);
    for(let p = (along?b.x0:b.y0) + pitch; p < (along?b.x1:b.y1) - 2; p += pitch){
      ctx.strokeStyle = 'rgba(20,10,6,.5)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if(along){ ctx.moveTo(p, b.y0); ctx.lineTo(p, b.y1); }
      else     { ctx.moveTo(b.x0, p); ctx.lineTo(b.x1, p); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,220,170,.10)'; ctx.lineWidth = 1;
      ctx.beginPath();
      if(along){ ctx.moveTo(p+1.2, b.y0); ctx.lineTo(p+1.2, b.y1); }
      else     { ctx.moveTo(b.x0, p+1.2); ctx.lineTo(b.x1, p+1.2); }
      ctx.stroke();
    }
    // the odd knot
    const knots = Math.min(2, Math.max(0, Math.round(w*h/(S*S*1.2) * (0.4 + R()*0.6))));
    for(let i=0;i<knots;i++){
      const kx = b.x0 + (0.15 + R()*0.7)*w, ky = b.y0 + (0.2 + R()*0.6)*h;
      const kr = S*(0.05 + R()*0.04);
      ctx.strokeStyle = 'rgba(20,10,6,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(kx, ky, kr*1.6, kr, 0.3, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(20,10,6,.45)';
      ctx.beginPath(); ctx.ellipse(kx, ky, kr*0.8, kr*0.5, 0.3, 0, TAU); ctx.fill();
    }
  }
  else if(mat === 'ice'){
    // internal fractures — slanted streaks, some forked
    ctx.strokeStyle = 'rgba(200,240,255,.3)'; ctx.lineWidth = 1.5;
    const nst = Math.min(6, Math.max(2, Math.round(w/(1.1*S))));
    for(let i=0;i<nst;i++){
      const x = b.x0 + (i + 0.2 + R()*0.6)/nst*w, lean = h*0.35;
      ctx.beginPath(); ctx.moveTo(x, b.y1); ctx.lineTo(x + lean, b.y0);
      if(R() < 0.6){                            // a short branch off the middle
        const u = 0.35 + R()*0.3;
        ctx.moveTo(x + lean*u, b.y1 - h*u);
        ctx.lineTo(x + lean*u - S*(0.12 + R()*0.15), b.y1 - h*u - S*(0.1 + R()*0.15));
      }
      ctx.stroke();
    }
    // frost sparkles
    ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 1;
    const ns = Math.min(6, Math.max(2, Math.round(w*h/(S*S*1.5))));
    for(let i=0;i<ns;i++){
      const x = b.x0 + R()*w, y = b.y0 + R()*h, sr = S*(0.028 + R()*0.03);
      ctx.beginPath();
      ctx.moveTo(x-sr, y); ctx.lineTo(x+sr, y);
      ctx.moveTo(x, y-sr); ctx.lineTo(x, y+sr);
      ctx.stroke();
    }
  }
  else if(mat === 'bouncy'){
    // soft candy stripes
    ctx.strokeStyle = 'rgba(255,127,168,.10)';
    ctx.lineWidth = Math.max(4, S*0.16);
    const pitch = Math.max(S*0.5, (w+h)/30);
    for(let x = b.x0 - h; x < b.x1; x += pitch){
      ctx.beginPath(); ctx.moveTo(x, b.y1); ctx.lineTo(x + h, b.y0); ctx.stroke();
    }
  }
  else if(mat === 'thorns'){
    // dark mottling + curling bramble scratches with barbs — the surface
    // itself should look unfriendly, not just the fringe
    ctx.fillStyle = 'rgba(20,8,14,.18)';
    const nm = Math.min(10, Math.max(3, Math.round(w*h/(S*S*1.2))));
    for(let i=0;i<nm;i++){
      ctx.beginPath();
      ctx.ellipse(b.x0 + R()*w, b.y0 + R()*h, S*(0.08 + R()*0.1), S*(0.05 + R()*0.07), R()*TAU, 0, TAU);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(200,90,115,.25)'; ctx.lineWidth = 1;
    const nt = Math.min(16, Math.max(4, Math.round(w*h/(S*S*0.8))));
    for(let i=0;i<nt;i++){
      const x = b.x0 + R()*w, y = b.y0 + R()*h, a = R()*TAU, len = S*(0.15 + R()*0.25);
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a+0.6)*len*0.6, y + Math.sin(a+0.6)*len*0.6,
                           x + Math.cos(a)*len,         y + Math.sin(a)*len);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a)*len*0.6, y + Math.sin(a)*len*0.6);
      ctx.lineTo(x + Math.cos(a)*len*0.6 + Math.cos(a+1.9)*len*0.25,
                 y + Math.sin(a)*len*0.6 + Math.sin(a+1.9)*len*0.25);
      ctx.stroke();
    }
  }

  ctx.restore();

  ctx.strokeStyle = M.stroke; ctx.lineWidth = 1.5; ctx.stroke(path);
  if(mat === 'bouncy'){                          // springy inner glow
    ctx.strokeStyle = 'rgba(255,127,168,.5)'; ctx.lineWidth = 3.5; ctx.stroke(path);
  }
}

// ====================================================================
// drawAxolotl(ctx, opts)
//   x, y      px — centre of the physics ball
//   r         px — physics ball radius; art scales to it
//   t         ms — clock for ambient animation (breathing, gill sway, blink)
//   state     'resting' | 'aiming' | 'flying' | 'grounded' | 'win' | 'ko'
//   tongue    {x,y} px | null — peg / anchor the tongue is holding (replaces the rope)
//   tension   0..1  — aiming pull; straightens the tongue, squashes the body,
//                     puts on the determined face
//   vx, vy    px/s  — velocity while flying: tilt, stretch, gills stream back
//   showTongue        master toggle (the "no tongue" art variant)
//   seed      any number — de-syncs ambient animation between instances
// ====================================================================
function drawAxolotl(ctx, o){
  const r = o.r, state = o.state || 'resting';
  const T = (o.t||0)*0.001 + (o.seed||0)*7.31;
  const tension = Math.min(Math.max(o.tension||0, 0), 1);
  const vx = o.vx||0, vy = o.vy||0;
  const speed = Math.hypot(vx, vy);
  const hasTongue = o.showTongue !== false && !!o.tongue && state !== 'ko';

  // ---------------- pose per state ----------------
  let ang = 0, sx = 1, sy = 1, flip = 1;
  let gillDrift = {x:0, y:0}, gillSpread = 1;
  let legSplay = 0.3, legLen = 1, tailMode = 'idle';
  let eyes = 'dot', mouth = 'smile';
  const bph = (T + 0.9) % 4.1;
  let blink = bph < 0.22 ? Math.sin(bph/0.22*Math.PI) : 0;

  if(state === 'resting'){
    ang = Math.sin(T*1.6)*0.06;
    sy = 1 + Math.sin(T*2.1)*0.025; sx = 2 - sy;          // breathing
    gillDrift = {x: Math.sin(T*1.1)*0.12, y: 0};
    if(hasTongue) mouth = 'open';
  }
  else if(state === 'aiming'){
    if(o.tongue){
      const a = Math.atan2(o.tongue.y-o.y, o.tongue.x-o.x);
      ang = Math.sin(a + Math.PI/2)*0.35*tension;          // lean into the pull
    }
    sy = 1 + 0.16*tension; sx = 1 - 0.11*tension;          // stretched on the line
    gillSpread = 1 - 0.3*tension;                          // gills pin back
    eyes = 'narrow'; mouth = hasTongue ? 'open' : 'tight';
    blink = 0;
  }
  else if(state === 'flying'){
    flip = vx < -20 ? -1 : 1;
    const tilt = Math.atan2(vy, Math.abs(vx) || 1);
    ang = tilt*0.5*flip;
    const st = Math.min(speed/700, 1)*0.22;
    sx = 1 + st; sy = 1 - st*0.7;
    const gs = Math.min(speed/350, 1);
    gillDrift = {x: -0.9*gs, y: 0.1*gs};                   // streaming behind
    legSplay = 0; legLen = 0.45;                           // tucked in
    tailMode = 'flying';
    mouth = 'open'; blink = 0;                             // wheee
  }
  else if(state === 'grounded'){
    sy = 0.88 + Math.sin(T*2.3)*0.02; sx = 2 - sy;         // squashed flat, breathing
    legSplay = 0.55; tailMode = 'grounded';
    gillDrift = {x: Math.sin(T*1.3)*0.1, y: -0.05};
  }
  else if(state === 'win'){
    const b = Math.abs(Math.sin(T*3.4));
    sy = 1 + b*0.09; sx = 1 - b*0.055;
    ang = Math.sin(T*3.4)*0.06;
    gillDrift = {x: Math.sin(T*4)*0.2, y: -0.15};          // gills perk up
    eyes = 'happy'; mouth = 'open';
  }
  else if(state === 'ko'){
    ang = 0.14; sy = 0.9; sx = 1.1;
    gillDrift = {x: 0.05, y: 0.85};                        // gills wilt
    legSplay = 0.8; legLen = 0.8;
    eyes = 'x'; mouth = 'o'; blink = 0;
  }

  // mouth in world space (local (0, .34) through the same transform) — the
  // tongue is drawn last, in world space, so it lies over the body
  const mw = {
    x: o.x - Math.sin(ang)*0.34*sy*r,
    y: o.y + Math.cos(ang)*0.34*sy*r
  };

  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate(ang);
  ctx.scale(r*sx*flip, r*sy);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  axTail(ctx, T, tailMode);
  axGills(ctx, gillSpread, gillDrift, T);
  axLegs(ctx, legSplay, legLen, r);
  axBody(ctx, r);
  axFace(ctx, eyes, mouth, blink, r);

  ctx.restore();

  if(hasTongue) axTongue(ctx, mw, o.tongue, tension, r);
  else if(state === 'ko') axTongueLimp(ctx, mw, r, flip);
}

// ---- pieces (unit space: body radius = 1) --------------------------
function axBody(c, r){
  const g = c.createRadialGradient(-0.35,-0.4,0.1, 0,0,1.12);
  g.addColorStop(0,'#ffe2ee'); g.addColorStop(.55,'#f9bcd7'); g.addColorStop(1,'#ee9ac0');
  c.fillStyle = g;
  c.beginPath(); c.arc(0,0,1,0,TAU); c.fill();
  c.fillStyle = 'rgba(255,238,246,.5)';                      // soft belly
  c.beginPath(); c.ellipse(0,0.48,0.6,0.32,0,0,TAU); c.fill();
  c.strokeStyle = 'rgba(255,255,255,.3)'; c.lineWidth = 0.055; // rim light
  c.beginPath(); c.arc(0,0,0.9,-2.35,-0.85); c.stroke();
  if(r >= 18){                                               // speckles at bigger sizes
    c.fillStyle = 'rgba(255,255,255,.18)';
    for(const [px,py,pr] of [[-0.5,-0.42,0.05],[-0.14,-0.62,0.04],[0.3,-0.55,0.055],[0.58,-0.3,0.04]]){
      c.beginPath(); c.arc(px,py,pr,0,TAU); c.fill();
    }
  }
}

function axFrond(c, bx, by, dirA, len, drift, T, ph){
  const N = 6, pts = [];
  for(let i=0;i<=N;i++){
    const u = i/N, sw = Math.sin(T*2.2 + ph + u*2)*0.05*u;
    pts.push({
      x: bx + Math.cos(dirA)*len*u - Math.sin(dirA)*sw + drift.x*u*u*0.6,
      y: by + Math.sin(dirA)*len*u + Math.cos(dirA)*sw + drift.y*u*u*0.6
    });
  }
  // feathery barbs with pale tips
  for(const u of [0.3, 0.55, 0.8]){
    const i = Math.round(u*N), p = pts[i];
    let tx = pts[i+1].x-pts[i-1].x, ty = pts[i+1].y-pts[i-1].y;
    const tl = Math.hypot(tx,ty)||1; tx/=tl; ty/=tl;
    const bl = len*0.42*(1-u*0.55);
    for(const s of [-1,1]){
      let dx = -ty*s + tx*0.5, dy = tx*s + ty*0.5;
      const dl = Math.hypot(dx,dy); dx/=dl; dy/=dl;
      c.strokeStyle = '#f78fb8'; c.lineWidth = 0.055;
      c.beginPath(); c.moveTo(p.x,p.y); c.lineTo(p.x+dx*bl, p.y+dy*bl); c.stroke();
      c.fillStyle = '#ffc9de';
      c.beginPath(); c.arc(p.x+dx*bl, p.y+dy*bl, 0.033, 0, TAU); c.fill();
    }
  }
  // tapered stalk
  c.strokeStyle = '#e26f9c';
  c.lineWidth = 0.09;
  c.beginPath(); c.moveTo(pts[0].x,pts[0].y);
  for(let i=1;i<=N;i++) c.lineTo(pts[i].x,pts[i].y);
  c.stroke();
  c.lineWidth = 0.13;
  c.beginPath(); c.moveTo(pts[0].x,pts[0].y); c.lineTo(pts[2].x,pts[2].y); c.stroke();
  c.fillStyle = '#ffc9de';
  c.beginPath(); c.arc(pts[N].x,pts[N].y,0.05,0,TAU); c.fill();
}

function axGills(c, spread, drift, T){
  // the signature: three feathery fronds per side, fanned from behind the head
  for(const s of [-1,1]){
    for(let i=0;i<3;i++){
      const bA = -Math.PI/2 + s*(0.45 + i*0.4);
      const dA = -Math.PI/2 + s*(0.35 + i*0.6)*spread;
      axFrond(c, Math.cos(bA)*0.86, Math.sin(bA)*0.86, dA,
              [0.58,0.66,0.52][i], drift, T, i*1.7 + (s+1)*2.4);
    }
  }
}

function axLegs(c, splay, lenF, r){
  c.strokeStyle = '#f2a2c4';
  for(const s of [-1,1]){
    // stubby front leg
    let a = Math.PI/2 - s*splay;
    const fx = s*0.38, fy = 0.72, fl = 0.3*lenF;
    c.lineWidth = 0.2;
    c.beginPath(); c.moveTo(fx,fy); c.lineTo(fx+Math.cos(a)*fl, fy+Math.sin(a)*fl); c.stroke();
    if(r >= 20 && lenF > 0.6){                       // comically small toes
      c.fillStyle = '#ef98bd';
      for(let f=-1; f<=1; f++){
        const ta = a + f*0.5;
        c.beginPath();
        c.arc(fx+Math.cos(a)*fl+Math.cos(ta)*0.06, fy+Math.sin(a)*fl+Math.sin(ta)*0.06, 0.045, 0, TAU);
        c.fill();
      }
    }
    // hind foot peeking out the side
    a = Math.PI/2 - s*(0.55 + splay*0.9);
    c.lineWidth = 0.16;
    c.beginPath(); c.moveTo(s*0.74,0.40);
    c.lineTo(s*0.74+Math.cos(a)*0.24*lenF, 0.40+Math.sin(a)*0.24*lenF); c.stroke();
  }
}

function axTail(c, T, mode){
  const wag = Math.sin(T*3.1)*0.1;
  let tipX = -1.32, tipY = 0.34+wag, top = 0.16, bot = 0.52;
  if(mode === 'flying'){ tipX = -1.58; tipY = 0.05 + Math.sin(T*9)*0.14; top = 0.0; bot = 0.45; }
  if(mode === 'grounded'){ tipX = -1.35; tipY = 0.55 + wag*0.4; top = 0.3; bot = 0.62; }
  // translucent fin membrane, then the fleshy core
  c.fillStyle = 'rgba(250,178,210,.5)';
  c.beginPath();
  c.moveTo(-0.6, top-0.08);
  c.quadraticCurveTo((tipX-0.6)*0.55, top-0.24, tipX, tipY);
  c.quadraticCurveTo((tipX-0.6)*0.55, bot+0.18, -0.6, bot+0.08);
  c.closePath(); c.fill();
  c.fillStyle = '#f4a8c8';
  c.beginPath();
  c.moveTo(-0.6, top+0.06);
  c.quadraticCurveTo(-1.0, (top+bot)/2-0.14, tipX, tipY);
  c.quadraticCurveTo(-1.0, (top+bot)/2+0.16, -0.6, bot-0.04);
  c.closePath(); c.fill();
}

function axFace(c, eyes, mouth, blink, r){
  for(const s of [-1,1]){
    c.save(); c.translate(s*0.36, -0.16);
    if(eyes === 'x'){
      c.strokeStyle = '#241420'; c.lineWidth = 0.07;
      c.beginPath();
      c.moveTo(-0.1,-0.1); c.lineTo(0.1,0.1);
      c.moveTo(0.1,-0.1);  c.lineTo(-0.1,0.1);
      c.stroke();
    } else if(eyes === 'happy'){
      c.strokeStyle = '#241420'; c.lineWidth = 0.075;
      c.beginPath(); c.arc(0, 0.06, 0.13, Math.PI, TAU); c.stroke();
    } else {
      const open = (eyes === 'narrow' ? 0.55 : 1)*(1-blink);
      c.scale(1, Math.max(0.12, open));
      c.fillStyle = '#241420';
      c.beginPath(); c.arc(0,0,0.14,0,TAU); c.fill();
      c.fillStyle = 'rgba(255,255,255,.9)';
      c.beginPath(); c.arc(-0.045,-0.05,0.05,0,TAU); c.fill();
      c.fillStyle = 'rgba(255,255,255,.55)';
      c.beginPath(); c.arc(0.05,0.05,0.026,0,TAU); c.fill();
    }
    c.restore();
    if(eyes === 'narrow'){                                    // determined brows
      c.strokeStyle = '#c76a92'; c.lineWidth = 0.05;
      c.beginPath(); c.moveTo(s*0.22,-0.36); c.lineTo(s*0.5,-0.29); c.stroke();
    }
  }
  // permanent blush
  c.fillStyle = 'rgba(255,110,155,.4)';
  for(const s of [-1,1]){ c.beginPath(); c.ellipse(s*0.6,0.1,0.15,0.1,0,0,TAU); c.fill(); }
  // mouth
  if(mouth === 'open'){
    c.fillStyle = '#7c2f50';
    c.beginPath(); c.ellipse(0,0.33,0.14,0.16,0,0,TAU); c.fill();
    c.fillStyle = '#ff7fa8';
    c.beginPath(); c.ellipse(0,0.41,0.09,0.065,0,0,TAU); c.fill();
  } else if(mouth === 'o'){
    c.fillStyle = '#7c2f50';
    c.beginPath(); c.ellipse(0,0.32,0.08,0.09,0,0,TAU); c.fill();
  } else if(mouth === 'tight'){
    c.strokeStyle = '#b25577'; c.lineWidth = 0.07;
    c.beginPath(); c.arc(0,0.18,0.2,0.5,Math.PI-0.5); c.stroke();
  } else {
    // the famous gentle upturned smile
    c.strokeStyle = '#b25577'; c.lineWidth = 0.07;
    c.beginPath(); c.arc(0,0.1,0.3,0.35,Math.PI-0.35); c.stroke();
  }
}

// tongue in world space: a straight taut line from mouth to anchor,
// thinning as aiming tension rises. This IS the rope.
function axTongue(ctx, mouth, target, tension, r){
  const w = Math.max(2.2, r*0.2)*(1 - 0.35*tension);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#d6497e'; ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(mouth.x,mouth.y); ctx.lineTo(target.x,target.y); ctx.stroke();
  ctx.strokeStyle = '#ff7fa8'; ctx.lineWidth = w*0.55;
  ctx.beginPath(); ctx.moveTo(mouth.x,mouth.y); ctx.lineTo(target.x,target.y); ctx.stroke();
  // sticky pad wrapped over the anchor
  ctx.fillStyle = '#ff5c8d';
  ctx.beginPath(); ctx.arc(target.x,target.y, Math.max(3, r*0.24), 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  ctx.beginPath(); ctx.arc(target.x-r*0.06, target.y-r*0.06, Math.max(1.2, r*0.08), 0, TAU); ctx.fill();
}

function axTongueLimp(ctx, mouth, r, flip){
  ctx.strokeStyle = '#ff7fa8'; ctx.lineWidth = Math.max(2, r*0.16); ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(mouth.x, mouth.y);
  ctx.quadraticCurveTo(mouth.x + flip*r*0.22, mouth.y + r*0.3, mouth.x + flip*r*0.3, mouth.y + r*0.55);
  ctx.stroke();
}

// ====================================================================
// drawAppleSprite(ctx, x, y, r, opts) — the pegs.
//   r      px — visual apple radius
//   fade   0..1 — falling/harvested apples fade out
//   angle  rad — tumble while falling
// ====================================================================
// drawWoodPeg — a sawn-off branch stub seen end-on: sturdy, permanent.
function drawWoodPeg(ctx, x, y, r, o={}){
  ctx.save();
  ctx.translate(x, y);
  if(o.fade !== undefined) ctx.globalAlpha = Math.max(0, Math.min(1, o.fade));
  ctx.rotate(o.angle || 0);
  const g = ctx.createRadialGradient(-r*0.3,-r*0.3, r*0.2, 0,0, r);
  g.addColorStop(0,'#a5805f'); g.addColorStop(.7,'#7a5a3e'); g.addColorStop(1,'#4a3226');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  ctx.strokeStyle = '#3a291d'; ctx.lineWidth = Math.max(1.5, r*0.18); ctx.stroke();
  // growth rings + a knot
  ctx.strokeStyle = 'rgba(58,41,29,.55)'; ctx.lineWidth = 1;
  for(const f of [0.62, 0.35]){ ctx.beginPath(); ctx.arc(0,0,r*f,0,TAU); ctx.stroke(); }
  ctx.fillStyle = 'rgba(58,41,29,.7)';
  ctx.beginPath(); ctx.arc(r*0.12,-r*0.06, r*0.09, 0, TAU); ctx.fill();
  ctx.restore();
}

// drawWindApple — an airy, translucent-blue apple full of wind. Collecting
// one grants puff charges.
function drawWindApple(ctx, x, y, r, o={}){
  ctx.save();
  ctx.translate(x, y);
  if(o.fade !== undefined) ctx.globalAlpha = Math.max(0, Math.min(1, o.fade));
  ctx.rotate(o.angle || 0);
  // stem + pale leaf
  ctx.strokeStyle = '#4e7d8a'; ctx.lineWidth = Math.max(1.5, r*0.2); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0,-r*0.7); ctx.quadraticCurveTo(r*0.15,-r*1.2, r*0.35,-r*1.45); ctx.stroke();
  ctx.fillStyle = '#8fd4e8';
  ctx.beginPath(); ctx.ellipse(r*0.62,-r*1.22, r*0.5, r*0.26, -0.5, 0, TAU); ctx.fill();
  // fruit — sky-blue and glassy
  const g = ctx.createRadialGradient(-r*0.35,-r*0.35, r*0.15, 0,0, r*1.15);
  g.addColorStop(0,'#eaf9ff'); g.addColorStop(.45,'#8fd0f2'); g.addColorStop(1,'#4c8fc4');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  // swirl of trapped wind
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = Math.max(1.2, r*0.13);
  ctx.beginPath(); ctx.arc(-r*0.05, r*0.05, r*0.45, -0.7, 2.4); ctx.stroke();
  ctx.beginPath(); ctx.arc(r*0.18, -r*0.05, r*0.2, 0.6, 3.6); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.6)';
  ctx.beginPath(); ctx.ellipse(-r*0.4,-r*0.45, r*0.22, r*0.34, -0.6, 0, TAU); ctx.fill();
  ctx.restore();
}

// ====================================================================
// Coins — collected by flying THROUGH them (not attachment points).
//   red  coin → scores like an apple      blue coin → grants puffs
// Both spin around their vertical axis; pass {spin} to animate, {fade}/{angle}
// to tumble away once harvested (same treatment as a picked apple).
// ====================================================================
function starPath(ctx, r0, r1, n){
  ctx.beginPath();
  for(let i=0;i<n*2;i++){
    const a = i/(n*2)*TAU - Math.PI/2, rr = i%2 ? r1 : r0;
    ctx[i?'lineTo':'moveTo'](Math.cos(a)*rr, Math.sin(a)*rr);
  }
  ctx.closePath();
}
// a simple leaf, nodding to the apples/tree the coins hang among
function leafMark(ctx, r){
  ctx.beginPath();
  ctx.moveTo(0, r*0.5);
  ctx.quadraticCurveTo( r*0.42, r*0.05, 0, -r*0.5);
  ctx.quadraticCurveTo(-r*0.42, r*0.05, 0,  r*0.5);
  ctx.closePath();
}
function coinFace(ctx, x, y, r, o, c){
  ctx.save();
  ctx.translate(x, y);
  const a = o.fade!==undefined ? Math.max(0, Math.min(1, o.fade)) : 1;
  ctx.globalAlpha = a;
  ctx.rotate(o.angle || 0);

  // spin around the vertical axis. cos<0 means we're looking at the reverse,
  // so front and back get different emblems and the light flips — that plus the
  // edge peeking out to one side is what actually reads as a turning coin.
  const spin  = o.spin || 0;
  const cf    = Math.cos(spin);
  const front = cf >= 0;
  const sx    = Math.max(0.06, Math.abs(cf));   // disc narrows as it turns edge-on
  // the faces sit half the coin's thickness in front of its axis, so the one
  // we see slides sideways as it turns — enters one side, exits the other.
  // That sweep is what makes the spin read as a full turn instead of a rock.
  const ex    = r * 0.14 * Math.sin(spin);
  const faceX = front ? ex : -ex;

  // --- coin thickness: the milled edge showing behind the face ---
  ctx.save();
  ctx.scale(sx + Math.abs(ex)/r, 1);            // wide enough to trail the face
  ctx.fillStyle = c.edge;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  ctx.restore();

  // --- the face we're looking at ---
  ctx.save();
  ctx.translate(faceX, 0);
  ctx.scale(sx, 1);
  ctx.fillStyle = c.rim;                                  // milled rim
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  // light comes from the side the coin faces, so the two faces catch it from
  // opposite corners
  const lx = front ? -0.32 : 0.32;
  const g = ctx.createRadialGradient(r*lx,-r*0.34, r*0.12, 0,0, r*0.9);
  g.addColorStop(0, c.face1); g.addColorStop(1, c.face2);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r*0.8,0,TAU); ctx.fill();
  ctx.strokeStyle = c.rimHi; ctx.lineWidth = Math.max(1, r*0.1);   // rim sheen
  ctx.beginPath(); ctx.arc(0,0,r*0.88, front?-2.5:-1.1, front?-0.4:1.0); ctx.stroke();

  // emblem — a unique device on each face
  ctx.fillStyle = c.mark; ctx.strokeStyle = c.mark;
  ctx.lineCap = 'round';
  if(front){
    if(c.wind){                                           // swirl of trapped wind
      ctx.lineWidth = Math.max(1.3, r*0.13);
      ctx.beginPath(); ctx.arc(-r*0.05, r*0.03, r*0.33, -0.6, 2.3); ctx.stroke();
      ctx.beginPath(); ctx.arc(r*0.14,-r*0.05, r*0.15, 0.6, 3.5); ctx.stroke();
    } else {                                              // embossed star
      starPath(ctx, r*0.46, r*0.2, 5); ctx.fill();
    }
  } else {
    if(c.wind){                                           // three radiating gusts
      ctx.lineWidth = Math.max(1.2, r*0.11);
      for(let i=-1;i<=1;i++){ ctx.beginPath(); ctx.arc(-r*0.18, i*r*0.26, r*0.3, -0.85, 0.85); ctx.stroke(); }
    } else {                                              // a leaf
      leafMark(ctx, r*0.66); ctx.fill();
      ctx.strokeStyle = c.face2; ctx.lineWidth = Math.max(0.8, r*0.05);
      ctx.beginPath(); ctx.moveTo(0,-r*0.3); ctx.lineTo(0,r*0.3); ctx.stroke();   // vein
    }
  }

  ctx.globalAlpha = a*0.6; ctx.fillStyle = '#fff';        // glint, on the lit side
  const gx = front ? -0.34 : 0.34;
  ctx.beginPath(); ctx.ellipse(r*gx,-r*0.36, r*0.15, r*0.24, front?-0.6:0.6, 0, TAU); ctx.fill();
  ctx.restore();

  ctx.restore();
}
function drawCoin(ctx, x, y, r, o={}){
  coinFace(ctx, x, y, r, o,
    {rim:'#b9841c', edge:'#6b4a12', rimHi:'#ffe694', face1:'#ff7b62', face2:'#c0242f', mark:'#ffe0a8'});
}
function drawWindCoin(ctx, x, y, r, o={}){
  coinFace(ctx, x, y, r, o,
    {rim:'#3d7ba3', edge:'#244f66', rimHi:'#cdefff', face1:'#e8faff', face2:'#4f93c8', mark:'#ffffff', wind:true});
}

// ---- teleport portals ----
// Warm ring pair — deliberately NOT the exit vortex's blue spiral. Both ends
// of a pair share a colour; extra pairs cycle the palette.
const PORTAL_COLS = ['#ff9d5c', '#c07bff', '#ffd75c', '#7bffc9'];
function drawPortalRing(ctx, x, y, r, col, spin){
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = col; ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2.5, r*0.14);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(1.8, r*0.1);
  ctx.rotate(spin);
  ctx.beginPath(); ctx.arc(0, 0, r*0.62, 0, Math.PI*1.2); ctx.stroke();
  ctx.rotate(-3.4*spin);
  ctx.beginPath(); ctx.arc(0, 0, r*0.32, Math.PI, Math.PI*2.1); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();
}

// drawMaterialBall — a designer circle made of a MATERIAL (the round sibling of
// the polygons; NOT the enemy ball). r and (x,y) in px; o.S = px per metre so
// the thorn fringe scales like the polygon one; o.angle = live body rotation.
function drawMaterialBall(ctx, x, y, r, mat, o={}){
  const M = MATERIALS[mat] || MATERIALS.stone;
  const S = o.S || r*2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(o.angle || 0);
  if(mat === 'thorns'){
    // spikes around the rim, rotating with the body
    const pts = [];
    for(let i=0;i<16;i++){ const a = i/16*TAU; pts.push({x:Math.cos(a)*r, y:Math.sin(a)*r}); }
    drawSpikeFringe(ctx, pts, 0, 0, S);
  }
  // texture in body-local space so it rides the roll; seed only from r — the
  // live translation can't feed the seed or the texture reshuffles every frame
  const path = new Path2D(); path.arc(0, 0, r, 0, TAU);
  paintMaterial(ctx, mat, path, {x0:-r, y0:-r, x1:r, y1:r}, S, {round:true, seed:r});
  if(mat !== 'wood' && mat !== 'thorns'){
    // a faint spoke so a spinning ball actually looks like it's spinning
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = M.stroke; ctx.lineWidth = Math.max(1, r*0.08); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(r*0.2, 0); ctx.lineTo(r*0.85, 0); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// drawPinJoint — the art for a spinner's fixed anchor: a metal strut from the
// pin out to the body's centre (visible when the pin sits outside the shape)
// and an axle plate over the pin. A motor-driven axle gets an amber gear ring
// that turns with the body so "driven" reads at a glance.
// All coords in px; S = px per metre; o.spin = body rotation (rad).
function drawPinJoint(ctx, px, py, bx, by, S, o={}){
  const d = Math.hypot(bx-px, by-py);
  if(d > 0.06*S){
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#39415a'; ctx.lineWidth = Math.max(3, S*0.12);
    ctx.beginPath(); ctx.moveTo(px,py); ctx.lineTo(bx,by); ctx.stroke();
    ctx.strokeStyle = '#5a6584'; ctx.lineWidth = Math.max(1.4, S*0.05);
    ctx.beginPath(); ctx.moveTo(px,py); ctx.lineTo(bx,by); ctx.stroke();
    // a smaller cap where the strut bolts onto the body
    ctx.fillStyle = '#39415a';
    ctx.beginPath(); ctx.arc(bx, by, Math.max(2.5, S*0.09), 0, TAU); ctx.fill();
  }
  const r = Math.max(4, S*0.16);
  if(o.motor){
    // gear teeth around the axle, rotating with the drive
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(o.spin || 0);
    ctx.strokeStyle = '#ffd75c'; ctx.lineWidth = Math.max(2, S*0.07); ctx.lineCap = 'butt';
    for(let i=0;i<6;i++){
      const a = i/6*TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a)*r, Math.sin(a)*r);
      ctx.lineTo(Math.cos(a)*(r + S*0.09), Math.sin(a)*(r + S*0.09));
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.fillStyle = '#242b3d';
  ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = o.motor ? '#ffd75c' : '#8a94ad'; ctx.lineWidth = Math.max(1.5, S*0.05);
  ctx.stroke();
  ctx.fillStyle = o.motor ? '#ffd75c' : '#8a94ad';
  ctx.beginPath(); ctx.arc(px, py, Math.max(1.5, r*0.3), 0, TAU); ctx.fill();
}

// drawEnemyBall — the enemy critter family, dispatched on o.kind:
//   passive (default) — the grumpy spiked boulder
//   rolly   — same boulder plus an amber motor tread (amber = driven,
//             matching the spinner-axle convention)
//   ghost   — a translucent floater with a wavy skirt (o.t animates the
//             waft, o.face aims the pupils at the player)
//   jumper  — a spring-legged pouncer; o.charge (0→1) crouches it and
//             o.aim {x,y} draws the wind-up telegraph toward the player
// All kept muted so hazards don't out-shout the apples and the player.
function drawEnemyBall(ctx, x, y, r, o={}){
  const kind = o.kind || 'passive';
  if(kind==='ghost') return drawGhostEnemy(ctx, x, y, r, o);
  if(kind==='jumper') return drawJumperEnemy(ctx, x, y, r, o);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(o.angle || 0);
  // ring of sharp spikes poking past the rim — reads as "deadly", and they
  // sweep visibly as the ball rolls. Drawn first so the body overlaps their base.
  const N = 9;
  ctx.fillStyle = '#7a3448';
  ctx.strokeStyle = 'rgba(255,140,160,.35)';
  ctx.lineWidth = Math.max(1, r*0.05);
  ctx.lineJoin = 'miter';
  for(let i=0;i<N;i++){
    const a = i/N*TAU, tip = r*1.38, half = 0.36/N*TAU;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a-half)*r*0.9, Math.sin(a-half)*r*0.9);
    ctx.lineTo(Math.cos(a)*tip, Math.sin(a)*tip);
    ctx.lineTo(Math.cos(a+half)*r*0.9, Math.sin(a+half)*r*0.9);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
  }
  const g = ctx.createRadialGradient(-r*0.3,-r*0.35, r*0.2, 0,0, r*1.1);
  g.addColorStop(0,'#8a4a5c'); g.addColorStop(.6,'#5e2f42'); g.addColorStop(1,'#3c1d2c');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  ctx.strokeStyle = '#2a1420'; ctx.lineWidth = Math.max(1.5, r*0.1); ctx.stroke();
  if(kind==='rolly'){
    // amber tread lugs between the spikes — the game's "motor-driven" colour,
    // sweeping with the roll so the drive reads at a glance
    ctx.strokeStyle = '#ffd75c'; ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(1.5, r*0.09);
    for(let i=0;i<N;i++){
      const a = (i+0.5)/N*TAU;
      ctx.beginPath(); ctx.arc(0, 0, r*0.88, a-0.13, a+0.13); ctx.stroke();
    }
    // and a hub ring low on the face (clear of the eyes) — the axle
    ctx.lineWidth = Math.max(1.2, r*0.07);
    ctx.globalAlpha = 0.8;
    ctx.beginPath(); ctx.arc(0, r*0.55, r*0.24, 0, TAU); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // off-centre dimple so the spin is readable while it rolls
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath(); ctx.arc(0, r*0.55, r*0.16, 0, TAU); ctx.fill();
  // angry eyes + brows
  ctx.lineCap = 'round';
  for(const s of [-1,1]){
    ctx.fillStyle = '#f4e6d8';
    ctx.beginPath(); ctx.ellipse(s*r*0.32, -r*0.15, r*0.2, r*0.24, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#241420';
    ctx.beginPath(); ctx.arc(s*r*0.28, -r*0.1, r*0.1, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#241420'; ctx.lineWidth = Math.max(1.2, r*0.09);
    ctx.beginPath(); ctx.moveTo(s*r*0.1, -r*0.48); ctx.lineTo(s*r*0.5, -r*0.32); ctx.stroke();
  }
  // grumpy mouth
  ctx.strokeStyle = '#241420'; ctx.lineWidth = Math.max(1.2, r*0.09);
  ctx.beginPath(); ctx.arc(0, r*0.42, r*0.22, Math.PI+0.5, TAU-0.5); ctx.stroke();
  ctx.restore();
}

// ghost enemy: a pale translucent floater — dome top, wavy skirt below,
// hollow eyes tracking the player. o.t (ticks) drives the waft; o.face
// (−1/0/1) slides the pupils toward the player.
function drawGhostEnemy(ctx, x, y, r, o={}){
  const t = o.t || 0;
  ctx.save();
  ctx.translate(x, y + Math.sin(t*0.05)*r*0.1);   // idle bob
  ctx.globalAlpha *= 0.82;
  // body: half-disc dome + a skirt whose hem ripples with t
  ctx.beginPath();
  ctx.arc(0, 0, r, Math.PI, TAU);
  const scallops = 3, w = 2*r/scallops;
  for(let i=0;i<scallops;i++){
    const x0 = r - i*w;
    const dip = r*(0.9 + Math.sin(t*0.08 + i*2.4)*0.08);
    ctx.quadraticCurveTo(x0 - w*0.25, dip, x0 - w*0.5, r*0.6);
    ctx.quadraticCurveTo(x0 - w*0.75, r*0.42, x0 - w, r*0.6);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(178,197,235,0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(225,235,255,0.75)';
  ctx.lineWidth = Math.max(1.2, r*0.07);
  ctx.stroke();
  // hollow eyes, pupils drifting toward the player
  const px = (o.face || 0) * r * 0.09;
  ctx.fillStyle = '#2a3050';
  for(const s of [-1,1]){
    ctx.beginPath(); ctx.ellipse(s*r*0.34, -r*0.12, r*0.17, r*0.22, 0, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = '#dfe8ff';
  for(const s of [-1,1]){
    ctx.beginPath(); ctx.arc(s*r*0.34 + px, -r*0.08, r*0.06, 0, TAU); ctx.fill();
  }
  // a small "oooo" mouth
  ctx.strokeStyle = '#2a3050'; ctx.lineWidth = Math.max(1.2, r*0.08);
  ctx.beginPath(); ctx.arc(0, r*0.28, r*0.12, 0, TAU); ctx.stroke();
  ctx.restore();
}

// jumper enemy: the boulder-critter on spring legs. o.charge (0→1) crouches
// the body onto compressing springs; o.aim {x,y} (unit vector) draws the
// wind-up telegraph — a line of dots toward the player that brightens as
// the launch nears. Telegraph is drawn before the body rotation so it always
// points at the player in world space.
function drawJumperEnemy(ctx, x, y, r, o={}){
  const ch = Math.max(0, Math.min(o.charge || 0, 1));
  ctx.save();
  ctx.translate(x, y);
  if(o.aim && ch > 0){
    ctx.save();
    ctx.rotate(Math.atan2(o.aim.y, o.aim.x));
    ctx.fillStyle = `rgba(255,176,102,${0.2 + ch*0.6})`;
    for(let i=0;i<4;i++){
      ctx.beginPath();
      ctx.arc(r*1.6 + i*r*0.8, 0, r*(0.08 + ch*0.05), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
  // spring legs: zigzags that compress as the crouch deepens. Drawn before
  // the body rotation so the feet always plant downward while the boulder-body
  // still rolls — otherwise the feet would spin up over the head.
  const legTop = r*0.55, legLen = r*(0.75 - ch*0.4);
  ctx.strokeStyle = '#8a94ad'; ctx.lineWidth = Math.max(1.5, r*0.11);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for(const s of [-1,1]){
    const lx = s*r*0.48;
    ctx.beginPath();
    ctx.moveTo(lx, legTop);
    ctx.lineTo(lx + s*r*0.18, legTop + legLen*0.33);
    ctx.lineTo(lx - s*r*0.10, legTop + legLen*0.66);
    ctx.lineTo(lx + s*r*0.12, legTop + legLen);
    ctx.stroke();
    // foot pad
    ctx.fillStyle = '#39415a';
    ctx.beginPath();
    ctx.ellipse(lx + s*r*0.12, legTop + legLen, r*0.2, r*0.1, 0, 0, TAU);
    ctx.fill();
  }
  ctx.rotate(o.angle || 0);
  // body squashes into the crouch
  ctx.translate(0, r*0.22*ch);
  ctx.scale(1 + 0.16*ch, 1 - 0.24*ch);
  const g = ctx.createRadialGradient(-r*0.3,-r*0.35, r*0.2, 0,0, r*1.1);
  g.addColorStop(0,'#8a4a5c'); g.addColorStop(.6,'#5e2f42'); g.addColorStop(1,'#3c1d2c');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  ctx.strokeStyle = '#2a1420'; ctx.lineWidth = Math.max(1.5, r*0.1); ctx.stroke();
  // lighter belly so the pounce-crouch reads
  ctx.fillStyle = 'rgba(244,230,216,0.25)';
  ctx.beginPath(); ctx.ellipse(0, r*0.5, r*0.45, r*0.28, 0, 0, TAU); ctx.fill();
  // eyes: wide and locked on while aiming, pupils leading along the aim
  const ax = o.aim ? o.aim.x*r*0.07 : 0, ay = o.aim ? o.aim.y*r*0.05 : 0;
  for(const s of [-1,1]){
    ctx.fillStyle = '#f4e6d8';
    ctx.beginPath();
    ctx.ellipse(s*r*0.32, -r*0.15, r*0.2, r*(0.24 + ch*0.06), 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#241420';
    ctx.beginPath(); ctx.arc(s*r*0.28 + ax, -r*0.1 + ay, r*0.1, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#241420'; ctx.lineWidth = Math.max(1.2, r*0.09);
    ctx.beginPath();
    ctx.moveTo(s*r*0.1, -r*(0.48 - ch*0.06)); ctx.lineTo(s*r*0.5, -r*(0.32 + ch*0.06));
    ctx.stroke();
  }
  // tight little mouth — it's concentrating
  ctx.strokeStyle = '#241420'; ctx.lineWidth = Math.max(1.2, r*0.09);
  ctx.beginPath(); ctx.moveTo(-r*0.14, r*0.4); ctx.lineTo(r*0.14, r*0.4); ctx.stroke();
  ctx.restore();
}

function drawAppleSprite(ctx, x, y, r, o={}){
  ctx.save();
  ctx.translate(x, y);
  if(o.fade !== undefined) ctx.globalAlpha = Math.max(0, Math.min(1, o.fade));
  ctx.rotate(o.angle || 0);
  // stem + leaf
  ctx.strokeStyle = '#5b3d22'; ctx.lineWidth = Math.max(1.5, r*0.2); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0,-r*0.7); ctx.quadraticCurveTo(r*0.15,-r*1.2, r*0.35,-r*1.45); ctx.stroke();
  ctx.fillStyle = '#4e9e57';
  ctx.beginPath(); ctx.ellipse(r*0.62,-r*1.22, r*0.5, r*0.26, -0.5, 0, TAU); ctx.fill();
  // fruit
  const g = ctx.createRadialGradient(-r*0.35,-r*0.35, r*0.15, 0,0, r*1.15);
  g.addColorStop(0,'#ff8f74'); g.addColorStop(.45,'#ee4b4b'); g.addColorStop(1,'#b3242f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0,0,r,0,TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  ctx.beginPath(); ctx.ellipse(-r*0.4,-r*0.45, r*0.22, r*0.34, -0.6, 0, TAU); ctx.fill();
  ctx.restore();
}

// The level exit: a round burrow door set into the world — the frog going home.
// Closed, it breathes a soft warm seam-glow so it still reads as "get here"; on a
// win it swings open on a left hinge and pours friendly yellow light out. `open`
// runs 0→1 over the win beat; `t` drives the idle beacon pulse. Everything is
// screen-space (ex,ey,R already in px), so both the game and the designer can
// share it — the designer just passes its own camera scale.
function drawDoor(ctx, ex, ey, R, t, open){
  ctx.save();

  // warm light — an always-on beacon that swells into a friendly yellow flood as
  // the door opens (this is the win celebration; replaces the old confetti burst)
  const beacon = 0.14 + Math.sin(t*0.05)*0.05;
  const glow = beacon + open*0.9;
  const gr = R*(1.4 + open*1.8);
  const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, gr);
  g.addColorStop(0,   `rgba(255,226,140,${Math.min(glow,0.95)})`);
  g.addColorStop(0.5, `rgba(255,208,92,${glow*0.5})`);
  g.addColorStop(1,   'rgba(255,208,92,0)');
  ctx.fillStyle=g;
  ctx.beginPath(); ctx.arc(ex,ey,gr,0,7); ctx.fill();

  // soft ground shadow so the doorway sits *in* the bank instead of floating on it
  ctx.beginPath(); ctx.ellipse(ex, ey+R*1.02, R*1.25, R*0.32, 0, 0, 7);
  ctx.fillStyle='rgba(20,14,6,0.28)'; ctx.fill();

  // earthy frame — now a lit ring: sun from upper-left, shade at lower-right
  const fw = R*0.18;
  const fg = ctx.createLinearGradient(ex-R, ey-R, ex+R, ey+R);
  fg.addColorStop(0,'#6b5733'); fg.addColorStop(0.5,'#4a3b24'); fg.addColorStop(1,'#2e2413');
  ctx.beginPath(); ctx.arc(ex,ey,R*1.05,0,7);
  ctx.lineWidth=fw; ctx.strokeStyle=fg; ctx.stroke();

  // rough fieldstones set around the frame (deterministic, no per-frame jitter)
  for(let i=0;i<9;i++){
    const a = i*0.698 + 0.3;
    const sr = R*(0.10 + ((i*7)%3)*0.02);
    const sx = ex + Math.cos(a)*R*1.05, sy = ey + Math.sin(a)*R*1.05;
    const lit = 0.5 - Math.cos(a - 2.35)*0.35; // brighter toward upper-left
    ctx.beginPath(); ctx.ellipse(sx, sy, sr*1.25, sr, a, 0, 7);
    ctx.fillStyle=`rgba(${96+lit*70|0},${80+lit*58|0},${52+lit*36|0},0.95)`;
    ctx.fill();
    ctx.strokeStyle='rgba(30,22,10,0.5)'; ctx.lineWidth=1; ctx.stroke();
  }

  // the doorway mouth — a dark recess with real depth falloff
  const mouth = ctx.createRadialGradient(ex, ey, R*0.2, ex, ey, R);
  mouth.addColorStop(0,'#1a140d'); mouth.addColorStop(0.8,'#241c14'); mouth.addColorStop(1,'#0f0b06');
  ctx.beginPath(); ctx.arc(ex,ey,R,0,7);
  ctx.fillStyle=mouth; ctx.fill();

  // warm interior glimpsed through the opening
  ctx.save();
  ctx.beginPath(); ctx.arc(ex,ey,R*0.94,0,7); ctx.clip();
  const ig=ctx.createRadialGradient(ex-R*0.25, ey-R*0.2, 0, ex, ey, R);
  ig.addColorStop(0, `rgba(255,238,175,${0.3+open*0.65})`);
  ig.addColorStop(1, 'rgba(110,82,38,0.12)');
  ctx.fillStyle=ig; ctx.fillRect(ex-R,ey-R,R*2,R*2);
  // faint light rays fanning out as it opens
  if(open>0.05){
    ctx.globalAlpha = open*0.35;
    for(let i=-2;i<=2;i++){
      const ra = i*0.35 + Math.sin(t*0.02)*0.04;
      ctx.save(); ctx.translate(ex,ey); ctx.rotate(ra);
      const rg = ctx.createLinearGradient(0,0,R,0);
      rg.addColorStop(0,'rgba(255,240,180,0.5)'); rg.addColorStop(1,'rgba(255,240,180,0)');
      ctx.fillStyle=rg;
      ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(R, -R*0.09); ctx.lineTo(R, R*0.09);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // the round wooden door, swinging open on a left hinge (x-scale toward the jamb)
  const swing = 1 - open*0.92;
  if(swing > 0.02){
    ctx.save();
    ctx.translate(ex-R, ey); ctx.scale(swing, 1); ctx.translate(R, 0);
    const dr = R*0.94;

    // cast shadow of the door onto the recess as it swings inward
    ctx.beginPath(); ctx.arc(dr*0.12, dr*0.05, dr, 0, 7);
    ctx.fillStyle=`rgba(10,7,3,${0.25+open*0.3})`; ctx.fill();

    ctx.save();
    ctx.beginPath(); ctx.arc(0,0,dr,0,7); ctx.clip();
    // woody planks with a mossy green wash — reads across every biome
    const wg = ctx.createLinearGradient(-dr,-dr,dr,dr);
    wg.addColorStop(0,'#7a663c'); wg.addColorStop(0.45,'#6d5a34'); wg.addColorStop(1,'#443719');
    ctx.fillStyle=wg; ctx.fillRect(-dr,-dr,dr*2,dr*2);
    ctx.fillStyle='rgba(92,120,58,0.14)'; ctx.fillRect(-dr,-dr,dr*2,dr*2);

    // subtle wood grain — wavering vertical strokes between the seams
    ctx.strokeStyle='rgba(46,36,18,0.28)'; ctx.lineWidth=1;
    for(let gx=-dr*0.85; gx<dr; gx+=dr*0.14){
      ctx.beginPath();
      for(let gy=-dr; gy<=dr; gy+=dr*0.2){
        const wob = Math.sin(gy*0.05 + gx*0.7)*dr*0.02;
        gy===-dr ? ctx.moveTo(gx+wob,gy) : ctx.lineTo(gx+wob,gy);
      }
      ctx.stroke();
    }
    // vertical plank seams, each with a light edge so planks read as bevelled
    for(let px=-dr*0.6; px<dr; px+=dr*0.5){
      ctx.strokeStyle='rgba(38,28,14,0.5)'; ctx.lineWidth=1.5;
      ctx.beginPath(); ctx.moveTo(px,-dr); ctx.lineTo(px,dr); ctx.stroke();
      ctx.strokeStyle='rgba(255,230,170,0.12)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(px+1.5,-dr); ctx.lineTo(px+1.5,dr); ctx.stroke();
    }
    // two horizontal ledger bands with highlight + iron studs
    for(const by of [-dr*0.45, dr*0.45]){
      ctx.strokeStyle='rgba(28,20,9,0.55)'; ctx.lineWidth=4;
      ctx.beginPath(); ctx.moveTo(-dr,by); ctx.lineTo(dr,by); ctx.stroke();
      ctx.strokeStyle='rgba(255,230,170,0.1)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(-dr,by-2.5); ctx.lineTo(dr,by-2.5); ctx.stroke();
      for(let sx=-dr*0.55; sx<dr; sx+=dr*0.55){
        ctx.beginPath(); ctx.arc(sx,by,dr*0.035,0,7);
        ctx.fillStyle='#2b241a'; ctx.fill();
        ctx.beginPath(); ctx.arc(sx-dr*0.01,by-dr*0.01,dr*0.015,0,7);
        ctx.fillStyle='rgba(255,225,160,0.35)'; ctx.fill();
      }
    }
    // top-left sheen + bottom-right shade to curve the door surface
    const sh = ctx.createRadialGradient(-dr*0.35,-dr*0.4,0,-dr*0.35,-dr*0.4,dr*1.6);
    sh.addColorStop(0,'rgba(255,240,190,0.18)'); sh.addColorStop(0.5,'rgba(255,240,190,0)');
    sh.addColorStop(1,'rgba(15,10,4,0.35)');
    ctx.fillStyle=sh; ctx.fillRect(-dr,-dr,dr*2,dr*2);
    ctx.restore();

    // door rim: dark outer line + inner bevel highlight
    ctx.beginPath(); ctx.arc(0,0,dr,0,7);
    ctx.strokeStyle='#2c2312'; ctx.lineWidth=2.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(0,0,dr-2.5,0,7);
    ctx.strokeStyle='rgba(255,230,170,0.15)'; ctx.lineWidth=1; ctx.stroke();

    // brass knob, centred hobbit-style — now with backplate, shading and a glint
    ctx.beginPath(); ctx.arc(0,0,R*0.15,0,7);
    ctx.fillStyle='rgba(20,14,6,0.35)'; ctx.fill();          // backplate shadow
    const kg = ctx.createRadialGradient(-R*0.03,-R*0.035,0, 0,0, R*0.11);
    kg.addColorStop(0,'#ffe9a0'); kg.addColorStop(0.5,'#e8c15a'); kg.addColorStop(1,'#9a7524');
    ctx.beginPath(); ctx.arc(0,0,R*0.1,0,7);
    ctx.fillStyle=kg; ctx.fill();
    ctx.strokeStyle='#8a6a1e'; ctx.lineWidth=1; ctx.stroke();
    ctx.beginPath(); ctx.arc(-R*0.035,-R*0.04,R*0.02,0,7);   // specular glint
    ctx.fillStyle='rgba(255,255,235,0.85)'; ctx.fill();

    // hinge straps on the left jamb, selling the swing direction
    ctx.fillStyle='#33291a';
    for(const hy of [-dr*0.45, dr*0.45]){
      ctx.beginPath();
      ctx.moveTo(-dr,hy-dr*0.05); ctx.lineTo(-dr*0.55,hy);
      ctx.lineTo(-dr,hy+dr*0.05); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}

// Unlock-gate badge: a flat pill pinned on a gated shape showing how many
// points it still needs before it vanishes. Screen-space (x,y,px in pixels)
// and shared by the game and the designer so a gate reads the same in both.
function drawGateBadge(ctx, x, y, px, n){
  const txt = String(n);
  ctx.save();
  ctx.translate(x, y);
  ctx.font = `700 ${Math.round(px*1.3)}px system-ui,sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(txt).width;
  const ar = px*0.5;                          // mini-apple radius
  const cw = ar*2 + px*0.35 + tw;             // apple + gap + count
  const hw = cw/2 + px*0.75, hh = px*0.95;
  ctx.fillStyle = 'rgba(16,20,32,.85)';
  ctx.strokeStyle = 'rgba(255,143,116,.8)';
  ctx.lineWidth = Math.max(1, px*0.12);
  ctx.beginPath();
  if(ctx.roundRect) ctx.roundRect(-hw, -hh, hw*2, hh*2, hh);
  else ctx.rect(-hw, -hh, hw*2, hh*2);
  ctx.fill(); ctx.stroke();
  // tiny flat apple — badge scale is too small for the sprite's shading
  const ax = -cw/2 + ar;
  ctx.fillStyle = '#ee4b4b';
  ctx.beginPath(); ctx.arc(ax, px*0.1, ar, 0, TAU); ctx.fill();
  ctx.fillStyle = '#4e9e57';
  ctx.beginPath(); ctx.ellipse(ax + ar*0.4, -ar*0.95, ar*0.5, ar*0.28, -0.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffe6da';
  ctx.fillText(txt, cw/2 - tw/2, px*0.1);
  ctx.restore();
}

export {
  MATERIALS, PORTAL_COLS, paintMaterial,
  drawSpikeFringe, drawAxolotl, drawWoodPeg, drawWindApple,
  drawCoin, drawWindCoin, drawPortalRing, drawEnemyBall, drawAppleSprite,
  drawMaterialBall, drawPinJoint, drawDoor, drawGateBadge,
};
