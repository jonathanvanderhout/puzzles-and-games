// -------------------------------------------------------------------
// Rendering — every-frame canvas drawing: the biome sky/trees (tree.js), the
// obstacle blocks, spikes, polygons, portals, coins, apples, particles, the
// aim/trajectory overlays, and the axolotl itself.
// -------------------------------------------------------------------
import { G } from '../state.js';
import { P } from '../config/params.js';
import { ctx, W, H, S, mx, my, DT, SPIKE_H, PORTAL_R, FLY } from '../core.js';
import { Tree } from './tree.js';
import {
  PORTAL_COLS, paintMaterial,
  drawSpikeFringe, drawAxolotl, drawWoodPeg, drawWindApple,
  drawCoin, drawWindCoin, drawPortalRing, drawEnemyBall, drawAppleSprite,
  drawMaterialBall, drawPinJoint, drawDoor, drawGateBadge,
} from './art.js';
import { clampAim } from '../game/mechanics.js';
import { levelScore } from '../ui/hud.js';
import { makeSprite } from './sprites.js';

// pre-rendered sprites for anything a level can hold dozens of — the coins'
// spin bakes to a 48-cell loop, the rest are a single cell each
const SPR = {
  coin:      makeSprite((c,r,ph)=>drawCoin(c,0,0,r,{spin:ph}),     {r:10, pad:1.35, frames:48}),
  windCoin:  makeSprite((c,r,ph)=>drawWindCoin(c,0,0,r,{spin:ph}), {r:10, pad:1.35, frames:48}),
  apple:     makeSprite((c,r)=>drawAppleSprite(c,0,0,r),           {r:10, pad:1.8}),
  windApple: makeSprite((c,r)=>drawWindApple(c,0,0,r),             {r:10, pad:1.8}),
  woodPeg:   makeSprite((c,r)=>drawWoodPeg(c,0,0,r),               {r:9,  pad:1.4}),
};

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
  const slab = new Path2D(); slab.rect(x, y, w, h);
  paintMaterial(ctx, 'thorns', slab, {x0:x, y0:y, x1:x+w, y1:y+h}, S, {seed: s.base ? s.base.x*57.3 + s.base.y*91.7 : undefined});
  ctx.restore();
}

export function drawBlock(b){
  const x=(b.x-b.hw)*S, y=(b.y-b.hh)*S, w=b.hw*2*S, h=b.hh*2*S;
  const path = new Path2D();
  if(path.roundRect) path.roundRect(x, y, w, h, 5); else path.rect(x, y, w, h);
  paintMaterial(ctx, b.mat, path, {x0:x, y0:y, x1:x+w, y1:y+h}, S);
}

export function drawPolyBody(pb){
  const t = pb.body.translation(), rot = pb.body.rotation();
  ctx.save();
  ctx.translate(t.x*S, t.y*S);
  ctx.rotate(rot);
  // shape + texture live in body-local space, so the surface rides the spin;
  // seed from the rest pose so it's stable while the body moves
  const path = new Path2D();
  let x0=1e9, y0=1e9, x1=-1e9, y1=-1e9;
  pb.local.forEach((p,i)=>{
    const X = p.x*S, Y = p.y*S;
    i ? path.lineTo(X, Y) : path.moveTo(X, Y);
    x0=Math.min(x0,X); y0=Math.min(y0,Y); x1=Math.max(x1,X); y1=Math.max(y1,Y);
  });
  path.closePath();
  paintMaterial(ctx, pb.def.mat, path, {x0, y0, x1, y1}, S,
                {seed: pb.base.x*57.3 + pb.base.y*91.7});
  if(pb.def.mat === 'thorns'){
    // local verts are centroid-centred, so spikes point away from (0,0)
    drawSpikeFringe(ctx, pb.local.map(p=>({x:p.x*S, y:p.y*S})), 0, 0, S);
  }
  ctx.restore();
}

