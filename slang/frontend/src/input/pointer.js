
// -------------------------------------------------------------------
// Input (pointer events cover mouse + touch + pen): aiming/launch drags, the
// two-finger / right-drag camera peek, tap-to-puff, keyboard flying, and the
// reset / play-again buttons.
// -------------------------------------------------------------------
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/+esm';
import { G } from '../state.js';
import { P } from '../config/params.js';
import { cv, W, H, S, mx, my } from '../core.js';
import { puff, surfaceAnchor, nearSurface, cancelAim, release } from '../game/mechanics.js';
import { reset, manualReset } from '../game/generate.js';

function pointer(e){
  const r = cv.getBoundingClientRect();
  return {x: (e.clientX-r.left)*(W/r.width)/S + G.camX, y: (e.clientY-r.top)*(H/r.height)/S + G.camY};
}

// ---- camera peek: right-drag (mouse) or two-finger drag (touch) pans the
// view to scout the level; on release the camera eases back to the player ----
export let peek = null;          // {sx, sy, x0, y0} — drag origin + camera at grab
const touchPts = new Map();      // live touch pointers (two = peek gesture)
// peeking is a planning move: only while attached to a peg (apple) — that way
// mid-flight taps stay unambiguous, so puffs always fire instantly with no
// two-finger gesture watching to steal the first finger
// the axolotl is "at rest": anchored to a peg, or settled still on a platform.
// (aiming counts — you're anchored and lining up a shot.)
export function axolotlAtRest(){
  if(G.state.mode==='resting' || G.state.mode==='aiming') return true;
  if(G.state.mode==='grounded'){ const v = G.head.linvel(); return Math.hypot(v.x, v.y) < 0.6; }
  return false;
}
function canPeek(){
  if(G.state.mode==='resting' || G.state.mode==='aiming') return G.pegs.includes(G.state.peg);
  if(G.state.mode==='grounded') return axolotlAtRest();   // settled on a platform
  return false;
}
function clampCamX(x){ return Math.min(Math.max(x, 0), Math.max(G.lvlW - mx(), 0)); }
function clampCamY(y){
  const maxY = Math.max(G.lvlH - my(), 0);
  // endless mode is open-topped: peek as far up as you like, never below ground
  return G.gameMode==='endless' ? Math.min(y, maxY) : Math.min(Math.max(y, 0), maxY);
}
function startPeek(sx, sy){
  if(G.state.mode==='aiming' && !G.autoPlan) cancelAim();
  peek = {sx, sy, x0:G.camX, y0:G.camY};
  // panning while at rest parks the view — it won't snap back to the axolotl
  // until it moves (launches / leaves its perch)
  if(axolotlAtRest()) G.camParked = true;
}
const PEEK_GAIN = 2.5;           // pan faster than 1:1 so big maps are reachable
function movePeek(sx, sy){
  const r = cv.getBoundingClientRect();
  G.camX = clampCamX(peek.x0 - (sx-peek.sx)*PEEK_GAIN*(W/r.width)/S);
  G.camY = clampCamY(peek.y0 - (sy-peek.sy)*PEEK_GAIN*(H/r.height)/S);
}
function down(e){
  if(G.designing) return;
  if(e.pointerType==='touch'){
    touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(touchPts.size === 2){
      // second finger lands → camera peek from the fingers' midpoint
      if(canPeek()){
        const [a,b] = [...touchPts.values()];
        startPeek((a.x+b.x)/2, (a.y+b.y)/2);
      }
      e.preventDefault();
      return;
    }
  }
  if(e.button === 2){ if(canPeek()) startPeek(e.clientX, e.clientY); e.preventDefault(); return; }
  if(peek) return;                       // panning — no aiming or puffing
  const p = pointer(e), t = G.head.translation();
  const dist = Math.hypot(p.x-t.x, p.y-t.y);
  if(dist >= P.grabRadius){
    // tap clearly away from the player: a puff of wind blows it toward the tap
    // (later this will cost air apples; free while we tune the feel)
    if(dist > P.puffDead &&
       (G.state.mode==='flying' || G.state.mode==='grounded' || G.state.mode==='resting')){
      puff(t, p, dist);
      e.preventDefault();
    }
    return;
  }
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
    if(a.pb && a.pb.def.body !== 'static'){
      // moving surface: remember the spot in body-local coords so the
      // anchor rides along with it
      const tt = a.pb.body.translation(), rot = a.pb.body.rotation();
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const dx = a.x-tt.x, dy = a.y-tt.y;
      peg.follow = {pb:a.pb, lx: cr*dx + sr*dy, ly: -sr*dx + cr*dy};
    }
    G.state = {mode:'aiming', peg, restLen: Math.min(Math.max(a.dist, P.headRadius), P.hang)};
  } else return;
  G.aim = p;
  G.aimPrev = {x:t.x, y:t.y};   // sweep origin: where the drag started
  cv.setPointerCapture?.(e.pointerId);
  e.preventDefault();
}
function move(e){
  if(G.designing) return;
  if(e.pointerType==='touch' && touchPts.has(e.pointerId)){
    touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(peek && touchPts.size >= 2){
      const [a,b] = [...touchPts.values()];
      movePeek((a.x+b.x)/2, (a.y+b.y)/2);
      e.preventDefault();
      return;
    }
  } else if(peek && (e.buttons & 2)){
    movePeek(e.clientX, e.clientY);
    e.preventDefault();
    return;
  }
  if(G.state.mode==='aiming'){ G.aim = pointer(e); e.preventDefault(); }
}
function up(e){
  if(G.designing) return;
  if(e.pointerType==='touch'){
    touchPts.delete(e.pointerId);
    if(peek && touchPts.size < 2) peek = null;   // camera eases home from here
  }
  if(e.button === 2 && peek){ peek = null; e.preventDefault(); return; }
  if(G.state.mode!=='aiming' || G.autoPlan) return;   // the AI owns its own shot
  release();
  e.preventDefault();
}
function cancelPtr(e){
  touchPts.delete(e.pointerId);
  if(peek && touchPts.size < 2 && e.pointerType==='touch') peek = null;
}
cv.addEventListener('pointerdown', down);
cv.addEventListener('pointermove', move);
cv.addEventListener('pointerup', up);
window.addEventListener('pointerup', up);
window.addEventListener('pointercancel', cancelPtr);
cv.addEventListener('contextmenu', e=>e.preventDefault());   // right button = peek
// --- keyboard flying (desktop): each arrow/WASD tap fires exactly one puff in
// that direction — the keyboard twin of a single tap-puff. Costs a wind charge
// like tapping, so blue coins still gate flying. ---
const PUFF_KEYS = {
  arrowleft:[-1,0], arrowright:[1,0], arrowup:[0,-1], arrowdown:[0,1],
  a:[-1,0], d:[1,0], w:[0,-1], s:[0,1],
};
window.addEventListener('keydown', e=>{
  if(G.designing || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
  if(e.key==='r' || e.key==='R') manualReset();
  const dir = PUFF_KEYS[e.key.toLowerCase()];
  if(dir){
    e.preventDefault();                      // no page scroll while flying
    if(e.repeat) return;                     // one tap = one puff (ignore key auto-repeat)
    if(G.puffs > 0 && (G.state.mode==='flying' || G.state.mode==='grounded' || G.state.mode==='resting')){
      const t = G.head.translation();
      const mul = dir[1]===0 ? 1/3 : 1;        // left/right puffs are gentler than up/down
      puff(t, {x:t.x+dir[0], y:t.y+dir[1]}, Math.hypot(dir[0], dir[1]), mul);
    }
  }
});
document.getElementById('reset').onclick = manualReset;
document.getElementById('again').onclick = ()=>{
  // community levels just replay themselves (reset reads communityLevel, not `level`)
  if(G.gameMode==='levels' && !G.testing && !G.communityLevel){
    if(G.pendingAdvance) G.level++;
    else if(G.state.result==='win') G.level = 0;   // beat the last level → start over
  }
  reset();
};
