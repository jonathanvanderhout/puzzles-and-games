// The fixed-60 Hz simulation step (tick), coin pickups, game-over, and the
// requestAnimationFrame driver (frame). tick is the hub that pulls together
// mechanics, generation, the auto-climber, and rendering each frame.
import RAPIER from '@dimforge/rapier2d-compat';
import { G } from '../state.js';
import { P } from '../config/params.js';
import { DT, mx, my, camClampX, camClampY, SPIKE_H, CAM_LINE } from '../core.js';
import { MATERIALS } from '../render/art.js';
import { distToSeg, polyWorldVerts } from './geometry.js';
import {
  attach, burst, clampAim, followAnchor, patrolOffset, portalHop,
  reachedExit, release, win, showPublishOnWin, solidHead,
} from './mechanics.js';
import { genFlyUpTo, genPegsUpTo, spawnGenerated } from './generate.js';
import { enemyTick } from './enemies.js';
import { autoAct, autoAirPuff } from './autoclimb.js';
import { replayInject, finishRecording, hasReplay, endReplay, submitReplay } from './replay.js';
import { draw } from '../render/draw.js';
import { sfx } from '../audio/sfx.js';
import { trackEvent, currentLevelRef } from '../net/tracking.js';
import { recordPlay } from './progress.js';
import { updateHud, levelScore } from '../ui/hud.js';
import { showDeath, showReplayButton, showEditButton } from '../ui/winScreen.js';
import { axolotlAtRest, peek } from '../input/pointer.js';

// coins are picked up just by flying/rolling through them — no aiming, no
// attaching. Red scores like an apple; wind restocks the tap-puff.
export function collectCoins(t){
  const CR = P.headRadius + 0.34;          // forgiving "flew through it" reach
  for(const c of G.coins){
    if(c.dead) continue;
    if(Math.hypot(t.x-c.x, t.y-c.y) < CR){
      c.dead = true; c.vy = -1; c.fade = 1;  // tumble away like a picked apple
      if(c.type === 'wind'){ G.puffs += P.puffPer; burst(c.x, c.y, '#bfe9ff'); }
      else { G.apples++; updateHud(); burst(c.x, c.y, '#ffcf6a'); }
      sfx.coin();
    }
  }
}

