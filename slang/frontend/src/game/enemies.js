// Enemy ball behaviours. Every enemy circle carries a `kind`:
//   passive — the original free-rolling spiked boulder (no brain at all)
//   ghost   — no gravity, no collisions; drifts through walls toward the player
//   rolly   — a passive ball with a motor: torques itself toward the player
//             whenever it's sitting on a surface
//   jumper  — sits still until the player comes close, telegraphs an aim
//             wind-up, then launches itself at them like a sling shot
// All of it is a pure function of sim state + G.ticks, so replays stay exact.
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { G } from '../state.js';
import { P } from '../config/params.js';
import { DT } from '../core.js';

export const ENEMY = {
  ghostSpeed: 1.35,   // cruise speed toward the player (m/s)
  ghostSteer: 0.04,   // velocity lerp per tick — floaty, not darty
  rollyAccel: 26,     // angular acceleration budget (rad/s²)
  rollyMaxSpin: 9,    // top angular speed (rad/s)
  jumpRange: 4.2,     // player proximity that arms the jump (m)
  jumpAim: 48,        // wind-up ticks (the visible telegraph)
  jumpCool: 75,       // recovery ticks after landing before it can re-arm
  jumpTime: 0.55,     // intended flight time (s) — sets the launch arc
  jumpMax: 12.5,      // launch speed cap (m/s)
};

export const ENEMY_KINDS = ['passive', 'ghost', 'rolly', 'jumper'];

// grounded test: a short ray straight down (gravity is +y), ignoring the
// enemy's own body — true when it's resting on the floor, a shape, a peg…
function onSurface(cb){
  const bt = cb.body.translation();
  const r = cb.def.r || 0.45;
  const hit = G.world.castRay(new RAPIER.Ray(bt, {x:0, y:1}), r + 0.2, true,
                              undefined, undefined, undefined, cb.body);
  return !!hit;
}

function ghostTick(cb, i){
  const bt = cb.body.translation();
  let wx = 0, wy = 0;                       // run ends → drift to a stop
  if(G.state.mode !== 'done'){
    const t = G.head.translation();
    const dx = t.x - bt.x, dy = t.y - bt.y;
    const d = Math.hypot(dx, dy) || 1;
    // a gentle perpendicular sway so it wafts rather than beelines;
    // phase from the enemy's index keeps a pack from moving in lockstep
    const sway = Math.sin(G.ticks*0.03 + i*2.1) * 0.45;
    wx = dx/d*ENEMY.ghostSpeed - dy/d*sway;
    wy = dy/d*ENEMY.ghostSpeed + dx/d*sway;
  }
  const v = cb.body.linvel();
  cb.body.setLinvel({x: v.x + (wx - v.x)*ENEMY.ghostSteer,
                     y: v.y + (wy - v.y)*ENEMY.ghostSteer}, true);
}

function rollyTick(cb){
  if(G.state.mode === 'done' || !onSurface(cb)) return;
  const bt = cb.body.translation();
  const dir = Math.sign(G.head.translation().x - bt.x);
  if(!dir) return;
  // rolling toward +x needs +ω (y-down: contact point at +y, v = ω·r),
  // so the drive torque simply carries the sign of the chase direction.
  // Applied against the cap it also brakes a ball spinning the wrong way.
  if(dir * cb.body.angvel() >= ENEMY.rollyMaxSpin) return;
  const r = cb.def.r || 0.45;
  const I = 0.5 * cb.body.mass() * r * r;    // solid disc
  cb.body.applyTorqueImpulse(dir * I * ENEMY.rollyAccel * DT, true);
}

function jumperTick(cb){
  const J = cb.jump || (cb.jump = {phase:'idle', t:0, dir:null, charge:0});
  if(G.state.mode === 'done'){ J.phase = 'idle'; J.t = 0; J.charge = 0; return; }
  const bt = cb.body.translation();
  const t = G.head.translation();
  const dx = t.x - bt.x, dy = t.y - bt.y;
  const d = Math.hypot(dx, dy);
  if(J.phase === 'idle'){
    J.charge = 0;
    if(d < ENEMY.jumpRange && onSurface(cb)){ J.phase = 'aim'; J.t = 0; }
  } else if(J.phase === 'aim'){
    J.t++;
    J.dir = {x: dx/(d||1), y: dy/(d||1)};    // live-tracking telegraph
    J.charge = J.t / ENEMY.jumpAim;
    if(d > ENEMY.jumpRange*1.5){             // player slipped away — stand down
      J.phase = 'idle'; J.t = 0; J.charge = 0;
    } else if(J.t >= ENEMY.jumpAim){
      // ballistic launch: pick velocities that land on the player after
      // jumpTime under gravity, capped so a distant player isn't sniped
      const T = ENEMY.jumpTime;
      let vx = dx/T, vy = dy/T - 0.5*P.gravity*T;
      const sp = Math.hypot(vx, vy);
      if(sp > ENEMY.jumpMax){ vx *= ENEMY.jumpMax/sp; vy *= ENEMY.jumpMax/sp; }
      cb.body.setLinvel({x:vx, y:vy}, true);
      J.phase = 'cool'; J.t = 0; J.charge = 0;
    }
  } else if(++J.t >= ENEMY.jumpCool && onSurface(cb)){   // 'cool'
    J.phase = 'idle'; J.t = 0;
  }
}

// called once per tick, before world.step(), so forces land in this step
export function enemyTick(){
  for(let i=0; i<G.circleBodies.length; i++){
    const cb = G.circleBodies[i];
    const kind = cb.def.kind || 'passive';
    if(kind === 'ghost') ghostTick(cb, i);
    else if(kind === 'rolly') rollyTick(cb);
    else if(kind === 'jumper') jumperTick(cb);
  }
}
