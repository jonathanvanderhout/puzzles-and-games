// Renders the whole scene from G every frame. Flat fills only. Reads the
// registries for shapes; never branches on a specific type id.
// Order, back to front: stars, planet, grid, fields, ground, components,
// objects, particles, hover.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { ctx, W, H, S, cam, worldToScreen } from '../core.js';
import { shapeOf } from '../registry/shapes.js';
import { geomFor } from '../registry/components.js';
import { CELL, gridBounds, centerOf } from '../grid.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;

// The drawn planet under the ground: its top is tangent to the floor at x = 0.
function planetCenter() {
  return { x: 0, y: CONFIG.world.floorY + CONFIG.planet.radius };
}

function withPose(x, y, angle, fn) {
  const [sx, sy] = worldToScreen(x, y);
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(angle || 0); fn(); ctx.restore();
}

// visible world rectangle
function viewRect() {
  const s = S();
  return [cam.x - W / 2 / s, cam.y - H / 2 / s, cam.x + W / 2 / s, cam.y + H / 2 / s];
}

// deterministic 0..1 hash of an integer cell + salt
function hash(ix, iy, salt) {
  let h = (ix * 374761393 + iy * 668265263 + salt * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// A star field in world space: several layers of cells, one candidate star
// per cell at a hashed offset. A layer fades in as its cell size on screen
// passes fadeInPx and back out past fadeOutPx, so zooming out reveals a
// finer field instead of a wall of dots (and never draws millions).
function drawStars() {
  const st = R.stars, s = S();
  const [x0, y0, x1, y1] = viewRect();
  const pc = planetCenter(), pr = CONFIG.planet.radius;
  ctx.fillStyle = st.color;
  for (let li = 0; li < st.layers.length; li++) {
    const g = st.layers[li], px = g * s;
    if (px < st.fadeInPx || px > st.fadeOutPx * 3) continue;
    const alpha = Math.min(1, (px - st.fadeInPx) / st.fadeInPx) * Math.min(1, (st.fadeOutPx * 3 - px) / (st.fadeOutPx * 2));
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let ix = Math.floor(x0 / g); ix * g <= x1; ix++) {
      for (let iy = Math.floor(y0 / g); iy * g <= y1; iy++) {
        if (hash(ix, iy, li * 7 + 1) > st.density) continue;
        const wx = (ix + hash(ix, iy, li * 7 + 2)) * g, wy = (iy + hash(ix, iy, li * 7 + 3)) * g;
        if (Math.hypot(wx - pc.x, wy - pc.y) < pr) continue;    // not through the planet
        const [sx, sy] = worldToScreen(wx, wy);
        ctx.moveTo(sx + st.dot, sy); ctx.arc(sx, sy, st.dot, 0, TAU);
      }
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPlanet() {
  const pc = planetCenter(), s = S();
  const [sx, sy] = worldToScreen(pc.x, pc.y);
  ctx.fillStyle = R.planet;
  ctx.beginPath(); ctx.arc(sx, sy, CONFIG.planet.radius * s, 0, TAU); ctx.fill();
}

// The facility pad: the physical floor. Flat on top, and its underside
// follows the planet's curve so it reads as a cap on the surface.
function drawFloor() {
  const w = CONFIG.world, pc = planetCenter(), pr = CONFIG.planet.radius, s = S();
  const hw = w.floorHalfWidth;
  const a = Math.asin(Math.min(1, hw / pr));                // half-angle the pad subtends
  const [csx, csy] = worldToScreen(pc.x, pc.y);
  const [lx, ly] = worldToScreen(pc.x - hw, w.floorY);
  const [rx] = worldToScreen(pc.x + hw, w.floorY);
  ctx.fillStyle = R.ink;
  ctx.beginPath();
  ctx.moveTo(lx, ly); ctx.lineTo(rx, ly);
  ctx.arc(csx, csy, pr * s, -Math.PI / 2 + a, -Math.PI / 2 - a, true);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = R.inkEdge;                  // one crisp highlight line on the top edge
  ctx.fillRect(lx, ly, rx - lx, 1);
}

// The bench: the cells a job lets the player build in, hatched and edged in
// paper so it reads as a drawing on the dark, with its name on the top edge.
function drawZone() {
  const z = G.level?.zone;
  if (!z) return;
  const s = S();
  const [x0, y0] = worldToScreen(z.col0 * CELL, (z.row0) * CELL + CONFIG.world.floorY);
  const [x1, y1] = worldToScreen((z.col1 + 1) * CELL, (z.row1 + 1) * CELL + CONFIG.world.floorY);
  if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) return;
  ctx.save();
  ctx.fillStyle = R.zoneFill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.strokeStyle = R.zoneHatch; ctx.lineWidth = 1;
  const step = Math.max(8, 0.5 * s);
  ctx.beginPath();
  for (let x = x0 - (y1 - y0); x < x1; x += step) { ctx.moveTo(x, y1); ctx.lineTo(x + (y1 - y0), y0); }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = R.zone; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
  ctx.setLineDash([]);
  if (x1 - x0 > 60) {
    ctx.fillStyle = R.zone; ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    ctx.fillText('BENCH', x0 + 6, y0 - 3);
  }
}

// The build grid: faint lines over the tile area once a cell is wide enough
// on screen to mean anything, a little brighter while a tile is in hand.
function drawGrid() {
  const s = S(), px = CELL * s;
  if (px < R.gridFadeInPx) return;
  const z = G.level?.zone;
  // in a job the grid is the bench, nothing more: the level is a drawing, not a grid
  const b = z ? { x0: z.col0 * CELL, x1: (z.col1 + 1) * CELL, y0: z.row0 * CELL + CONFIG.world.floorY, y1: (z.row1 + 1) * CELL + CONFIG.world.floorY } : gridBounds();
  const [x0, y0] = worldToScreen(b.x0, b.y0), [x1, y1] = worldToScreen(b.x1, b.y1);
  if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) return;
  const dragging = G.pointer.drag?.kind === 'component';
  ctx.globalAlpha = Math.min(1, (px - R.gridFadeInPx) / R.gridFadeInPx);
  ctx.strokeStyle = dragging ? R.gridDrag : R.grid; ctx.lineWidth = 1;
  ctx.beginPath();
  const cx0 = Math.max(0, x0), cx1 = Math.min(W, x1), cy0 = Math.max(0, y0), cy1 = Math.min(H, y1);
  for (let x = b.x0; x <= b.x1 + 1e-9; x += CELL) {
    const sx = Math.round(worldToScreen(x, 0)[0]) + 0.5;
    if (sx < 0 || sx > W) continue;
    ctx.moveTo(sx, cy0); ctx.lineTo(sx, cy1);
  }
  for (let y = b.y0; y <= b.y1 + 1e-9; y += CELL) {
    const sy = Math.round(worldToScreen(0, y)[1]) + 0.5;
    if (sy < 0 || sy > H) continue;
    ctx.moveTo(cx0, sy); ctx.lineTo(cx1, sy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// darken a hex colour toward black by factor k (1 = unchanged)
const shadeCache = new Map();
function shade(hex, k) {
  const key = hex + k;
  if (!shadeCache.has(key)) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (sh) => Math.round(((n >> sh) & 255) * k);
    shadeCache.set(key, `rgb(${ch(16)},${ch(8)},${ch(0)})`);
  }
  return shadeCache.get(key);
}

function mix(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16), b = parseInt(hexB.slice(1), 16);
  const ch = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function hexAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// fields (drawUnder) go beneath the floor so a cone never bleeds through the ground
function drawFields() {
  const s = S();
  for (const c of G.components) {
    if (c.def.drawUnder) withPose(c.inst.x, c.inst.y, c.inst.angle, () => c.def.drawUnder(ctx, c.inst, s));
  }
}

function drawComponents() {
  const s = S();
  for (const c of G.components) {
    withPose(c.inst.x, c.inst.y, c.inst.angle, () => drawComponentBody(ctx, c.def, c.inst, s));
  }
}

// Exported so the palette can draw an icon with the same code.
export function drawComponentBody(c, def, inst, s) {
  if (def.draw) { def.draw(c, inst, s); return; }
  shapeOf(def.shape).path(c, geomFor(def, inst), s);
  c.fillStyle = def.fill; c.fill();
  if (def.stroke) { c.strokeStyle = def.stroke; c.lineWidth = 2; c.stroke(); }
}

function drawObjects() {
  const s = S();
  for (const o of G.objects) {
    if (o.dead) continue;
    const t = o.body.translation(), a = o.body.rotation();
    withPose(t.x, t.y, a, () => {
      if (o.type.draw) { o.type.draw(ctx, o.type, s); return; }
      const shape = shapeOf(o.type.shape);
      shape.path(ctx, o.type.geom, s);
      ctx.fillStyle = o.type.fill; ctx.fill();
      if (o.type.stroke) { ctx.strokeStyle = o.type.stroke; ctx.lineWidth = 2; ctx.stroke(); }
      if (shape.spinMark) {   // rolling is visible: a darker dot rides the rotation
        shape.spinMark(ctx, o.type.geom, s);
        ctx.fillStyle = o.type.mark ?? shade(o.type.fill, 0.55); ctx.fill();
      }
    });
  }
}

function drawParticles() {
  const s = S();
  for (const p of G.particles) {
    const [sx, sy] = worldToScreen(p.x, p.y);
    ctx.globalAlpha = 1 - p.age / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(sx, sy, p.r * s, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// A tile's cell as a rounded square path, grown by pad (metres).
function cellPath(x, y, pad) {
  const s = S(), [sx, sy] = worldToScreen(x, y), h = (CELL / 2 + pad) * s;
  ctx.beginPath(); ctx.roundRect(sx - h, sy - h, h * 2, h * 2, Math.min(h * 0.25, 0.12 * s + 2));
}

function ringAround(thing, kind, pad) {
  const s = S();
  if (kind === 'component') {
    if (thing.removed) return;
    if (thing.inPlay) {                         // in play the part is wherever the body took it: outline the shape
      const shape = shapeOf(thing.def.shape);
      withPose(thing.inst.x, thing.inst.y, thing.inst.angle, () => { shape.path(ctx, shape.pad(geomFor(thing.def, thing.inst), pad), s); ctx.stroke(); });
      return;
    }
    cellPath(thing.inst.x, thing.inst.y, pad); ctx.stroke();   // a tile is outlined by its cell
  } else {
    if (thing.dead) return;
    const t = thing.body.translation();
    const [sx, sy] = worldToScreen(t.x, t.y);
    ctx.beginPath(); ctx.arc(sx, sy, (shapeOf(thing.type.shape).boundingRadius(thing.type.geom) + pad) * s, 0, TAU); ctx.stroke();
  }
}

export function handleRadiusPx() {
  return Math.max(CONFIG.input.handleMinPixels, CONFIG.input.handleRadius * S());
}

// Handles of the selected component (the portal's exit): hollow rings,
// filled when hovered or being dragged.
function drawHandles(comp) {
  if (!comp.def.handles) return;
  const r = handleRadiusPx() * 0.6;
  const h = G.pointer.drag ?? G.pointer.hover;
  comp.def.handles.forEach((hd, i) => {
    const p = hd.get(comp.inst);
    const [sx, sy] = worldToScreen(p.x, p.y);
    const hot = h?.kind === 'handle' && h.ref === comp && h.handle === i;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU);
    if (hot) { ctx.fillStyle = R.handle; ctx.fill(); }   // hollow otherwise: whatever it marks stays visible
    ctx.strokeStyle = R.handle; ctx.stroke();
  });
}

// The cells a dragged group was refused (off the grid or already taken).
function drawBlockedCells() {
  const d = G.pointer.drag;
  if (d?.kind !== 'component' || !d.blocked) return;
  ctx.fillStyle = R.cellBlocked;
  for (const { col, row } of d.blocked) { const p = centerOf(col, row); cellPath(p.x, p.y, -0.04); ctx.fill(); }
}

function drawHover() {
  drawBlockedCells();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = R.selected; ctx.setLineDash([]);
  for (const c of G.selection) ringAround(c, 'component', 0.2);
  if (G.selected && !G.selected.removed) drawHandles(G.selected);   // handles only when it is the one
  const h = G.pointer.drag ?? G.pointer.hover;
  if (h && h.kind !== 'handle' && !G.selection.includes(h.ref)) {
    ctx.strokeStyle = R.hover;
    ringAround(h.ref, h.kind, 0.12);
  }
  drawMarquee();
}

// The box-select rectangle, in screen space, while the left button drags
// across empty space.
function drawMarquee() {
  const b = G.pointer.box;
  if (!b) return;
  const [ax, ay] = worldToScreen(b.x0, b.y0), [bx, by] = worldToScreen(b.x1, b.y1);
  const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), h = Math.abs(by - ay);
  if (w < 1 && h < 1) return;
  ctx.fillStyle = R.marqueeFill; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = R.marquee; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  ctx.setLineDash([]);
}

export function render() {
  ctx.fillStyle = R.background;
  ctx.fillRect(0, 0, W, H);
  drawStars();
  drawPlanet();
  drawZone();
  drawGrid();
  drawFields();
  if (G.floorOn) drawFloor();
  drawComponents();
  drawObjects();
  drawParticles();
  drawHover();
}