// -------------------------------------------------------------------
// Main loop — fixed 60 Hz physics, draw once per animation frame
// -------------------------------------------------------------------
export function tick(){
  replayInject();   // replaying: re-apply the events recorded just before this tick
  G.ticks++;
  G.cooldown = Math.max(0, G.cooldown-1);
  G.world.gravity = {x:0, y:P.gravity};   // live gravity tuning

  // end-of-run beat: the world keeps stepping (win freezes the axolotl at the
  // vortex, death lets the ragdoll flop) while we hold for ~1s of canvas
  // celebration before the end screen slides in. reveal() shows the overlay.
  advanceOutro();

  // auto climb: a beat of rest on each apple (or wherever it rolled to a
  // stop), then a slingshot — or a wind puff when no peg is in sling reach or
  // the thorns are closing in (autoAct decides)
  if(G.auto && G.gameMode==='endless' && G.state.mode!=='done'){
    if(G.state.mode==='resting' || G.state.mode==='grounded'){
      if(G.autoWait < 0) G.autoWait = 50;
      else if(--G.autoWait === 0) autoAct();
    } else if(G.autoPlan && G.state.mode==='aiming'){
      G.autoPlan.t++;
      const k = Math.min(G.autoPlan.t/G.autoPlan.dur, 1);
      const e = 1 - Math.pow(1-k, 3);   // ease-out: fast pull, gentle settle at full draw
      G.aim = {x: G.autoPlan.from.x + (G.autoPlan.a.x - G.autoPlan.from.x)*e,
             y: G.autoPlan.from.y + (G.autoPlan.a.y - G.autoPlan.from.y)*e};
      if(G.autoPlan.t >= G.autoPlan.dur + G.autoPlan.hold){ G.autoPlan = null; release(); }
    } else if(G.state.mode!=='aiming'){
      G.autoWait = -1;
      // in the air the wind takes over: puff only if this arc catches nothing
      if(G.state.mode==='flying') autoAirPuff();
    }
  }

  // pegs on patrol duty: same path logic as kinematic polygons
  for(const p of G.pegs){
    if(p.patrol && p.base && !p.dead){
      const off = patrolOffset(p.patrol, G.ticks*DT);
      if(off){ p.x = p.base.x + off.x; p.y = p.base.y + off.y; }
    }
  }
  // patrolling wood pegs drag their enemy-only collider along
  for(const pb of G.pegBodies)
    if(pb.peg.patrol) pb.body.setNextKinematicTranslation({x:pb.peg.x, y:pb.peg.y});
  // coins patrol on the same path logic (they carry no physics body)
  for(const c of G.coins){
    if(c.patrol && c.base && !c.dead){
      const off = patrolOffset(c.patrol, G.ticks*DT);
      if(off){ c.x = c.base.x + off.x; c.y = c.base.y + off.y; }
    }
  }
  // spikes (fly mode) slide sideways on the same path logic
  for(const s of G.spikes){
    if(s.patrol && s.base){
      const off = patrolOffset(s.patrol, G.ticks*DT);
      if(off){ s.x = s.base.x + off.x; s.y = s.base.y + off.y; }
    }
  }
  followAnchor();   // anchors stuck onto moving bodies ride along

  if(G.state.mode==='aiming'){
    const c = clampAim();
    G.head.setNextKinematicTranslation(c);
    G.aimPrev = c;                     // next sweep starts from the resolved spot
  }
  if(G.state.mode==='resting'){
    // soft tongue: tension only exists once it's stretched past its rest
    // length, so a hard catch stretches it and gets sprung back
    const t = G.head.translation(), peg = G.state.peg;
    const dx = t.x-peg.x, dy = t.y-peg.y, d = Math.hypot(dx,dy);
    if(d > P.hang + P.maxStretch){
      // a moving anchor (or body shoving the player) stretched the tongue
      // to its absolute limit — the pad slips off cleanly, no yank
      G.head.setLinearDamping(P.airDrag);
      G.state = {mode:'flying', from:null, fromPhase:2, age:60};
      G.cooldown = 0; G.stallFrames = 0;
      sfx.slip();
    } else if(d > P.hang){
      const nx = dx/d, ny = dy/d;
      const v = G.head.linvel();
      const vr = v.x*nx + v.y*ny;   // radial (stretch) speed
      // spring + radial damping so the stretch-bounce dissipates quickly;
      // clamped at zero because a tongue can only pull, never push
      const fd = 0.45 * 2*Math.sqrt(P.ropeK * G.head.mass()) * vr;
      const f = Math.max(P.ropeK * (d - P.hang) + fd, 0) * DT;
      G.head.applyImpulse({x:-nx*f, y:-ny*f}, true);
    }
  }
  // kinematic polygons and material balls patrol between their waypoints
  for(const pb of [...G.polyBodies, ...G.ballBodies]){
    if(pb.def.body==='kinematic' && pb.def.patrol){
      const off = patrolOffset(pb.def.patrol, G.ticks*DT);
      if(off) pb.body.setNextKinematicTranslation({x:pb.base.x+off.x, y:pb.base.y+off.y});
    }
  }
  enemyTick();      // ghost steering, rolly drive, jumper wind-ups — pre-step
  G.world.step();

  // teleport portals: the player mid-flight/roll, every enemy ball, and any
  // free dynamic material ball — send balls through a portal and they just
  // keep coming back. Pinned balls stay put: teleporting a jointed body
  // would only fight its own pin.
  if(G.portals.length){
    if(G.state.mode==='flying' || G.state.mode==='grounded') portalHop(G.head, G.headLock, 'p');
    for(const cb of G.circleBodies) portalHop(cb.body, cb, 'portLock');
    for(const bb of G.ballBodies)
      if(bb.def.body==='dynamic' && !bb.def.pin) portalHop(bb.body, bb, 'portLock');
  }

  // enemy balls are deadly on touch, same rule as thorns — they're rolling
  // hazards, not physics toys, so the player never has to wrestle one
  if(G.state.mode!=='done'){
    const t = G.head.translation();
    for(const cb of G.circleBodies){
      const bt = cb.body.translation();
      if(Math.hypot(t.x-bt.x, t.y-bt.y) < P.headRadius + (cb.def.r||0.45) + 0.06){
        gameOver();
        break;
      }
    }
  }

  // fly-mode spikes are deadly on touch (AABB vs the head circle, approximated)
  if(G.state.mode!=='done' && G.spikes.length){
    const t = G.head.translation(), r = P.headRadius;
    for(const s of G.spikes){
      if(Math.abs(t.x - s.x) < s.hw + r && Math.abs(t.y - s.y) < s.hh + r){ gameOver(); break; }
    }
  }

  // deadly (thorn) polygons kill on touch, in any mode and any state —
  // even while aiming: a kinematic one can chase you, and dragging
  // yourself into thorns is on you.
  if(G.state.mode!=='done'){
    const t = G.head.translation();
    outer:
    for(const pb of G.polyBodies){
      if(!(MATERIALS[pb.def.mat] || {}).deadly) continue;
      const wv = polyWorldVerts(pb);
      for(let i=0;i<wv.length;i++){
        if(distToSeg(t.x, t.y, wv[i], wv[(i+1)%wv.length]) < P.headRadius + 0.12){
          gameOver(); break outer;
        }
      }
    }
    if(G.state.mode!=='done') for(const bb of G.ballBodies){
      if(!(MATERIALS[bb.def.mat] || {}).deadly) continue;
      const bt = bb.body.translation();
      if(Math.hypot(t.x-bt.x, t.y-bt.y) < P.headRadius + (bb.def.r||0.6) + 0.12){
        gameOver(); break;
      }
    }
  }

  // coin pickups: any time the axolotl is loose in the world (not mid-aim)
  if(G.coins.length && G.state.mode!=='done' && G.state.mode!=='aiming')
    collectCoins(G.head.translation());

  if(G.state.mode==='flying'){
    G.state.age++;
    const t = G.head.translation();
    G.trail.push({x:t.x, y:t.y, life:1});
    if(reachedExit(t)){ win(); }
    else {
      const CR = P.headRadius + P.attachPad;
      let landed = false;
      for(const p of G.pegs){
        if(p.dead) continue;
        const d = Math.hypot(t.x-p.x, t.y-p.y);
        if(p===G.state.from){
          if(d < CR){ if(G.state.fromPhase===0) G.state.fromPhase = 1; }
          else if(G.state.fromPhase===1) G.state.fromPhase = 2;
          // eligible again only after passing through and leaving, or after
          // a generous timeout (covers weird trajectories that never enter)
          if(!(G.state.fromPhase===2 || G.state.age > 50) || G.cooldown>0) continue;
        }
        if(d < CR){ attach(p); landed = true; break; }
      }
      // once the axolotl has rolled to a stop it becomes grabbable in place
      if(!landed){
        const v = G.head.linvel();
        if(Math.hypot(v.x,v.y) < 0.5){
          if(++G.stallFrames > P.settle*60){
            G.state = {mode:'grounded'};
            sfx.ground();
          }
        } else G.stallFrames = 0;
      }
    }
  } else if(G.state.mode==='grounded' || G.state.mode==='resting'){
    // still dynamic: it can swing or roll into an apple or the vortex
    const t = G.head.translation();
    if(reachedExit(t)){ win(); }
    else if(G.state.mode==='grounded'){
      const CR = P.headRadius + P.attachPad;
      for(const p of G.pegs){
        if(p.dead) continue;
        if(Math.hypot(t.x-p.x, t.y-p.y) < CR){ attach(p); break; }
      }
    }
  }

  // unlock gates: designed shapes with a `cost` vanish the moment the score
  // reaches it — run right after the pickups above so a gate never survives
  // the tick that paid for it (and a deadly gate can't kill on the next one)
  if(G.gameMode!=='endless') openGates();

  // endless mode: camera ratchets upward, apples spawn ahead and fall away behind
  if(G.gameMode==='endless'){
    if(G.state.mode!=='done'){
      const t = G.head.translation();
      G.minY = Math.min(G.minY, t.y);
      // camera always follows upward; downward only during a real fall —
      // the axolotl must be loose AND moving down, so neither pulling down to
      // aim nor the moment just after a launch drags the view down.
      // CAM_LINE keeps the axolotl low in the frame so most of the screen
      // shows the apples above — the ones the next jump is aimed at
      if(G.camParked && !axolotlAtRest()) G.camParked = false;   // it moved → resume follow
      const want = Math.min(t.y - my()*CAM_LINE, camClampY(0, G.lvlH));
      const falling = (G.state.mode==='flying' || G.state.mode==='grounded') && G.head.linvel().y > 1;
      // parked (panned while at rest): hold the view, don't ratchet toward the player
      if(!G.camParked && (want < G.camTarget || falling)) G.camTarget = want;
      // fly mode's wider shaft scrolls horizontally to keep the player in frame,
      // but NOT while aiming — the world must hold still under a pull-back sling
      if(G.endlessKind==='fly' && !G.camParked && G.state.mode!=='aiming')
        G.camTargetX = camClampX(t.x - mx()/2, G.lvlW);
      // generate up to whichever is higher — the target or a parked scout view —
      // so panning up to plan a shot actually shows what's up there
      const genTo = Math.min(G.camTarget, G.camY) - 15;
      if(G.endlessKind==='fly'){ genFlyUpTo(genTo); spawnGenerated(); }
      else {
        genPegsUpTo(genTo);
        // fling: once the first launch is away, the thorn floor climbs upward
        // forever — resting is safe only for as long as it takes to catch up
        if(G.shots > 0) G.spikeBase -= P.spikeRise*DT;
      }
      // only the thorns on the (rising) ground kill you — in any state, same
      // rule as deadly polygons: they can climb into a drawn-back aim, and
      // dragging yourself into them is on you
      if(t.y + P.headRadius > G.spikeBase - SPIKE_H + 0.15){ gameOver(); }
      const h = Math.max(0, Math.round(G.baseY - G.minY));
      if(h !== G.lastShownH){ G.lastShownH = h; document.getElementById('height').textContent = h; }
    }
    // unused apples stay forever — you might catch one on the way down;
    // only harvested ones get removed once they've faded out
    G.pegs = G.pegs.filter(p => !p.dead || p.fade > 0 || p===G.state.peg || p===G.state.from);
    // fly mode: drop spikes, uncollected coins, and generated enemies once
    // they're well below the view so nothing grows without bound over a climb
    if(G.endlessKind==='fly'){
      const cutoff = G.camY + my() + 8;
      G.spikes = G.spikes.filter(s => s.y < cutoff);
      G.coins  = G.coins.filter(c => c.y < cutoff || (c.dead && c.fade > 0));
      const drop = arr => arr.filter(b=>{
        if(b.body.translation().y < cutoff) return true;
        G.world.removeRigidBody(b.body);
        b.def.culled = true;
        return false;
      });
      G.circleBodies = drop(G.circleBodies);
      G.ballBodies   = drop(G.ballBodies);
      // keep the def lists in step (the ghost cap counts G.circles)
      G.circles = G.circles.filter(c=>!c.culled);
      G.balls   = G.balls.filter(b=>!b.culled);
    }
  }
  // harvested apples tumble away in every mode (levels keep the peg object
  // around for the score, it just stops drawing once faded out)
  for(const p of G.pegs){
    if(p.dead && p.fade > 0){ p.vy += P.gravity*DT; p.y += p.vy*DT; p.fade -= 0.008; }
  }
  // collected coins tumble away the same way, then drop out of the list
  for(const c of G.coins){
    if(c.dead && c.fade > 0){ c.vy += P.gravity*DT; c.y += c.vy*DT; c.fade -= 0.02; }
  }
  G.coins = G.coins.filter(c => !c.dead || c.fade > 0);
  // big levels: the camera follows in both axes, clamped to the level bounds.
  // Frozen while aiming so the world doesn't slide under the player's finger.
  if(G.gameMode==='levels' && G.state.mode!=='done' && G.state.mode!=='aiming'){
    if(G.camParked && !axolotlAtRest()) G.camParked = false;   // it moved → resume follow
    if(!G.camParked){
      const t = G.head.translation();
      G.camTargetX = camClampX(t.x - mx()/2, G.lvlW);
      G.camTarget  = camClampY(t.y - my()*0.5, G.lvlH);
    }
  }
  // while peeking, the drag owns the camera; on release this lerp gently carries
  // the view back to the player — unless it's parked (panned while at rest), in
  // which case it holds until the axolotl moves
  if(!peek && !G.camParked){
    // wide view: when the viewport outgrows the level the clamps become
    // constants (X centred, Y ground-anchored) — re-assert them every tick so
    // toggling mid-run glides the camera over instead of leaving it stale
    if(G.lvlW < mx()) G.camTargetX = camClampX(G.camTargetX, G.lvlW);
    if(G.lvlH < my()) G.camTarget  = Math.min(G.camTarget, G.lvlH - my());
    G.camX += (G.camTargetX - G.camX)*0.08;
    G.camY += (G.camTarget - G.camY)*0.08;
  }

  // decay effects
  for(const q of G.trail) q.life -= 0.045;
  G.trail = G.trail.filter(q=>q.life>0);
  for(const p of G.particles){
    p.x += p.vx*DT; p.y += p.vy*DT; p.vy += 4*DT; p.life -= 0.022;
  }
  G.particles = G.particles.filter(p=>p.life>0);
  for(const w of G.winds){ w.x += w.vx*DT; w.y += w.vy*DT; w.life -= 0.028; }
  G.winds = G.winds.filter(w=>w.life>0);
  // gate-burst debris: shards tumble under gravity, shockwaves swell and thin
  for(const s of G.shards){
    s.x += s.vx*DT; s.y += s.vy*DT; s.vy += P.gravity*DT;
    s.rot += s.vrot*DT; s.life -= 0.016;
  }
  G.shards = G.shards.filter(s=>s.life>0);
  for(const r of G.rings){ r.r += r.vr*DT; r.vr *= 0.94; r.life -= 0.05; }
  G.rings = G.rings.filter(r=>r.life>0);
}

