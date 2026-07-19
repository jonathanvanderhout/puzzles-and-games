// Core game mechanics shared across the loop, input and generation: the tongue
// sling (aim/launch/attach), surface anchoring, wind puffs, particle bursts,
// patrol motion, teleport portals, and the win screen.
import RAPIER from '@dimforge/rapier2d-compat';
import { G, persistCustom } from '../state.js';
import { P } from '../config/params.js';
import { PORTAL_R, GROUPS } from '../core.js';
import { sfx } from '../audio/sfx.js';
import { MATERIALS } from '../render/art.js';
import { pointInPoly, polyWorldVerts, distToSeg } from './geometry.js';
import { trackEvent, currentLevelRef, ownedRecordForWin, apiPublishRecord, renameRecord } from '../net/tracking.js';
import { isBankName, openNameBuilder } from '../ui/nameBuilder.js';
import { recordWin } from './progress.js';
import { updateHud } from '../ui/hud.js';
import { showWin, showReplayButton, showEditButton, showShareLevelButton, showVoteButton } from '../ui/winScreen.js';
import { finishRecording, hasReplay, endReplay, submitReplay } from './replay.js';
import { scheduleOutro } from './loop.js';

// The head goes kinematic while aiming (it's dragged to the finger). A kinematic
// body shoves any dynamic body it overlaps with infinite force, so ghost its
// collider during the draw and restore the normal `world` group the instant it
// goes dynamic again. Paired around every aim enter/exit.
function ghostHead(){ G.headCollider.setCollisionGroups(GROUPS.aim); }
export function solidHead(){ G.headCollider.setCollisionGroups(GROUPS.world); }

export function cancelAim(){
  // let go of the pull without launching — settle back onto the anchor
  const peg = G.state.peg;
  G.aim = null; G.aimPrev = null;
  G.head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  solidHead();
  if(G.pegs.includes(peg)){ attach(peg, true); }
  else {
    G.head.setLinearDamping(P.airDrag);
    G.state = {mode:'flying', from:null, fromPhase:2, age:60};
  }
}

// nearest point on any solid surface — the tongue anchors HERE, not to the
// air below the axolotl. If the closest surface is a moving body (kinematic
// or dynamic polygon), the owner comes back so the anchor can ride along.
export function surfaceAnchor(t){
  let best = null;
  const consider = (x, y, d, pb)=>{ if(!best || d < best.dist) best = {x, y, dist:d, pb: pb||null}; };
  // the left/right side walls are deliberately NOT grabbable — that lets the
  // player puff straight up a wall instead of sticking to it. They're still
  // solid (the axolotl bounces off), just not tongue anchors. Only horizontal
  // surfaces (floor/ceiling) and placed blocks/polygons anchor.
  consider(t.x, G.lvlH, Math.abs(G.lvlH-t.y));               // floor
  if(G.gameMode!=='endless') consider(t.x, 0, Math.abs(t.y));  // ceiling only in levels
  for(const b of G.blocks){
    let cx = Math.min(Math.max(t.x, b.x-b.hw), b.x+b.hw);
    let cy = Math.min(Math.max(t.y, b.y-b.hh), b.y+b.hh);
    if(cx===t.x && cy===t.y){                            // inside → nearest face
      if(b.hw-Math.abs(t.x-b.x) < b.hh-Math.abs(t.y-b.y)) cx = b.x + Math.sign(t.x-b.x || 1)*b.hw;
      else                                                cy = b.y + Math.sign(t.y-b.y || 1)*b.hh;
    }
    consider(cx, cy, Math.hypot(t.x-cx, t.y-cy));
  }
  for(const pb of G.polyBodies){
    // never anchor to thorns (or any deadly material) — latching onto the thing
    // that kills you was ruining otherwise-good runs; it still kills on contact
    if((MATERIALS[pb.def.mat] || {}).deadly) continue;
    const wv = polyWorldVerts(pb);
    for(let i=0;i<wv.length;i++){
      const a = wv[i], b = wv[(i+1)%wv.length];
      const dx=b.x-a.x, dy=b.y-a.y, l2=dx*dx+dy*dy;
      const u = l2 ? Math.min(Math.max(((t.x-a.x)*dx+(t.y-a.y)*dy)/l2, 0), 1) : 0;
      const px=a.x+u*dx, py=a.y+u*dy;
      consider(px, py, Math.hypot(t.x-px, t.y-py), pb);
    }
  }
  for(const bb of G.ballBodies){
    // material balls anchor like polygons — same deadly-material exclusion
    if((MATERIALS[bb.def.mat] || {}).deadly) continue;
    const bt = bb.body.translation();
    const dx = t.x-bt.x, dy = t.y-bt.y, d = Math.hypot(dx,dy) || 1e-6;
    const r = bb.def.r || 0.6;
    consider(bt.x + dx/d*r, bt.y + dy/d*r, Math.abs(d-r), bb);
  }
  return best;
}

