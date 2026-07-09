// Auto-climb AI (fling mode): sweeps launch angle × tension, simulates each shot
// with the same integration the physics uses, and takes the one that catches the
// highest apple. Drives the "🤖 Auto" toggle.
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { G } from '../state.js';
import { P } from '../config/params.js';
import { mx, my, DT, SPIKE_H } from '../core.js';
import { attach } from './mechanics.js';
import { icon } from '../ui/icons.js';

// -------------------------------------------------------------------
// Auto climb — sweeps launch angle × tension, simulates each shot with
// the same integration the physics uses, and takes the one that catches
// the highest apple. Shots that would clip a wall or the thorns are out.
// -------------------------------------------------------------------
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
      if(ay + r > my() - SPIKE_H) continue;               // don't dip into the thorns
      let px = ax, py = ay, vx = cx*s*P.launch, vy = cy*s*P.launch;
      for(let i = 0; i < 240; i++){
        vy += P.gravity*DT; vx *= damp; vy *= damp;
        px += vx*DT; py += vy*DT;
        if(px < r || px > mx()-r) break;                  // wall bounces are a gamble — pass
        if(py + r > my() - SPIKE_H + 0.15) break;         // thorned
        let hit = null;
        for(const p of targets){
          if(Math.hypot(px-p.x, py-p.y) < CR){ hit = p; break; }
        }
        if(hit){
          if(!best || hit.y < best.y || (hit.y === best.y && i < best.i))
            best = {a:{x:ax, y:ay}, target:hit, y:hit.y, i};
          break;
        }
      }
    }
  }
  return best;
}

export function startAutoShot(){
  const plan = autoThink();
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