// Unlock gates: any placed polygon, material ball, or enemy ball carrying a
// `cost` is removed from the world once the level score reaches that cost.
// Threshold, not spend — the score is never consumed, so the HUD and the
// win-screen tallies are untouched. Deterministic (a pure function of sim
// state), so replays need no extra events.
function openGates(){
  const opened = [];
  const keep = arr => arr.filter(b=>{
    if(b.def.cost && levelScore().got >= b.def.cost){ opened.push(b); return false; }
    return true;
  });
  if(G.polyBodies.some(b=>b.def.cost))   G.polyBodies   = keep(G.polyBodies);
  if(G.ballBodies.some(b=>b.def.cost))   G.ballBodies   = keep(G.ballBodies);
  if(G.circleBodies.some(b=>b.def.cost)) G.circleBodies = keep(G.circleBodies);
  for(const b of opened){
    const t = b.body.translation();
    // tongue anchored to (or riding) the vanishing body → slip off cleanly,
    // same beat as the max-stretch slip above. Score can't normally change
    // mid-aim (pickups pause while aiming), but this keeps any future score
    // source from stranding a kinematic head on a body that no longer exists.
    const peg = G.state.peg;
    if(peg && (peg.src===b || (peg.follow && peg.follow.pb===b))){
      if(G.state.mode==='aiming'){
        G.head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        solidHead();
        G.aim = null; G.aimPrev = null;
      }
      if(G.state.mode==='aiming' || G.state.mode==='resting'){
        G.head.setLinearDamping(P.airDrag);
        G.state = {mode:'flying', from:null, fromPhase:2, age:60};
        G.cooldown = 0; G.stallFrames = 0;
        sfx.slip();
      }
    }
    // takes its colliders and joints along; a spinner's invisible anchor/arm
    // helpers linger but collide with nothing and are rebuilt on reset
    G.world.removeRigidBody(b.body);
    explodeGate(b, t);
  }
  if(opened.length) sfx.shatter();
}