export function nearSurface(){
  // forgiving proximity check: a bouncing ball spends half its time a hair
  // off the ground, so require "close to" rather than strict contact
  const t = G.head.translation();
  return surfaceAnchor(t).dist - P.headRadius < 0.45;
}

// anchors stuck onto a moving body carry local coords; refresh world pos
export function followAnchor(){
  const pg = G.state.peg;
  if(!pg || !pg.follow) return;
  const b = pg.follow.pb.body, tt = b.translation(), rot = b.rotation();
  const cr = Math.cos(rot), sr = Math.sin(rot);
  pg.x = tt.x + cr*pg.follow.lx - sr*pg.follow.ly;
  pg.y = tt.y + sr*pg.follow.lx + cr*pg.follow.ly;
}

// grab: seize the axolotl and enter aiming. From a peg the tongue keeps its
// rest length; from a surface (or mid-flight brushing one) the anchor is the
// nearest point ON that surface. Shared by live input (pointer.js) and replay
// injection (replay.js) so both paths run identical code. Returns false when
// there's nothing to grab from.
export function beginAim(p){
  const t = G.head.translation();
  if(G.state.mode === 'resting'){
    G.head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    G.state = {mode:'aiming', peg: G.state.peg, restLen:P.hang};
  } else if(G.state.mode === 'grounded' || (G.state.mode === 'flying' && nearSurface())){
    // grab it whenever it's touching a surface — no need to wait for it to
    // stop; the anchor is the nearest point ON the surface (a wall counts,
    // not just the ground), so the tongue never sticks to thin air
    G.head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const a = surfaceAnchor(t);
    const peg = {x:a.x, y:a.y};
    // remember which placed body the anchor sits on (static ones included) so
    // an unlock gate that vanishes mid-hold can slip the tongue off cleanly
    if(a.pb) peg.src = a.pb;
    // a.pb is set only when the anchor lands on a placed polygon (never floor,
    // ceiling or a block) — reuse the peg-catch chime for connecting to one
    if(a.pb) sfx.attach();
    if(a.pb && a.pb.def.body !== 'static'){
      // moving surface: remember the spot in body-local coords so the
      // anchor rides along with it
      const tt = a.pb.body.translation(), rot = a.pb.body.rotation();
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const dx = a.x-tt.x, dy = a.y-tt.y;
      peg.follow = {pb:a.pb, lx: cr*dx + sr*dy, ly: -sr*dx + cr*dy};
    }
    G.state = {mode:'aiming', peg, restLen: Math.min(Math.max(a.dist, P.headRadius), P.hang)};
  } else return false;
  ghostHead();                  // can't shove dynamic bodies while drawing back
  G.aim = p;
  G.aimPrev = {x:t.x, y:t.y};   // sweep origin: where the drag started
  return true;
}

