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

// Snap back to the home view (the Home button / H key): the workshop pad,
// or the whole of the loaded level (level.js sets G.home). Mid-run this
// also stops the camera following the vehicle, otherwise it would slide
// straight back to it.
export function goHome() {
  cam.x = G.home.x; cam.y = G.home.y; cam.zoom = G.home.zoom;
  G.camFollow = false;
}

// The view that fits a world rectangle on screen with some air round it,
// zoomed no closer than `maxZoom`. Used to frame a level.
// `insets` are screen pixels the UI covers (the tag column on the left, the
// shelf on the right, the toolbar below): the rectangle is fitted into what
// is left and centred there.
export function viewFitting(x0, y0, x1, y1, pad = 0.08, maxZoom = 1.4, insets = { left: 0, right: 0, top: 0, bottom: 0 }) {
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const aw = Math.max(200, W - insets.left - insets.right), ah = Math.max(200, H - insets.top - insets.bottom);
  const zx = (aw * (1 - pad * 2)) / (bw * CONFIG.pixelsPerMeter);
  const zy = (ah * (1 - pad * 2)) / (bh * CONFIG.pixelsPerMeter);
  const z = CONFIG.camera.zoom;
  const zoom = Math.min(maxZoom, Math.max(z.min, Math.min(zx, zy)));
  const s = CONFIG.pixelsPerMeter * zoom;
  // the free area's centre is off the screen's centre by half the inset difference
  const dx = (insets.left - insets.right) / 2 / s, dy = (insets.top - insets.bottom) / 2 / s;
  return { x: (x0 + x1) / 2 - dx, y: (y0 + y1) / 2 - dy, zoom };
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
