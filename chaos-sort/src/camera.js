// The play camera: while a run is on, the view rides the vehicle.
//
// The target is the mass-weighted centre of the biggest connected piece of
// the build (sim/ship.js decides which that is), pushed a little way along
// its velocity so what you are driving into is on screen. The camera eases
// toward that point every step; zoom is never touched, it stays wherever
// the player left it.
//
// Following is the player's to cancel: a pan (or Home) during a run drops
// it for the rest of that run, and Play turns it back on.
//
// The view you were building in is yours: Play remembers it and Stop puts
// it straight back, however far the vehicle drove off. It is watched here
// rather than pushed from sim/ship.js so that anything that ends a run —
// the button, the key, loading a design — behaves the same way.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';
import { cam } from './core.js';
import { followTarget } from './sim/ship.js';

const F = () => CONFIG.camera.follow;

let wasPlaying = false;
let buildView = null;      // { x, y, zoom } from the moment Play was pressed

export function releaseFollow() { G.camFollow = false; }

export function tickCamera(dt) {
  if (G.playing !== wasPlaying) {
    wasPlaying = G.playing;
    if (G.playing) buildView = { x: cam.x, y: cam.y, zoom: cam.zoom };
    else if (buildView) { Object.assign(cam, buildView); buildView = null; }
  }
  if (!G.camFollow || !G.playing) return;
  const t = followTarget();
  if (!t) return;
  const f = F();
  const lead = Math.min(1, f.maxLead / Math.max(1e-6, Math.hypot(t.vx, t.vy) * f.lead));
  const tx = t.x + t.vx * f.lead * lead, ty = t.y + t.vy * f.lead * lead;
  const k = 1 - Math.exp(-f.smooth * dt);      // frame-rate independent ease
  cam.x += (tx - cam.x) * k;
  cam.y += (ty - cam.y) * k;
}
