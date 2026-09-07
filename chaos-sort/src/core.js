// Canvas, camera and unit conversion. The canvas fills the browser window
// and re-sizes with it. The camera is a centre point + zoom over an
// unbounded world; there are no clamps anywhere.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';

export const cv = document.getElementById('c');
export const ctx = cv.getContext('2d');

export let W = 0, H = 0;
const dpr = Math.min(window.devicePixelRatio || 1, 2);

export const cam = { x: CONFIG.camera.start.x, y: CONFIG.camera.start.y, zoom: CONFIG.camera.homeZoom };

// Snap back to the facility (the Home button / H key). Mid-run this also
// stops the camera following the vehicle, otherwise it would slide straight
// back to it.
export function goHome() {
  cam.x = CONFIG.camera.start.x; cam.y = CONFIG.camera.start.y; cam.zoom = CONFIG.camera.homeZoom;
  G.camFollow = false;
}

// current pixels-per-metre
export const S = () => CONFIG.pixelsPerMeter * cam.zoom;

export function resize() {
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

export function worldToScreen(wx, wy) {
  const s = S();
  return [W / 2 + (wx - cam.x) * s, H / 2 + (wy - cam.y) * s];
}
export function screenToWorld(sx, sy) {
  const s = S();
  return [cam.x + (sx - W / 2) / s, cam.y + (sy - H / 2) / s];
}

// Zoom about a screen point so the world under the cursor stays put.
export function zoomAt(sx, sy, factor) {
  const [wx, wy] = screenToWorld(sx, sy);
  const z = CONFIG.camera.zoom;
  cam.zoom = Math.min(z.max, Math.max(z.min, cam.zoom * factor));
  const [nx, ny] = screenToWorld(sx, sy);
  cam.x += wx - nx; cam.y += wy - ny;
}
