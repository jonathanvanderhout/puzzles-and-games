// Auto-climb AI (fling mode): sweeps launch angle × tension, simulates each shot
// with the same integration the physics uses, and takes the one that catches the
// highest apple. Drives the "🤖 Auto" toggle.
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { G } from '../state.js';
import { P } from '../config/params.js';
import { mx, my, DT, SPIKE_H, CAM_LINE } from '../core.js';
import { attach, puff } from './mechanics.js';
import { icon } from '../ui/icons.js';

// -------------------------------------------------------------------
// Auto climb — sweeps launch angle × tension, simulates each shot with
// the same integration the physics uses, and takes the one that catches
// the highest apple. Shots that would clip a wall or the thorns are out.
// -------------------------------------------------------------------
// target choice score, lower = better (y grows downward, so height wins).
// Blue (wind) apples restock the tap-puff, so they're worth a detour — a
// bigger one when the charges are running low
function targetScore(p){
  return p.y - (p.type==='wind' ? (G.puffs <= 3 ? 3.0 : 1.2) : 0);
}

export function autoThink(){
  const peg = G.state.peg;
  const CR = P.headRadius + P.attachPad, r = P.headRadius;
  const damp = 1/(1 + P.airDrag*DT);
  const targets = G.pegs.filter(p => !p.dead && p !== peg);
  if(!targets.length) return null;
  let best = null;
  const ANGLES = 88, TENSIONS = 7;
  for(let ai = 0; ai <= ANGLES; ai++){
    const ang = -Math.PI*0.02 - Math.PI*0.96*ai/ANGLES;   // sweep the upward arc
    const cx = Math.cos(ang), cy = Math.sin(ang);
    for(let ti = 1; ti <= TENSIONS; ti++){
      const s = P.maxStretch * ti/TENSIONS;
      // pull-back point sits opposite the launch direction, past tongue rest length
      const ax = peg.x - cx*(P.hang + s), ay = peg.y - cy*(P.hang + s);
      if(ax < r || ax > mx()-r) continue;
      if(ay + r > G.spikeBase - SPIKE_H) continue;        // don't dip into the (rising) thorns
      let px = ax, py = ay, vx = cx*s*P.launch, vy = cy*s*P.launch;
      for(let i = 0; i < 240; i++){
        vy += P.gravity*DT; vx *= damp; vy *= damp;
        px += vx*DT; py += vy*DT;
        if(px < r || px > mx()-r) break;                  // wall bounces are a gamble — pass
        if(py + r > G.spikeBase - SPIKE_H + 0.15) break;  // thorned
        let hit = null;
        for(const p of targets){
          if(Math.hypot(px-p.x, py-p.y) < CR){ hit = p; break; }
        }
        if(hit){
          const sc = targetScore(hit);
          if(!best || sc < best.sc || (sc === best.sc && i < best.i))
            best = {a:{x:ax, y:ay}, target:hit, sc, i};
          break;
        }
      }
    }
  }
  return best;
}

// the pegs a loose axolotl could actually catch right now: alive, and not the
// launched-from peg while it's still ineligible (same rule as tick's catcher)
function liveTargets(){
  const from = (G.state.mode==='flying' && G.state.fromPhase!==2 && G.state.age<=50)
    ? G.state.from : null;
  const cur = G.state.mode==='resting' ? G.state.peg : null;
  return G.pegs.filter(p => !p.dead && p !== from && p !== cur);
}

// thorns count as "close" once they'd be visible on a following camera —
// nearer to the player than the bottom edge of the screen
function spikesNear(t){
  return G.endlessKind!=='fly' && G.shots > 0
    && G.spikeBase - SPIKE_H - t.y < my()*(1 - CAM_LINE);
}

// does the current free-flight arc catch a peg on its own? Same integration
// as autoThink; a wall or the thorns before any catch is a miss.
function flightCatches(t, v0){
  const CR = P.headRadius + P.attachPad, r = P.headRadius;
  const damp = 1/(1 + P.airDrag*DT);
  const targets = liveTargets();
  let px = t.x, py = t.y, vx = v0.x, vy = v0.y;
  for(let i = 0; i < 240; i++){
    vy += P.gravity*DT; vx *= damp; vy *= damp;
    px += vx*DT; py += vy*DT;
    if(px < r || px > mx()-r) return false;               // wall bounce — a gamble
    if(py + r > G.spikeBase - SPIKE_H + 0.15) return false;
    for(const p of targets) if(Math.hypot(px-p.x, py-p.y) < CR) return true;
  }
  return false;
}