// a gate going down is a real event — sell it: a shockwave ring, a spray of
// spinning shards in the material's colour, and a warm flash of sparks
function explodeGate(b, t){
  const col = (MATERIALS[b.def.mat] || {}).fill || '#8b93a8';
  // rough footprint radius so a big wall throws more, further, than a pebble
  const R = b.local ? Math.max(...b.local.map(v=>Math.hypot(v.x, v.y)))
                    : (b.def.r || 0.5);
  G.rings.push({x:t.x, y:t.y, r: R*0.4, vr: 11 + R*3, life: 1});
  const n = Math.min(42, Math.round(16 + R*8));
  for(let i=0;i<n;i++){
    const a = Math.random()*Math.PI*2, sp = 2.5 + Math.random()*5.5;
    const rr = Math.random()*R*0.8;
    G.shards.push({
      x: t.x + Math.cos(a)*rr, y: t.y + Math.sin(a)*rr,
      vx: Math.cos(a)*sp, vy: Math.sin(a)*sp - 2.5,
      rot: Math.random()*Math.PI*2, vrot: (Math.random()-0.5)*14,
      size: 0.09 + Math.random()*0.2, life: 1, color: col,
    });
  }
  burst(t.x, t.y, '#ffe08a', 14);
}

export let last = performance.now(), acc = 0;
let doneSince = 0;   // when the settled end screen appeared (see freeze below)

