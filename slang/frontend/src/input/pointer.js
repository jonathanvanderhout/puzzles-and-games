
// -------------------------------------------------------------------
// Input (pointer events cover mouse + touch + pen): aiming/launch drags, the
// two-finger / right-drag camera peek, tap-to-puff, keyboard flying, and the
// reset / play-again buttons.
// -------------------------------------------------------------------
import { G } from '../state.js';
import { P } from '../config/params.js';
import { cv, W, H, S, mx, my, camClampX as coreClampX, camClampY as coreClampY } from '../core.js';
import { puff, beginAim, cancelAim, release, nearSurface } from '../game/mechanics.js';
import { manualReset } from '../game/generate.js';
import { record } from '../game/replay.js';

function pointer(e){
  const r = cv.getBoundingClientRect();
  return {x: (e.clientX-r.left)*(W/r.width)/S + G.camX, y: (e.clientY-r.top)*(H/r.height)/S + G.camY};
}

// ---- camera peek: right-drag (mouse) or two-finger drag (touch) pans the
// view to scout the level; on release the camera eases back to the player ----
export let peek = null;          // {sx, sy, x0, y0} — drag origin + camera at grab
const touchPts = new Map();      // live touch pointers (two = peek gesture)
// a mode transition (replay start/end, designer open) invalidates any gesture
// in progress — drop the tracked fingers and the peek so nothing carries across
export function clearTouches(){ touchPts.clear(); peek = null; }
// relative aiming: a drag can start ANYWHERE on screen, not just on the axolotl.
// aimOrigin is where the finger went down; aimRest is the pouch's rest spot at
// that moment. The pull = aimRest + (finger - aimOrigin), so the axolotl rides
// the drag delta from its rest point and the finger never has to cover it.
let aimOrigin = null, aimRest = null;
// what a touch means depends on the axolotl's situation, not where you tapped:
// on/near a surface (or hanging from a peg) → grab & aim; loose in the air → puff
function canGrab(){
  if(G.state.mode==='resting' || G.state.mode==='grounded') return true;
  return G.state.mode==='flying' && nearSurface();
}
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
function clampCamX(x){ return coreClampX(x, G.lvlW); }
function clampCamY(y){
  // endless mode is open-topped: peek as far up as you like, never below ground
  return G.gameMode==='endless' ? Math.min(y, coreClampY(y, G.lvlH)) : coreClampY(y, G.lvlH);
}
function startPeek(sx, sy){
  if(G.state.mode==='aiming' && !G.autoPlan){ record('cancel'); cancelAim(); }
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
  // touch bookkeeping runs before ANY mode guard: if G.replaying/G.designing
  // flips between a finger's down and its up, an entry stranded in touchPts
  // would make every later single touch read as "second finger" all session
  if(e.pointerType==='touch') touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if(G.designing || G.replaying) return;   // a replay owns the input stream
  if(e.pointerType==='touch' && touchPts.size === 2){
    // second finger lands → camera peek from the fingers' midpoint
    if(canPeek()){
      const [a,b] = [...touchPts.values()];
      startPeek((a.x+b.x)/2, (a.y+b.y)/2);
    }
    e.preventDefault();
    return;
  }
  if(e.button === 2){ if(canPeek()) startPeek(e.clientX, e.clientY); e.preventDefault(); return; }
  if(peek) return;                       // panning — no aiming or puffing
  const p = pointer(e), t = G.head.translation();
  if(canGrab()){
    // grab & aim from anywhere: seed the pull at zero (aim == rest) so there's
    // no jump, then move() rides the drag delta from here
    aimOrigin = p;
    aimRest = {x:t.x, y:t.y};
    if(!beginAim(aimRest)) return;
    record('grab', aimRest);
    cv.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  } else if(G.state.mode==='flying'){
    // loose in the air: a puff of wind toward the tap. A tap right on the
    // axolotl has no clear direction, so it's a dead zone.
    const dist = Math.hypot(p.x-t.x, p.y-t.y);
    if(dist > P.puffDead){
      record('puff', p);
      puff(t, p, dist);
      e.preventDefault();
    }
  }
}
function move(e){
  const tracked = e.pointerType==='touch' && touchPts.has(e.pointerId);
  if(tracked) touchPts.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if(G.designing || G.replaying) return;
  if(tracked){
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
  if(G.state.mode==='aiming'){
    const f = pointer(e);        // relative pull: the drag delta rides from the rest point
    G.aim = {x: aimRest.x + (f.x - aimOrigin.x), y: aimRest.y + (f.y - aimOrigin.y)};
    record('aim', G.aim);
    e.preventDefault();
  }
}
function up(e){
  if(e.pointerType==='touch'){
    touchPts.delete(e.pointerId);
    if(peek && touchPts.size < 2) peek = null;   // camera eases home from here
  }
  if(G.designing || G.replaying) return;
  if(e.button === 2 && peek){ peek = null; e.preventDefault(); return; }
  if(G.state.mode!=='aiming' || G.autoPlan) return;   // the AI owns its own shot
  record('release', G.aim);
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
  // the watch feed owns the keyboard while it's open (arrows step the feed)
  if(G.designing || G.watching || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
  if(e.key==='r' || e.key==='R') manualReset();
  const dir = PUFF_KEYS[e.key.toLowerCase()];
  if(dir){
    e.preventDefault();                      // no page scroll while flying
    if(e.repeat || G.replaying) return;      // one tap = one puff (ignore key auto-repeat)
    if(G.puffs > 0 && (G.state.mode==='flying' || G.state.mode==='grounded' || G.state.mode==='resting')){
      const t = G.head.translation();
      const mul = dir[1]===0 ? 1/3 : 1;        // left/right puffs are gentler than up/down
      const p = {x:t.x+dir[0], y:t.y+dir[1]};
      record('puff', p, mul);
      puff(t, p, Math.hypot(dir[0], dir[1]), mul);
    }
  }
});
document.getElementById('reset').onclick = manualReset;