export function release(){
  const peg = G.state.peg, a = clampAim();
  let dx = peg.x - a.x, dy = peg.y - a.y;             // sling fires THROUGH the anchor
  const d = Math.hypot(dx,dy) || 1e-3;
  // only the pull beyond the tongue's natural rest length creates tension
  const tension = Math.min(d - G.state.restLen, P.maxStretch);
  G.head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  solidHead();
  G.aim = null; G.aimPrev = null;
  if(tension < 0.05){
    // no tension in the tongue — nothing to launch, just let go
    G.head.setLinvel({x:0, y:0}, true);
    if(G.pegs.includes(peg)){ attach(peg, true); }
    else { G.head.setLinearDamping(P.airDrag); G.state = {mode:'grounded'}; }
    return;
  }
  G.head.setLinvel({x:(dx/d)*tension*P.launch, y:(dy/d)*tension*P.launch}, true);
  G.shots++;                                    // a real launch — counted for the win stats
  G.head.setLinearDamping(P.airDrag);
  G.head.setAngularDamping(P.rollResist);
  if(G.pegs.includes(peg) && peg.type !== 'wood'){
    // harvested apples break off and tumble away — no coming back;
    // wood pegs are part of the tree and stay forever
    peg.dead = true; peg.vy = -1; peg.fade = 1;
  }
  // fromPhase tracks the pass back through the origin apple: the axolotl
  // fires straight through it, so it only becomes re-grabbable once it has
  // entered and then left the catch radius again (age is a safety fallback).
  G.state = {mode:'flying', from: G.pegs.includes(peg) ? peg : null, fromPhase: 0, age: 0};
  G.cooldown = P.cooldown; G.stallFrames = 0;
  sfx.launch();
}

// -------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------
export function clampAim(){
  const peg = G.state.peg;
  let dx = G.aim.x-peg.x, dy = G.aim.y-peg.y, d = Math.hypot(dx,dy);
  const lim = P.maxStretch + G.state.restLen;
  if(d>lim){ dx*=lim/d; dy*=lim/d; }
  const r = P.headRadius;
  let x = Math.min(Math.max(peg.x+dx, r), G.lvlW-r);
  let y = Math.min(peg.y+dy, G.lvlH-r);
  if(G.gameMode!=='endless') y = Math.max(y, r);   // no ceiling in endless mode
  // Collide-and-slide: the drag can never pull the head THROUGH (or into) a
  // solid, but it CAN slide along a surface. We march from the body's last
  // resolved position (aimPrev — always clear) toward the clamped target in tiny
  // increments, and after each one push the point back out of any solid it
  // entered. Only the into-the-surface part of the motion is cancelled; the
  // along-the-surface part carries, which is the slide. Because each increment is
  // smaller than the head and the push-out zone is a full radius wide, the point
  // can never skip to the far side of a wall. Body-position based, so it holds no
  // matter how far the finger (hence the raw aim) has jumped.
  if((G.blocks.length || G.polyBodies.length || G.ballBodies.length) && G.aimPrev){
    const dxTot = x-G.aimPrev.x, dyTot = y-G.aimPrev.y;
    const dist = Math.hypot(dxTot, dyTot);
    const steps = Math.max(1, Math.ceil(dist/(r*0.5)));   // ≤ half a radius per increment
    const sx = dxTot/steps, sy = dyTot/steps;
    let cx = G.aimPrev.x, cy = G.aimPrev.y;
    for(let i=0;i<steps;i++){
      cx += sx; cy += sy;
      const out = pushOutOfSolids(cx, cy, r);
      cx = out.x; cy = out.y;
    }
    x = cx; y = cy;
  }
  return {x, y};
}

