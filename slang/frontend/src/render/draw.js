// -------------------------------------------------------------------
// Rendering — every-frame canvas drawing: the biome sky/trees (tree.js), the
// obstacle blocks, spikes, polygons, portals, coins, apples, particles, the
// aim/trajectory overlays, and the axolotl itself.
// -------------------------------------------------------------------
import { G } from '../state.js';
import { P } from '../config/params.js';
import { cv, ctx, W, H, S, mx, my, DT, SPIKE_H, PORTAL_R, FLY } from '../core.js';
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

// ---- texture stamps -------------------------------------------------------
// paintMaterial regenerates its procedural speckle/plank/bramble work from a
// deterministic seed, so re-running it every frame produces the exact same
// pixels — measured as the main source of dropped frames once the desktop wide
// view multiplied the on-screen texture area. Every shape whose GEOMETRY is
// fixed (blocks, designer polys, fly spikes, wall tiles, the thorn slab) is
// therefore rasterised ONCE into an offscreen canvas and stamped with a single
// drawImage per frame; dynamic bodies stamp in local space and ride their
// physics transform. Caches are WeakMaps keyed on the per-run objects, so a
// reset() drops them with the world.
const dprOf = () => cv.width / W;   // backing-store scale (core.js caps it at 2)
function makeStamp(w, h, fn){
  const d = dprOf();
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w*d)); c.height = Math.max(1, Math.ceil(h*d));
  const g = c.getContext('2d');
  g.scale(d, d);
  fn(g);
  return c;
}

// fly-mode spike block: a dark slab fringed with thorns on every side, matching
// the ground-thorn palette so it reads instantly as "deadly, don't touch".
// Some slabs patrol sideways — the stamp rides s.x/s.y each frame.
const spikeStamps = new WeakMap();
export function drawFlySpike(s){
  const w=s.hw*2*S, h=s.hh*2*S;
  const sp = Math.max(0.42*S, 12);                 // spike pitch
  const pad = sp;                                  // fringe pokes <= 0.8*pitch outward
  let st = spikeStamps.get(s);
  if(!st){
    st = makeStamp(w + 2*pad, h + 2*pad, g => {
      g.translate(pad, pad);
      g.beginPath();
      g.rect(0, 0, w, h);                          // slab
      // thorn fringe on all four edges, pointing outward
      for(let px=0; px<w-1; px+=sp){
        const step = Math.min(sp, w-px);
        g.moveTo(px, 0);   g.lineTo(px+step/2, -step*0.8);    g.lineTo(px+step, 0);    // top
        g.moveTo(px, h);   g.lineTo(px+step/2, h+step*0.8);   g.lineTo(px+step, h);    // bottom
      }
      for(let py=0; py<h-1; py+=sp){
        const step = Math.min(sp, h-py);
        g.moveTo(0, py);   g.lineTo(-step*0.8, py+step/2);    g.lineTo(0, py+step);    // left
        g.moveTo(w, py);   g.lineTo(w+step*0.8, py+step/2);   g.lineTo(w, py+step);    // right
      }
      g.fillStyle = '#7a3448'; g.fill();
      const slab = new Path2D(); slab.rect(0, 0, w, h);
      paintMaterial(g, 'thorns', slab, {x0:0, y0:0, x1:w, y1:h}, S,
                    {seed: s.base ? s.base.x*57.3 + s.base.y*91.7 : s.x*57.3 + s.y*91.7});
    });
    spikeStamps.set(s, st);
  }
  ctx.drawImage(st, (s.x-s.hw)*S - pad, (s.y-s.hh)*S - pad, w + 2*pad, h + 2*pad);
}

const blockStamps = new WeakMap();
export function drawBlock(b){
  const w=b.hw*2*S, h=b.hh*2*S;
  let st = blockStamps.get(b);
  if(!st){
    st = makeStamp(w, h, g => {
      const path = new Path2D();
      if(path.roundRect) path.roundRect(0, 0, w, h, 5); else path.rect(0, 0, w, h);
      // seed pinned to the block's place in the level, so its texture is
      // stable across attempts (and doesn't depend on where it's drawn)
      paintMaterial(g, b.mat, path, {x0:0, y0:0, x1:w, y1:h}, S,
                    {seed: b.x*57.3 + b.y*91.7 + w*0.29 + h*0.31});
    });
    blockStamps.set(b, st);
  }
  ctx.drawImage(st, (b.x-b.hw)*S, (b.y-b.hh)*S, w, h);
}