export function frame(now){
  // the designer overlay and any non-simulating view (home / levels / settings)
  // pause the sim — the world stays built and warm, but nothing steps or draws
  // until Play (or the Watch Replays feed, which drives the same canvas) is
  // showing again. A video export drives tick+draw itself (videoExport.js), so
  // this loop stands down for it too.
  const view = document.body.dataset.view;
  if(G.designing || G.exporting || (view!=='play' && view!=='watch')){
    last = now; acc = 0;
    requestAnimationFrame(frame);
    return;
  }
  // the end-of-run overlay sits over a frozen scene: once the outro has played
  // and the tumbling apples/confetti have had time to fade (~4 s), stop
  // stepping and drawing entirely. The overlay's backdrop blur then goes
  // static — repainting it every frame over the (wide-view-sized) canvas is
  // what made the end-screen buttons laggy. Restart, replay or the next level
  // all leave mode 'done', which resumes the loop instantly.
  if(view==='play' && !G.replaying && G.state.mode==='done' && !G.outro){
    if(!doneSince) doneSince = now;
    if(now - doneSince > 4000){
      last = now; acc = 0;
      requestAnimationFrame(frame);
      return;
    }
  } else doneSince = 0;
  acc = Math.min(acc + (now - last), 250);   // cap catch-up after tab switch
  last = now;
  // holdSim: keep drawing but don't step — a freshly staged level waits on its
  // first frame while a slide (watch feed / win-screen next-level) moves it
  // into view; play begins only once the slide releases it
  if(G.holdSim) acc = 0;
  else while(acc >= 1000/60){ tick(); acc -= 1000/60; }
  draw(now);
  requestAnimationFrame(frame);
}