// Radius-aware push-out: nudge a head-sized circle at (x,y) to the nearest spot
// that clears every solid — a block (AABB) or ANY placed polygon (static,
// kinematic, or dynamic) — moving it only along each surface's normal so motion
// parallel to the surface is preserved (the slide). A small skin keeps a head
// legitimately resting on a surface from being shoved. A couple of relaxation
// passes settle corners where two solids meet.
function pushOutOfSolids(x, y, r){
  const rr = r - 0.02;
  for(let pass=0; pass<2; pass++){
    for(const b of G.blocks){
      const dx = x-b.x, dy = y-b.y;
      const penX = (b.hw+rr) - Math.abs(dx);
      const penY = (b.hh+rr) - Math.abs(dy);
      if(penX > 0 && penY > 0){                       // overlapping the inflated box
        if(penX < penY) x = b.x + Math.sign(dx || 1)*(b.hw+rr);   // eject on the shallower axis
        else            y = b.y + Math.sign(dy || 1)*(b.hh+rr);
      }
    }
    for(const pb of G.polyBodies){
      const t = pb.body.translation(), rot = pb.body.rotation();
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const lx = cr*(x-t.x) + sr*(y-t.y);             // the point in the polygon's local frame
      const ly = -sr*(x-t.x) + cr*(y-t.y);
      // nearest point on the polygon boundary
      let best = null;
      for(let i=0;i<pb.local.length;i++){
        const a = pb.local[i], c = pb.local[(i+1)%pb.local.length];
        const ex = c.x-a.x, ey = c.y-a.y, l2 = ex*ex+ey*ey;
        const u = l2 ? Math.min(Math.max(((lx-a.x)*ex+(ly-a.y)*ey)/l2, 0), 1) : 0;
        const qx = a.x+u*ex, qy = a.y+u*ey, dd = Math.hypot(lx-qx, ly-qy);
        if(!best || dd < best.d) best = {d:dd, qx, qy};
      }
      const inside = pointInPoly(lx, ly, pb.local);
      if(inside || best.d < rr){
        let ox = lx-best.qx, oy = ly-best.qy;         // outward = boundary → point
        const ol = Math.hypot(ox, oy) || 1e-6;
        ox /= ol; oy /= ol;
        if(inside){ ox = -ox; oy = -oy; }             // inside → flip to push out
        const nlx = best.qx + ox*rr, nly = best.qy + oy*rr;   // rr clear of the edge
        x = t.x + cr*nlx - sr*nly;                    // back to world
        y = t.y + sr*nlx + cr*nly;
      }
    }
    for(const bb of G.ballBodies){
      const bt = bb.body.translation();
      const dx = x-bt.x, dy = y-bt.y, d = Math.hypot(dx,dy) || 1e-6;
      const min = (bb.def.r || 0.6) + rr;
      if(d < min){ x = bt.x + dx/d*min; y = bt.y + dy/d*min; }
    }
  }
  return {x, y};
}

export function puff(t, p, dist, mul=1){
  if(G.puffs <= 0){ sfx.dud(); return; }          // out of wind — collect a wind apple
  G.puffs--; G.windsSent++;
  const nx = (p.x-t.x)/dist, ny = (p.y-t.y)/dist;
  // impulse scaled by mass so the slider reads as delta-v in m/s; `mul` lets a
  // caller soften the kick (sideways key-puffs are weaker than up/down)
  G.head.applyImpulse({x:nx*P.puffForce*mul*G.head.mass(), y:ny*P.puffForce*mul*G.head.mass()}, true);
  // a nudged "grounded" ball is airborne again — let the normal flying
  // logic (peg catching, settle-to-grounded) take over
  if(G.state.mode==='grounded'){
    G.state = {mode:'flying', from:null, fromPhase:2, age:60};
    G.stallFrames = 0;
  }
  // wind streaks: spawned upwind of the player, streaming past it
  for(let i=0;i<14;i++){
    const off = (Math.random()-0.5)*1.8;              // spread across the gust
    const back = 0.4 + Math.random()*1.3;             // start behind the player
    const sp = 4 + Math.random()*3.5;
    G.winds.push({
      x: t.x - nx*back - ny*off,
      y: t.y - ny*back + nx*off,
      vx: nx*sp, vy: ny*sp,
      life: 0.55 + Math.random()*0.35,
    });
  }
  sfx.puff();
}

export function burst(x, y, color, n=18){
  for(let i=0;i<n;i++){
    const a = Math.random()*Math.PI*2, sp = 1+Math.random()*3.5;
    G.particles.push({x, y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp-1, life:1, color});
  }
}