export function draw(now){
  ctx.clearRect(0,0,W,H);
  // biome sky: gradient + far parallax (clouds, ridges, auroras, rays…)
  Tree.drawSky(ctx, {w:W, h:H, camX: G.camX, camY: G.camY, S, groundY:G.lvlH, biome: G.biome, t:now});
  ctx.save();
  ctx.translate(-G.camX*S, -G.camY*S);    // camera (x scrolls only in big levels)

  // viewport bounds (metres, small margin) — anything static that sits fully
  // outside is skipped, which is what keeps big scrolling levels cheap
  const vx0 = G.camX - 1, vx1 = G.camX + mx() + 1;
  const vy0 = G.camY - 1, vy1 = G.camY + my() + 1;
  const onScreen = (x, y, m=0) => x > vx0-m && x < vx1+m && y > vy0-m && y < vy1+m;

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
    // (the ground thorns are drawn AFTER the apples/coins — see below — so
    // anything the rising mass has reached sinks behind it)
    // fly mode's thick side walls, one screen-tall stone tile at a time — a
    // single 1000 m slab would dilute paintMaterial's texture to nothing (and
    // the per-tile seed keeps the stonework stable as the camera scrolls)
    if(G.endlessKind==='fly'){
      const p = FLY.WALL_PAD, th = my();
      const i0 = Math.floor(vy0/th), i1 = Math.floor(Math.min(vy1, my())/th);
      for(let i=i0; i<=i1; i++){
        const ty0 = i*th, ty1 = Math.min((i+1)*th, my());
        if(ty1 <= ty0) continue;
        for(const [wx, seed] of [[0, i*13.7+1], [G.lvlW-p, i*13.7+2]]){
          const path = new Path2D();
          path.rect(wx*S, ty0*S, p*S, (ty1-ty0)*S);
          paintMaterial(ctx, 'stone', path,
                        {x0:wx*S, y0:ty0*S, x1:(wx+p)*S, y1:ty1*S}, S, {seed});
        }
      }
    }
  }

  // tutorial labels (admin-authored levels) — flat text painted into the world
  // behind everything playable, so they read as signage, not UI
  for(const tx of G.texts){
    const size = tx.size || 0.7;
    if(!onScreen(tx.x, tx.y, size*8)) continue;
    ctx.font = `600 ${size*S}px system-ui,sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    const lines = String(tx.text||'').split('\n');
    lines.forEach((ln, i)=> ctx.fillText(ln, tx.x*S, (tx.y + i*size*1.3)*S));
  }

  // obstacle blocks (levels)
  for(const b of G.blocks) if(onScreen(b.x, b.y, Math.max(b.hw, b.hh))) drawBlock(b);

  // fly-mode spike blocks (drawn before coins so a coin in the gap reads clearly)
  for(const s of G.spikes) if(onScreen(s.x, s.y, Math.max(s.hw, s.hh)+1)) drawFlySpike(s);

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

  // enemy balls at their live physics pose — kind picks the critter: ghosts
  // waft (no spin, pupils on the player), jumpers telegraph their wind-up
  for(const cb of G.circleBodies){
    const bt = cb.body.translation();
    const kind = cb.def.kind || 'passive';
    const o = {kind, angle: cb.body.rotation()};
    if(kind==='ghost'){
      o.angle = 0; o.t = G.ticks;
      o.face = Math.sign(G.head.translation().x - bt.x);
    } else if(kind==='jumper' && cb.jump && cb.jump.phase==='aim'){
      o.aim = cb.jump.dir; o.charge = cb.jump.charge;
    }
    drawEnemyBall(ctx, bt.x*S, bt.y*S, (cb.def.r||0.45)*S, o);
  }

  // unlock-gate badges: points still needed before the shape vanishes,
  // pinned at the body's live centre so they ride patrols and spins
  {
    const gated = [
      ...G.polyBodies.map(b=>({b, dy:0})),
      ...G.ballBodies.map(b=>({b, dy:0})),
      // enemy balls have a face — float the badge just above it, not over it
      ...G.circleBodies.map(b=>({b, dy: -(b.def.r||0.45) - 0.4})),
    ].filter(g=>g.b.def.cost);
    if(gated.length){
      const got = levelScore().got;
      for(const {b, dy} of gated){
        const bt = b.body.translation();
        drawGateBadge(ctx, bt.x*S, (bt.y+dy)*S, Math.max(S*0.2, 8),
                      Math.max(b.def.cost - got, 1));
      }
    }
  }

  // teleport portals — warm rings, one colour per pair
  for(let i=0;i<G.portals.length;i++){
    const col = PORTAL_COLS[i%PORTAL_COLS.length];
    for(const end of [G.portals[i].a, G.portals[i].b])
      drawPortalRing(ctx, end.x*S, end.y*S, PORTAL_R*S, col, G.ticks*0.04);
  }

  // exit: round burrow door (levels) — swings open + shines yellow on a win
  if(G.exit){
    let doorOpen = 0;
    if(G.outro && G.outro.kind==='win') doorOpen = Math.min(G.outro.t/(G.outro.dur*0.45), 1);
    else if(G.state.mode==='done' && G.state.result==='win') doorOpen = 1;
    drawDoor(ctx, G.exit.x*S, G.exit.y*S, P.exitRadius*S, G.ticks, doorOpen);
  }

  // trail behind the flying axolotl
  for(const q of G.trail){
    ctx.beginPath(); ctx.arc(q.x*S, q.y*S, P.headRadius*S*q.life*0.55, 0, 7);
    ctx.fillStyle = `rgba(255,159,196,${q.life*0.22})`; ctx.fill();
  }

  // apples (the pegs)
  for(const p of G.pegs){
    if(!onScreen(p.x, p.y)) continue;
    const sprite = p.type==='wind' ? SPR.windApple : SPR.apple;
    if(p.dead){
      if(p.fade > 0) sprite.draw(ctx, p.x*S, p.y*S, {fade:p.fade, angle:(1-p.fade)*3});
      continue;
    }
    if(p.type === 'wood') SPR.woodPeg.draw(ctx, p.x*S, p.y*S);
    else sprite.draw(ctx, p.x*S, p.y*S);
    if(p===G.state.peg && (G.state.mode==='resting' || G.state.mode==='aiming')){
      const pulse = 15 + Math.sin(G.ticks*0.06)*1.5;
      ctx.beginPath(); ctx.arc(p.x*S, p.y*S, pulse, 0, 7);
      ctx.strokeStyle='rgba(255,220,160,.3)'; ctx.lineWidth=1.5; ctx.stroke();
    }
  }

  // coins — grabbed by flying through, so they spin to read as "pick me up"
  for(const c of G.coins){
    if(!onScreen(c.x, c.y)) continue;
    const sprite = c.type==='wind' ? SPR.windCoin : SPR.coin;
    if(c.dead){
      if(c.fade > 0) sprite.draw(ctx, c.x*S, c.y*S, {fade:c.fade, angle:(1-c.fade)*4});
    } else {
      sprite.draw(ctx, c.x*S, c.y*S, {spin: G.ticks*0.05 + c.x});
    }
  }

  // ground thorns (endless) — same look as every other thorny hazard: a
  // thorn-material slab with the spike fringe on top, spanning the whole floor
  // (0..lvlW) so it stays put when fly mode scrolls horizontally. The base
  // rides G.spikeBase (fling's floor climbs after the first launch) and the
  // mass below fills down to the original ground; the texture bounds are
  // pinned to the moving surface so the brambles ride up with it instead of
  // reshuffling. Drawn over the apples and coins so pegs the rising mass has
  // swallowed sink behind it — the axolotl (drawn later) stays in front.
  if(G.gameMode==='endless'){
    const tip = (G.spikeBase-SPIKE_H)*S, base = G.spikeBase*S, w = 0.6*S, end = G.lvlW*S;
    ctx.beginPath();
    ctx.moveTo(0, base);
    for(let x=0; x<end; x+=w){ ctx.lineTo(x+w/2, tip); ctx.lineTo(x+w, base); }
    if(G.spikeBase < my()){ ctx.lineTo(end, my()*S); ctx.lineTo(0, my()*S); }
    ctx.closePath();
    ctx.fillStyle='#7a3448'; ctx.fill();
    ctx.strokeStyle='rgba(255,140,160,.35)'; ctx.lineWidth=1; ctx.stroke();
    const slabH = my()*S - base;
    if(slabH > 1){
      const slab = new Path2D(); slab.rect(0, base, end, slabH);
      paintMaterial(ctx, 'thorns', slab, {x0:0, y0:base, x1:end, y1:base + my()*S}, S, {seed:7});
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

  // gate-burst shards — flat spinning fragments in the gate's material colour
  for(const s of G.shards){
    ctx.save();
    ctx.translate(s.x*S, s.y*S);
    ctx.rotate(s.rot);
    ctx.globalAlpha = Math.min(1, s.life*1.6);
    const r = s.size*S;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.moveTo(r, 0); ctx.lineTo(-r*0.7, r*0.8); ctx.lineTo(-r*0.7, -r*0.8);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  // …and the shockwave rings they ride out on
  for(const r of G.rings){
    ctx.beginPath(); ctx.arc(r.x*S, r.y*S, r.r*S, 0, 7);
    ctx.strokeStyle = `rgba(255,224,138,${Math.max(r.life, 0)*0.7})`;
    ctx.lineWidth = Math.max(1.5, r.life*6);
    ctx.stroke();
  }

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

  // the world does not exist outside the designed level box — paint the void
  // black so the edge reads as an edge. Only ever visible in the desktop wide
  // view: the phone-format camera never sees past the bounds (all four rects
  // are empty there). Endless modes climb forever, so their sky stays open.
  {
    const x0 = -G.camX*S, x1 = (G.lvlW - G.camX)*S, y1 = (G.lvlH - G.camY)*S;
    ctx.fillStyle = '#000';
    if(x0 > 0) ctx.fillRect(0, 0, x0, H);                    // left of the level
    if(x1 < W) ctx.fillRect(x1, 0, W - x1, H);               // right of the level
    if(y1 < H) ctx.fillRect(0, y1, W, H - y1);               // below the ground
    if(G.gameMode !== 'endless'){
      const y0 = -G.camY*S;
      if(y0 > 0) ctx.fillRect(0, 0, W, y0);                  // above the level top
    }
  }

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

  // big levels: when the door is off-screen, point the way (screen space)
  if(G.exit && G.state.mode!=='done'){
    const ex=(G.exit.x-G.camX)*S, ey=(G.exit.y-G.camY)*S;
    if(ex<-10 || ex>W+10 || ey<-10 || ey>H+10){
      const px = Math.min(Math.max(ex, 26), W-26);
      const py = Math.min(Math.max(ey, 26), H-26);
      const a = Math.atan2(ey-py, ex-px);
      ctx.save();
      ctx.translate(px, py); ctx.rotate(a);
      ctx.fillStyle='rgba(255,208,92,.85)';
      ctx.beginPath(); ctx.moveTo(13,0); ctx.lineTo(-3,-8); ctx.lineTo(-3,8); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(-9,0,4.5,0,7); ctx.fill();
      ctx.restore();
    }
  }
}
