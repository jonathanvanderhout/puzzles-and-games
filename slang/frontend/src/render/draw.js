// -------------------------------------------------------------------
// Rendering — every-frame canvas drawing: the biome sky/trees (tree.js), the
// obstacle blocks, spikes, polygons, portals, coins, apples, particles, the
// aim/trajectory overlays, and the axolotl itself.
// -------------------------------------------------------------------
import { G } from '../state.js';
import { P } from '../config/params.js';
import { ctx, W, H, S, mx, my, DT, SPIKE_H, PORTAL_R } from '../core.js';
import { Tree } from './tree.js';
import {
  MATERIALS, PORTAL_COLS,
  drawSpikeFringe, drawAxolotl, drawWoodPeg, drawWindApple,
  drawCoin, drawWindCoin, drawPortalRing, drawEnemyBall, drawAppleSprite,
  drawMaterialBall, drawPinJoint,
} from './art.js';
import { clampAim } from '../game/mechanics.js';

// fly-mode spike block: a dark slab fringed with thorns on every side, matching
// the ground-thorn palette so it reads instantly as "deadly, don't touch"
export function drawFlySpike(s){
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

export function drawBlock(b){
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

export function drawPolyBody(pb){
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

export function drawVortex(wx, wy, spin){
  const ex=wx*S, ey=wy*S;
  for(let i=3;i>=0;i--){
    ctx.beginPath();
    ctx.arc(ex,ey,10+i*7,spin*(i+1)*0.4, spin*(i+1)*0.4 + Math.PI*1.6);
    ctx.strokeStyle=`rgba(120,180,255,${0.15+i*0.12})`; ctx.lineWidth=3; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(ex,ey,P.exitRadius*S,0,7);
  ctx.strokeStyle='rgba(120,180,255,.12)'; ctx.lineWidth=1; ctx.stroke();
}

export function draw(now){
  ctx.clearRect(0,0,W,H);
  // biome sky: gradient + far parallax (clouds, ridges, auroras, rays…)
  Tree.drawSky(ctx, {w:W, h:H, camX: G.camX, camY: G.camY, S, groundY:G.lvlH, biome: G.biome, t:now});
  ctx.save();
  ctx.translate(-G.camX*S, -G.camY*S);    // camera (x scrolls only in big levels)

  // the support structures — trunks/spires/kelp climb the world, one branch per peg
  Tree.draw(ctx, {camX: G.camX, camY: G.camY, viewW:mx(), viewH:my(), groundY:G.lvlH,
                  trunks:G.TRUNKS, S, branches: G.branches, biome: G.biome, t:now});

  if(G.gameMode==='endless'){
    // altitude markers
    ctx.font='11px system-ui,sans-serif'; ctx.textAlign='left';
    for(let h=10; h<100000; h+=10){
      const yw = G.baseY - h;
      if(yw > G.camY + my()) continue;
      if(yw < G.camY) break;
      ctx.setLineDash([6,8]);
      ctx.strokeStyle='rgba(255,255,255,.07)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(0,yw*S); ctx.lineTo(G.lvlW*S,yw*S); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle='rgba(255,255,255,.25)';
      ctx.fillText(`${h} m`, G.camX*S + 8, yw*S - 4);
    }
    // thorns along the ground — span the whole floor (0..lvlW) so they stay put
    // when fly mode scrolls horizontally; off-screen spikes are just clipped
    const tip = (my()-SPIKE_H)*S, base = my()*S, w = 0.6*S, end = G.lvlW*S;
    ctx.beginPath();
    ctx.moveTo(0, base);
    for(let x=0; x<end; x+=w){ ctx.lineTo(x+w/2, tip); ctx.lineTo(x+w, base); }
    ctx.closePath();
    ctx.fillStyle='#7a3448'; ctx.fill();
    ctx.strokeStyle='rgba(255,140,160,.35)'; ctx.lineWidth=1; ctx.stroke();
  }

  // obstacle blocks (levels)
  for(const b of G.blocks) drawBlock(b);

  // fly-mode spike blocks (drawn before coins so a coin in the gap reads clearly)
  for(const s of G.spikes) drawFlySpike(s);

  // designer polygons — drawn at their live physics pose
  for(const pb of G.polyBodies) drawPolyBody(pb);

  // material balls, at their live pose (rotation shows via the material marks)
  for(const bb of G.ballBodies){
    const bt = bb.body.translation();
    drawMaterialBall(ctx, bt.x*S, bt.y*S, (bb.def.r||0.6)*S, bb.def.mat,
                     {angle: bb.body.rotation(), S});
  }

  // spinner pins over their shapes so the strut + axle read as the connection
  for(const pb of [...G.polyBodies, ...G.ballBodies]){
    if(pb.def.body!=='dynamic' || !pb.def.pin) continue;
    const d = pb.def, bt = pb.body.translation(), rot = pb.body.rotation();
    if(d.att){
      // arm rig: strut from the pin to the attachment point (which rides the
      // body), then the attachment axle bracketed onto the shape
      const cs = Math.cos(rot), sn = Math.sin(rot);
      const lx = d.att.x-pb.base.x, ly = d.att.y-pb.base.y;
      const ax = bt.x + lx*cs - ly*sn, ay = bt.y + lx*sn + ly*cs;
      drawPinJoint(ctx, d.pin.x*S, d.pin.y*S, ax*S, ay*S, S,
                   {motor: !!(d.motor && d.motor.speed),
                    spin: Math.atan2(ay-d.pin.y, ax-d.pin.x)});
      drawPinJoint(ctx, ax*S, ay*S, bt.x*S, bt.y*S, S,
                   {motor: !!(d.attMotor && d.attMotor.speed), spin: rot});
    } else {
      drawPinJoint(ctx, d.pin.x*S, d.pin.y*S, bt.x*S, bt.y*S, S,
                   {motor: !!(d.motor && d.motor.speed), spin: rot});
    }
  }

  // enemy balls, tumbling at their live physics pose
  for(const cb of G.circleBodies){
    const bt = cb.body.translation();
    drawEnemyBall(ctx, bt.x*S, bt.y*S, (cb.def.r||0.45)*S, {angle: cb.body.rotation()});
  }

  // teleport portals — warm rings, one colour per pair
  for(let i=0;i<G.portals.length;i++){
    const col = PORTAL_COLS[i%PORTAL_COLS.length];
    for(const end of [G.portals[i].a, G.portals[i].b])
      drawPortalRing(ctx, end.x*S, end.y*S, PORTAL_R*S, col, G.ticks*0.04);
  }

  // exit vortex (levels)
  if(G.exit) drawVortex(G.exit.x, G.exit.y, G.ticks*0.03);

  // trail behind the flying axolotl
  for(const q of G.trail){
    ctx.beginPath(); ctx.arc(q.x*S, q.y*S, P.headRadius*S*q.life*0.55, 0, 7);
    ctx.fillStyle = `rgba(255,159,196,${q.life*0.22})`; ctx.fill();
  }

  // apples (the pegs)
  for(const p of G.pegs){
    const sprite = p.type==='wind' ? drawWindApple : drawAppleSprite;
    if(p.dead){
      if(p.fade > 0) sprite(ctx, p.x*S, p.y*S, 10, {fade:p.fade, angle:(1-p.fade)*3});
      continue;
    }
    if(p.type === 'wood') drawWoodPeg(ctx, p.x*S, p.y*S, 9);
    else sprite(ctx, p.x*S, p.y*S, 10);
    if(p===G.state.peg && (G.state.mode==='resting' || G.state.mode==='aiming')){
      const pulse = 15 + Math.sin(G.ticks*0.06)*1.5;
      ctx.beginPath(); ctx.arc(p.x*S, p.y*S, pulse, 0, 7);
      ctx.strokeStyle='rgba(255,220,160,.3)'; ctx.lineWidth=1.5; ctx.stroke();
    }
  }

  // coins — grabbed by flying through, so they spin to read as "pick me up"
  for(const c of G.coins){
    const sprite = c.type==='wind' ? drawWindCoin : drawCoin;
    if(c.dead){
      if(c.fade > 0) sprite(ctx, c.x*S, c.y*S, 10, {fade:c.fade, angle:(1-c.fade)*4});
    } else {
      sprite(ctx, c.x*S, c.y*S, 10, {spin: G.ticks*0.05 + c.x});
    }
  }

  // wind streaks — short trailing lines along the gust direction
  ctx.lineCap = 'round';
  for(const w of G.winds){
    ctx.beginPath();
    ctx.moveTo((w.x - w.vx*0.14)*S, (w.y - w.vy*0.14)*S);
    ctx.lineTo(w.x*S, w.y*S);
    ctx.strokeStyle = `rgba(220,240,255,${Math.min(w.life,1)*0.5})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // particles
  for(const p of G.particles){
    ctx.globalAlpha = p.life;
    ctx.beginPath(); ctx.arc(p.x*S, p.y*S, 2.5+p.life*2, 0, 7);
    ctx.fillStyle = p.color; ctx.fill();
  }
  ctx.globalAlpha = 1;

  const t = G.head.translation();
  const hx=t.x*S, hy=t.y*S;

  // AI's chosen apple gets a pulsing marker while it lines up the shot
  if(G.autoPlan){
    const p = G.autoPlan.target;
    ctx.beginPath(); ctx.setLineDash([4,4]);
    ctx.arc(p.x*S, p.y*S, 16 + Math.sin(G.ticks*0.15)*2, 0, 7);
    ctx.strokeStyle='rgba(255,215,120,.8)'; ctx.lineWidth=2; ctx.stroke();
    ctx.setLineDash([]);
  }

  // aim trajectory preview (mirrors real launch + gravity + air drag);
  // no guide in endless mode — you climb on skill alone (the AI shows its work)
  if(G.state.mode==='aiming' && (G.gameMode!=='endless' || G.autoPlan)){
    const peg=G.state.peg, a=clampAim();
    let dx=peg.x-a.x, dy=peg.y-a.y, d=Math.hypot(dx,dy)||1e-3;
    const tension=Math.min(Math.max(d-G.state.restLen,0),P.maxStretch);
    if(tension>=0.05){
      let vx=(dx/d)*tension*P.launch, vy=(dy/d)*tension*P.launch;
      let px=a.x, py=a.y;
      const damp = 1/(1+P.airDrag*DT);
      ctx.beginPath(); ctx.moveTo(px*S,py*S);
      for(let i=0;i<80;i++){
        vy += P.gravity*DT; vx*=damp; vy*=damp;
        px += vx*DT; py += vy*DT;
        ctx.lineTo(px*S,py*S);
        if(px<0||px>G.lvlW||py>G.lvlH) break;
        if(G.gameMode!=='endless' && py<0) break;
      }
      ctx.setLineDash([4,6]); ctx.strokeStyle='rgba(255,255,255,.35)'; ctx.lineWidth=2; ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // grounded: pulsing ring shows it's grabbable in place
  if(G.state.mode==='grounded'){
    ctx.beginPath(); ctx.setLineDash([5,5]);
    ctx.arc(hx, hy, P.headRadius*S + 7 + Math.sin(G.ticks*0.1)*2, 0, 7);
    ctx.strokeStyle='rgba(142,240,160,.5)'; ctx.lineWidth=2; ctx.stroke();
    ctx.setLineDash([]);
  }

  // the axolotl — its tongue replaces the rope
  {
    let axState = 'grounded', tongue = null, tension = 0;
    if(G.state.mode==='resting' || G.state.mode==='aiming'){
      axState = G.state.mode;
      tongue = {x: G.state.peg.x*S, y: G.state.peg.y*S};
      const d = Math.hypot(t.x-G.state.peg.x, t.y-G.state.peg.y);
      tension = G.state.mode==='aiming'
        ? Math.min(Math.max((d - G.state.restLen)/P.maxStretch, 0), 1)
        : Math.min(Math.max((d - P.hang)/1.2, 0), 1);   // hard-catch stretch
    } else if(G.state.mode==='flying'){
      axState = 'flying';
    } else if(G.state.mode==='done'){
      axState = G.state.result==='win' ? 'win' : 'ko';
    }
    const v = G.head.linvel();
    drawAxolotl(ctx, {
      x: hx, y: hy, r: P.headRadius*S, t: now,
      state: axState, tongue, tension,
      vx: v.x*S, vy: v.y*S, seed: 0
    });
  }

  ctx.restore();   // camera

  // biome weather in front of the world (snow / spores / bubbles)
  Tree.drawFront(ctx, {w:W, h:H, camX: G.camX, camY: G.camY, S, biome: G.biome, t:now});

  // wind-puff charges — one pip per remaining tap (screen space, top-left)
  {
    ctx.font = '15px system-ui,sans-serif'; ctx.textAlign = 'left';
    ctx.globalAlpha = G.puffs > 0 ? 1 : 0.35;
    ctx.fillText('💨', 10, 26);
    const shown = Math.min(G.puffs, 20);
    for(let i=0;i<shown;i++){
      ctx.fillStyle = 'rgba(160,215,255,.9)';
      ctx.fillRect(34 + i*9, 14, 6, 12);
    }
    if(G.puffs > 20){
      ctx.fillStyle = 'rgba(160,215,255,.9)';
      ctx.font = '12px system-ui,sans-serif';
      ctx.fillText(`+${G.puffs-20}`, 34 + 20*9 + 4, 25);
    }
    ctx.globalAlpha = 1;
  }

  // big levels: when the vortex is off-screen, point the way (screen space)
  if(G.exit && G.state.mode!=='done'){
    const ex=(G.exit.x-G.camX)*S, ey=(G.exit.y-G.camY)*S;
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