export function attach(peg, quiet=false){
  // the axolotl keeps its momentum: the soft tongue in tick() catches it,
  // stretching under load and springing back as it swings in
  G.head.setLinearDamping(P.ropeDamp);
  G.state = {mode:'resting', peg};
  G.stallFrames = 0;
  if(!peg.lit){
    peg.lit = true;
    G.apples++; updateHud();
    if(peg.type === 'wind'){
      G.puffs += P.puffPer;                       // stock up on tap-puffs
      burst(peg.x, peg.y, '#9fdcff');
    } else {
      burst(peg.x, peg.y, '#ff8f74');
    }
    sfx.light();
  } else if(!quiet){
    sfx.attach();
  }
}

export function reachedExit(t){ return G.exit && Math.hypot(t.x-G.exit.x, t.y-G.exit.y) < P.exitRadius; }

export function win(){
  finishRecording();   // freeze the attempt's input stream for replay
  // apples are the collectible pegs only — wood pegs are climbable tree
  // structure, not part of the score
  const applePegs = G.pegs.filter(p=>p.type!=='wood');
  const lit = applePegs.filter(p=>p.lit).length;
  const timeMs = performance.now() - G.startT;
  // red coins are collected as they're flown through; the leftover live ones
  // tell us how many were missed
  const redGot = G.redCoinTotal - G.coins.filter(c=>c.type==='red' && !c.dead).length;
  // apples and red coins are one fungible score — ★ means every point collected
  const star = applePegs.every(p=>p.lit) && redGot === G.redCoinTotal;
  const perfect = star ? 'Perfect! ' : '';
  trackEvent('complete', {timeMs, stats: {
    apples: lit, apples_total: applePegs.length,
    ...(G.redCoinTotal ? {red_coins: redGot, red_coins_total: G.redCoinTotal} : {}),
    shots: G.shots, winds: G.windsSent,
  }});
  // ship the recording to the Watch Replays feed (no-op for replays/tests)
  submitReplay({won: true, points: lit + redGot,
                pointsTotal: applePegs.length + G.redCoinTotal, star, timeMs});
  // remember the win locally so the level browser can mark it (✓ / ★)
  if(!G.replaying) recordWin(currentLevelRef(), {star, timeMs});
  // beating your own level unlocks publishing it
  const owned = ownedRecordForWin();
  if(owned){ owned.beaten = true; persistCustom(); }

  const stats = {
    // apples and red coins are fungible once collected — one merged tally
    points: {got: lit + redGot, total: applePegs.length + G.redCoinTotal},
    shots: G.shots,
    winds: G.windsSent,
    timeMs,
  };

  // Title/subtitle and "Next level" both depend on which list you're playing.
  // ALL() is the campaign (G.LEVELS) followed by your own customs, so G.level's
  // position tells the two apart; community levels walk the browsed list; an
  // editor test has no next. The level name goes in the subtitle.
  let title, subtitle = '', hasNext, canBrowse;
  if(G.testing){
    title = `${perfect}Test passed`;
    hasNext = false; canBrowse = false;
  } else if(G.communityLevel){
    title = `${perfect}Level complete`;
    subtitle = (G.communityLevel.title || 'Community level')
      + (G.communityLevel.creator ? ` · by ${G.communityLevel.creator}` : '');
    hasNext = G.communityIdx >= 0 && G.communityIdx + 1 < G.communityList.length;
    canBrowse = true;
  } else if(G.level < G.LEVELS.length){
    const more = G.level + 1 < G.LEVELS.length;   // stay within the campaign
    title = more ? `${perfect}Level ${G.level+1} complete`
                 : `${perfect}Campaign complete!`;
    subtitle = (G.LEVELS[G.level] && G.LEVELS[G.level].name) || '';
    hasNext = more; canBrowse = true;
  } else {
    const ci = G.level - G.LEVELS.length;         // index within your own levels
    const more = ci + 1 < G.customLevels.length;
    title = more ? `${perfect}Level complete`
                 : `${perfect}You’ve beaten all your levels!`;
    subtitle = (G.customLevels[ci] && G.customLevels[ci].name) || 'Your level';
    hasNext = more; canBrowse = true;
  }

  G.head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  burst(G.exit.x, G.exit.y, '#ffe08a', 30);   // warm poof as the door opens
  sfx.win();
  updateHud();
  G.state = {mode:'done', result:'win'};
  endReplay();   // if this was a replay, hand input back
  // hold on a beat of confetti at the vortex, then slide the end screen in
  const publishRec = owned && !owned.published ? owned : null;
  // a beaten level is shareable by link when it lives on the server published:
  // someone else's community level, or your own already-published one
  const shareId = G.communityLevel ? G.communityLevel.apiId
                : (owned && owned.published) ? owned.apiId : null;
  scheduleOutro('win', ()=>{
    if(G.watching) return;          // the watch feed advances itself — no end screen
    showWin({title, subtitle, stats, hasNext, canBrowse});
    showReplayButton(hasReplay());
    showEditButton(G.testing);      // playtest → one-click back to the editor
    showPublishOnWin(publishRec);   // offer to publish a beaten unpublished draft
    showShareLevelButton(shareId);
    // rating is earned feedback: beating a community level is what unlocks
    // the thumbs-up (campaign and your own local levels aren't rateable)
    showVoteButton(G.communityLevel ? G.communityLevel.apiId : null);
  });
}