// find a tap direction whose wind puff (a fixed Δv kick on top of the current
// velocity) ballistically carries the axolotl within catch range of a peg —
// the same integration as autoThink, preferring the highest peg caught.
// Null when no direction reaches anything.
function puffDir(t){
  const CR = P.headRadius + P.attachPad, r = P.headRadius;
  const damp = 1/(1 + P.airDrag*DT);
  const v0 = G.head.linvel();
  const targets = liveTargets();
  if(!targets.length) return null;
  let best = null;
  const ANGLES = 88;
  for(let ai = 0; ai <= ANGLES; ai++){
    const ang = -Math.PI*0.02 - Math.PI*0.96*ai/ANGLES;   // sweep the upward arc
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let px = t.x, py = t.y, vx = v0.x + dx*P.puffForce, vy = v0.y + dy*P.puffForce;
    for(let i = 0; i < 240; i++){
      vy += P.gravity*DT; vx *= damp; vy *= damp;
      px += vx*DT; py += vy*DT;
      if(px < r || px > mx()-r) break;                    // wall bounces are a gamble — pass
      if(py + r > G.spikeBase - SPIKE_H + 0.15) break;    // thorned
      let hit = null;
      for(const p of targets){
        if(Math.hypot(px-p.x, py-p.y) < CR){ hit = p; break; }
      }
      if(hit){
        const sc = targetScore(hit);
        if(!best || sc < best.sc || (sc === best.sc && i < best.i))
          best = {dx, dy, sc, i};
        break;
      }
    }
  }
  return best && {x: best.dx, y: best.dy};
}

// One auto decision beat (called from tick when the rest countdown runs out).
// A puff is useless while the tongue holds a peg, so from a peg auto always
// leaves by slingshot — if nothing is in sling reach it launches straight up
// at full stretch and lets the mid-air wind assist (autoAirPuff) steer the
// flight. From the ground, wind is the only way back up.
export function autoAct(){
  const t = G.head.translation();
  if(G.state.mode==='resting'){
    let plan = autoThink();
    if(!plan && G.puffs > 0){
      // blind vertical launch, corrected in the air — pull-back clamped clear
      // of the rising thorns so the draw itself can't kill us
      const peg = G.state.peg, r = P.headRadius;
      const ay = Math.min(peg.y + P.hang + P.maxStretch, G.spikeBase - SPIKE_H - r - 0.25);
      if(ay > peg.y + P.hang + 0.3) plan = {a:{x:peg.x, y:ay}, target:null};
    }
    if(plan){ startAutoShot(plan); return; }
  } else if(G.puffs > 0){   // grounded
    const dir = puffDir(t);
    if(dir){ puff(t, {x:t.x+dir.x, y:t.y+dir.y}, 1); return; }
    if(spikesNear(t)){ puff(t, {x:t.x, y:t.y-1}, 1); return; }   // buy time
  }
  setAuto(false);   // nowhere to go — hand control back
}

// Mid-flight wind assist, called from tick while flying: every few ticks,
// simulate the current arc; only when it won't catch any peg (it ends in a
// wall, the thorns, or falls past everything) spend a wind charge on the
// direction that will. Checked in the air because a puff can't fight the
// tongue while the axolotl hangs from a peg.
export function autoAirPuff(){
  if(G.puffs <= 0 || G.state.age < 12) return;          // let the launch arc establish
  if(G.ticks < G.autoPuffAt || G.ticks % 6) return;     // throttle the trajectory sims
  const t = G.head.translation();
  if(flightCatches(t, G.head.linvel())) return;         // arc is fine — save the wind
  const dir = puffDir(t);
  if(dir) puff(t, {x:t.x+dir.x, y:t.y+dir.y}, 1);
  else if(spikesNear(t)) puff(t, {x:t.x, y:t.y-1}, 1);  // buy time
  else return;                                          // hopeless — don't waste wind
  G.autoPuffAt = G.ticks + 24;                          // let the new arc play out
}

export function startAutoShot(plan){
  if(!plan){ setAuto(false); return; }   // nowhere to go — hand control back
  const t = G.head.translation();
  G.head.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  G.state = {mode:'aiming', peg: G.state.peg, restLen: P.hang};
  G.aim = {x: t.x, y: t.y};
  G.aimPrev = {x: t.x, y: t.y};
  G.autoPlan = {a: plan.a, target: plan.target, from: {x: t.x, y: t.y}, t: 0, dur: 34, hold: 12};
}

export const autoBtn = document.getElementById('autoBtn');

export function setAuto(on){
  G.auto = on;
  autoBtn.innerHTML = icon('bot') + (on ? ' Auto: on' : ' Auto');
  autoBtn.classList.toggle('on', on);
  G.autoWait = -1;
  if(!on && G.autoPlan){
    // cancelled mid-pull: let go gently and settle back onto the apple
    G.autoPlan = null; G.aim = null;
    G.head.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    attach(G.state.peg, true);
  }
}

autoBtn.onclick = ()=> setAuto(!G.auto);