const polyStamps = new WeakMap();
// fly-wall tiles + the endless thorn slab are keyed by value, not object —
// small Maps with an eviction cap (see their call sites in draw())
const wallStamps = new Map(), slabStamps = new Map();
export function drawPolyBody(pb){
  const t = pb.body.translation(), rot = pb.body.rotation();
  // shape + texture live in body-local space, so the stamped surface rides the
  // spin; seed from the rest pose so it's stable while the body moves
  let st = polyStamps.get(pb);
  if(!st){
    let x0=1e9, y0=1e9, x1=-1e9, y1=-1e9;
    for(const p of pb.local){
      x0=Math.min(x0,p.x*S); y0=Math.min(y0,p.y*S);
      x1=Math.max(x1,p.x*S); y1=Math.max(y1,p.y*S);
    }
    const pad = pb.def.mat==='thorns' ? SPIKE_H*S : 4;   // room for the fringe
    st = {x: x0-pad, y: y0-pad, w: (x1-x0)+2*pad, h: (y1-y0)+2*pad};
    st.c = makeStamp(st.w, st.h, g => {
      g.translate(-st.x, -st.y);
      const path = new Path2D();
      pb.local.forEach((p,i)=> i ? path.lineTo(p.x*S, p.y*S) : path.moveTo(p.x*S, p.y*S));
      path.closePath();
      paintMaterial(g, pb.def.mat, path, {x0, y0, x1, y1}, S,
                    {seed: pb.base.x*57.3 + pb.base.y*91.7});
      if(pb.def.mat === 'thorns'){
        // local verts are centroid-centred, so spikes point away from (0,0)
        drawSpikeFringe(g, pb.local.map(p=>({x:p.x*S, y:p.y*S})), 0, 0, S);
      }
    });
    polyStamps.set(pb, st);
  }
  ctx.save();
  ctx.translate(t.x*S, t.y*S);
  ctx.rotate(rot);
  ctx.drawImage(st.c, st.x, st.y, st.w, st.h);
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
          // each tile's stonework is seed-stable — stamp it once (keyed on
          // seed + height: the last tile above the floor is shorter)
          const key = `${seed}:${(ty1-ty0).toFixed(3)}`;
          let st = wallStamps.get(key);
          if(!st){
            const tw = p*S, tth = (ty1-ty0)*S;
            st = makeStamp(tw, tth, g => {
              const path = new Path2D(); path.rect(0, 0, tw, tth);
              paintMaterial(g, 'stone', path, {x0:0, y0:0, x1:tw, y1:tth}, S, {seed});
            });
            wallStamps.set(key, st);
            // the shaft is endless — don't hoard tiles the climb left behind
            if(wallStamps.size > 24) wallStamps.delete(wallStamps.keys().next().value);
          }
          ctx.drawImage(st, wx*S, ty0*S, p*S, (ty1-ty0)*S);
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
      // the bramble texture is pinned to the (rising) surface, so in stamp
      // space it never changes: render the full-height slab once and crop to
      // however much currently shows below the surface
      const key = `${end}x${Math.round(my()*S)}`;
      let st = slabStamps.get(key);
      if(!st){
        const sh = my()*S;
        st = makeStamp(end, sh, g => {
          const slab = new Path2D(); slab.rect(0, 0, end, sh);
          paintMaterial(g, 'thorns', slab, {x0:0, y0:0, x1:end, y1:sh}, S, {seed:7});
        });
        slabStamps.set(key, st);
        if(slabStamps.size > 4) slabStamps.delete(slabStamps.keys().next().value);
      }
      const d = dprOf();
      ctx.drawImage(st, 0, 0, end*d, slabH*d, 0, base, end, slabH);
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