// the end-screen Publish button — only shown when you beat your own draft
export let pendingPublishRec = null;

export const publishBtn = document.getElementById('publishBtn');

export function showPublishOnWin(rec){
  pendingPublishRec = rec;
  publishBtn.style.display = rec ? '' : 'none';
  publishBtn.disabled = false;
  publishBtn.textContent = 'Publish level';
}

// patrol offset at a given time. Waypoints are relative to the rest pose;
// the path is rest → pts[0] → pts[1] → …, walked at constant speed.
// loop:true closes the circuit back to rest; otherwise it ping-pongs.
// Legacy patrols ({dx,dy}) become a single eased ping-pong, same feel as before.
export function patrolOffset(pat, time){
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
// re-teleports until it has properly left that ring. The release radius must
// equal the trigger radius: any gap between them is a dead band where a body
// can come to rest still locked, then sink back into the ring and never hop.
export function portalHop(body, holder, key){
  const t = body.translation();
  const lock = holder[key];
  if(lock && Math.hypot(t.x-lock.x, t.y-lock.y) > PORTAL_R) holder[key] = null;
  for(const pr of G.portals){
    for(const [from, to] of [[pr.a, pr.b], [pr.b, pr.a]]){
      if(holder[key] === from) continue;   // still inside the ring it just exited
      if(Math.hypot(t.x-from.x, t.y-from.y) < PORTAL_R){
        body.setTranslation({x:to.x, y:to.y}, true);
        holder[key] = to;
        for(const p of [from, to]) for(let k=0;k<7;k++){
          const a = Math.random()*Math.PI*2, sp = 1.5+Math.random()*2;
          G.particles.push({x:p.x, y:p.y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp,
                          life:1, color:'rgba(255,190,120,.9)'});
        }
        sfx.warp();
        return;
      }
    }
  }
}

publishBtn.onclick = async ()=>{
  if(!pendingPublishRec) return;
  // Going public needs a word-bank name. Levels made in the editor already have
  // one; an older (or offline-made) level might not, so name it right here
  // rather than sending them back to the editor for three words.
  const rec = pendingPublishRec;
  if(!isBankName(rec.name)){
    const opened = openNameBuilder(rec.name, name=>{
      renameRecord(rec, name);
      publishBtn.onclick();          // named — carry on with the publish
    });
    if(opened) return;
  }
  publishBtn.disabled = true;
  publishBtn.textContent = 'Publishing…';
  try{
    await apiPublishRecord(pendingPublishRec);
    publishBtn.textContent = 'Published!';
    showShareLevelButton(pendingPublishRec.apiId);   // freshly live — offer its link
    pendingPublishRec = null;
  }catch(e){
    publishBtn.textContent = e.message || 'Failed';
    publishBtn.disabled = false;
  }
};