// Hold the finished run on-canvas for a beat, then reveal the end screen. Both
// win() and gameOver() hand us a `reveal` closure that pops their overlay; we
// run it once the celebration has played so a level's ending never cuts off
// abruptly into a panel of buttons.
const OUTRO_DUR = 60;   // ticks (~1s at 60fps)
export function scheduleOutro(kind, reveal){
  G.outro = {kind, t:0, dur: OUTRO_DUR, reveal};
}

function advanceOutro(){
  const o = G.outro;
  if(!o) return;
  o.t++;
  // a winning run's celebration is the burrow door swinging open and flooding
  // friendly yellow light out (drawn in draw.js) — no confetti
  if(o.t >= o.dur){
    const reveal = o.reveal;
    G.outro = null;
    if(reveal) reveal();
  }
}

export function gameOver(){
  finishRecording();              // freeze the attempt's input stream for replay
  const timeMs = performance.now() - G.startT;
  // the death overlay is deferred (scheduleOutro below), so build its reveal now
  let deathInfo;
  if(G.gameMode==='endless'){
    const h = Math.max(0, Math.round(G.baseY - G.minY));
    // a continuous run has no 'complete' — the death event carries how it went
    trackEvent('death', {timeMs, stats: {height: h, apples: G.apples,
                                         shots: G.shots, winds: G.windsSent}});
    G.bestH = Math.max(G.bestH, h);
    localStorage.setItem('slingBestH', G.bestH);
    deathInfo = {text: `Ouch! ${h} m · ${G.apples} · Best: ${G.bestH} m`,
                 againLabel: 'Climb again'};
  } else {
    trackEvent('death', {timeMs, stats: {apples: G.apples,
                                         shots: G.shots, winds: G.windsSent}});
    // failed attempts feed the replay wall too — a spectacular death is a short
    const s = levelScore();
    submitReplay({won: false, points: s.got, pointsTotal: s.total, star: false, timeMs});
    deathInfo = {text: 'Ouch! That stings.', againLabel: 'Try again'};
  }
  if(!G.replaying) recordPlay(currentLevelRef());   // "played" mark, even unwon
  updateHud();
  // stay ragdoll during the outro beat: a little death-hop, then physics keeps
  // it tumbling and flopping while the screen holds. Restore solid collisions in
  // case death interrupted an aim (the head is ghosted while drawing back).
  G.head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  solidHead();
  G.head.setLinearDamping(P.airDrag);
  G.head.applyImpulse({x:(Math.random()-0.5)*3*G.head.mass(), y:-2.8*G.head.mass()}, true);
  G.head.applyTorqueImpulse((Math.random()-0.5)*0.4*G.head.mass(), true);
  const t = G.head.translation();
  burst(t.x, t.y, '#7a3448', 16);   // a puff of thorn-coloured debris on impact
  sfx.ground();
  G.state = {mode:'done', result:'ko'};
  endReplay();                    // if this was a replay, hand input back
  // hold on the flop for a beat, then bring up the death screen
  scheduleOutro('ko', ()=>{
    if(G.watching) return;        // the watch feed advances itself — no end screen
    showPublishOnWin(null);       // no publishing from the death screen
    showDeath(deathInfo);
    showReplayButton(hasReplay());
    showEditButton(G.testing);      // playtest → one-click back to the editor
  });
}
