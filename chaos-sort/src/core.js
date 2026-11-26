// Canvas, camera and unit conversion. The canvas fills the browser window
// and re-sizes with it. The camera is a centre point + zoom over an
// unbounded world; Home frames the whole board.
import { CONFIG } from './gameConfig.js';
import { boardRect } from './grid.js';

export const cv = document.getElementById('c');
export const ctx = cv.getContext('2d');

export let W = 0, H = 0;
const dpr = Math.min(window.devicePixelRatio || 1, 2);

export const cam = { x: 0, y: 0, zoom: 1 };

// The view that fits a world rectangle on screen with some air round it,
// zoomed no closer than `maxZoom`. `insets` are screen pixels the UI covers:
// the rectangle is fitted into what is left and centred there.
export function viewFitting(x0, y0, x1, y1, pad = 0.08, maxZoom = 1.4, insets = { left: 0, right: 0, top: 0, bottom: 0 }) {
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const aw = Math.max(200, W - insets.left - insets.right), ah = Math.max(200, H - insets.top - insets.bottom);
  const zx = (aw * (1 - pad * 2)) / (bw * CONFIG.pixelsPerMeter);
  const zy = (ah * (1 - pad * 2)) / (bh * CONFIG.pixelsPerMeter);
  const z = CONFIG.camera.zoom;
  const zoom = Math.min(maxZoom, Math.max(z.min, Math.min(zx, zy)));
  const s = CONFIG.pixelsPerMeter * zoom;
  const dx = (insets.left - insets.right) / 2 / s, dy = (insets.top - insets.bottom) / 2 / s;
  return { x: (x0 + x1) / 2 - dx, y: (y0 + y1) / 2 - dy, zoom };
}

// Home (the button / H): the whole board, spout to vault, in the space the
// panels leave free.
export function goHome() {
  const r = boardRect(), B = CONFIG.board, C = CONFIG.camera;
  Object.assign(cam, viewFitting(r.x0 - B.wallGap - B.wallThickness, r.y0 - B.spoutHeight, r.x1 + B.wallGap + B.wallThickness, r.y1 + B.vaultDepth + 1.2, C.fitPad, C.fitMaxZoom, C.viewInsets));
}

// current pixels-per-metre
export const S = () => CONFIG.pixelsPerMeter * cam.zoom;

export function resize() {
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', () => { resize(); goHome(); });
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
