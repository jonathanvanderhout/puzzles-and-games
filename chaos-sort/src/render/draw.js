// Renders the whole scene from G every frame. Flat fills only. Reads the
// registries for shapes; never branches on a specific type id.
// Order, back to front: stars, planet, rings, grid, fields, pad, building,
// satellite, bins, components, objects, bullets, ships (and raiders),
// particles, hover.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { ctx, W, H, S, cam, worldToScreen } from '../core.js';
import { shapeOf } from '../registry/shapes.js';
import { geomFor } from '../registry/components.js';
import { heldIn } from '../sim/bins.js';
import { planetCenter } from '../registry/rings.js';
import { CELL, gridBounds, centerOf } from '../grid.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;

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

// The hall around the bins: a faint interior so it reads as a room, two
// solid walls in the pad's ink. The interior flashes when a rock lands and
// the wall tops warm toward ember as its health goes.
function drawBuilding() {
  const b = G.building, s = S(), floorY = CONFIG.world.floorY;
  const [x0, top] = worldToScreen(b.x0, floorY - b.height), [x1, bot] = worldToScreen(b.x1, floorY);
  ctx.fillStyle = b.flash > 0 ? hexAlpha(R.ember, 0.06 + 0.25 * b.flash) : R.building;
  ctx.fillRect(x0, top, x1 - x0, bot - top);
  const t = b.wallThickness * s, worn = 1 - b.hp / b.max;
  ctx.fillStyle = R.ink;
  ctx.fillRect(x0 - t / 2, top, t, bot - top);
  ctx.fillRect(x1 - t / 2, top, t, bot - top);
  ctx.fillStyle = worn > 0 ? hexAlpha(R.ember, 0.15 + worn * 0.7) : R.inkEdge;
  ctx.fillRect(x0 - t / 2, top, t, Math.max(1, worn * 4));
  ctx.fillRect(x1 - t / 2, top, t, Math.max(1, worn * 4));
}

// The build grid: faint lines over the tile area once a cell is wide enough
// on screen to mean anything, a little brighter while a tile is in hand.
function drawGrid() {
  const s = S(), px = CELL * s;
  if (px < R.gridFadeInPx) return;
  const b = gridBounds();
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

// The band is a faint arc; each asteroid is a flat disc in the colour of the
// object it will become. Discs never shrink below a couple of pixels so the
// belt still reads as a belt from all the way out.
function drawRings() {
  const s = S();
  for (const ring of G.rings) {
    const d = ring.def;
    const [cx, cy] = worldToScreen(d.center.x, d.center.y);
    ctx.strokeStyle = R.ring; ctx.lineWidth = d.width * s;
    ctx.beginPath(); ctx.arc(cx, cy, d.radius * s, d.arc[0], d.arc[1]); ctx.stroke();
    const r = Math.max(1.5, d.asteroidRadius * s);
    for (const a of ring.asteroids) {
      const [sx, sy] = worldToScreen(a.x, a.y);
      if (sx < -r || sy < -r || sx > W + r || sy > H + r) continue;
      ctx.fillStyle = a.type.fill;
      ctx.beginPath(); ctx.arc(sx, sy, r * a.scale, 0, TAU); ctx.fill();
    }
  }
}

// Exported so the palette can draw the fleet icon with the same code.
// Local frame, +x forward; px is the hull length in pixels.
export function drawShipBody(c, def, ship, px) {
  if (def.draw) { def.draw(c, ship, px); return; }
  c.fillStyle = def.fill;
  c.beginPath();
  c.moveTo(px * 0.55, 0);
  c.lineTo(-px * 0.45, -px * 0.32);
  c.lineTo(-px * 0.25, 0);
  c.lineTo(-px * 0.45, px * 0.32);
  c.closePath(); c.fill();
  if (ship?.cargo) {                          // the asteroid rides just behind the hull
    c.fillStyle = ship.cargo.fill;
    c.beginPath(); c.arc(-px * 0.5, 0, px * 0.2, 0, TAU); c.fill();
  }
}

function drawShips() {
  const s = S();
  for (const ship of [...G.ships, ...G.enemies]) {
    const px = Math.max(ship.type.minPixels, ship.type.size * s);
    withPose(ship.x, ship.y, ship.angle, () => drawShipBody(ctx, ship.type, ship, px));
  }
}

function drawBullets() {
  const s = S(), r = Math.max(1.5, CONFIG.defense.bullets.radius * s);
  ctx.fillStyle = R.bullet;
  ctx.beginPath();
  for (const b of G.bullets) {
    const [sx, sy] = worldToScreen(b.x, b.y);
    ctx.moveTo(sx + r, sy); ctx.arc(sx, sy, r, 0, TAU);
  }
  ctx.fill();
}

// A hull with two panels and a hopper mouth below. All ink; the only
// colour near it is whatever an unloading ship just dropped.
function drawSatellite() {
  const sat = G.satellite, C = CONFIG.satellite;
  const s = Math.max(S(), C.minPixels / C.panelSpan);   // stays a visible speck from far out
  withPose(sat.x, sat.y, 0, () => {
    const hw = C.bodyHalfWidth * s, hh = C.bodyHalfHeight * s, span = (C.panelSpan / 2) * s;
    ctx.fillStyle = R.ink;
    ctx.fillRect(-span, -hh * 0.35, span * 2, hh * 0.7);                 // panel bar
    ctx.beginPath(); ctx.roundRect(-hw, -hh, hw * 2, hh * 2, Math.min(hw, hh) * 0.4); ctx.fill();
    const m0 = hw * 0.7, m1 = hw * 0.35, top = hh, lip = C.dropOffset * s * 0.8;
    ctx.beginPath(); ctx.moveTo(-m0, top); ctx.lineTo(m0, top); ctx.lineTo(m1, lip); ctx.lineTo(-m1, lip); ctx.closePath(); ctx.fill();
    ctx.fillStyle = R.inkEdge;
    ctx.fillRect(-span, -hh * 0.35, span * 2, 1);
  });
}

// Bins are drawn in the floor's ink so each reads as one U-shaped notch in
// the ground. The only colour is a stripe on the bin floor; the count sits
// above the rim in that same colour.
function drawBins() {
  const s = S(), floorY = CONFIG.world.floorY;
  for (const bin of G.bins) {
    const hw = bin.innerHalfWidth, t = bin.wallThickness, h = bin.wallHeight;
    const [ix, iy] = worldToScreen(bin.x - hw, floorY - h);
    if (bin.flash > 0) {                       // a wrong colour just burned here
      ctx.fillStyle = hexAlpha(R.ember, 0.35 * bin.flash);
      ctx.fillRect(ix, iy, hw * 2 * s, h * s);
    }
    ctx.fillStyle = R.ink;
    for (const side of [-1, 1]) {
      const wx = bin.x + side * hw + (side < 0 ? -t : 0);
      const [wsx, wsy] = worldToScreen(wx, floorY - h);
      ctx.fillRect(wsx, wsy, t * s, h * s);
    }
    const [bx, by] = worldToScreen(bin.x - hw, floorY);
    ctx.fillStyle = bin.pulse > 0 ? mix(bin.hex, '#ffffff', bin.pulse * 0.8) : bin.hex;
    ctx.fillRect(bx, by, hw * 2 * s, 0.1 * s);
    if (0.32 * s < 7) continue;                 // zoomed far out: the count would just be a smudge
    const [lx, ly] = worldToScreen(bin.x, floorY - h - 0.18);
    ctx.fillStyle = bin.hex;
    ctx.font = `600 ${Math.max(11, 0.32 * s)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(String(heldIn(bin).length), lx, ly);
  }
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
    if (c.hp < c.maxHp) drawHealthBar(c.inst.x, c.inst.y + CELL / 2 - 0.1, CELL * 0.7, c.hp / c.maxHp, c.hit);
  }
}

// A thin bar below a damaged tile: what is left, in the tool tone, over a
// faint track. Flashes on a fresh hit.
function drawHealthBar(wx, wy, width, frac, hit = 0) {
  const s = S(), [sx, sy] = worldToScreen(wx, wy);
  const w = width * s, h = Math.max(2, 0.06 * s);
  if (w < 6) return;
  ctx.fillStyle = R.healthBack; ctx.fillRect(sx - w / 2, sy - h / 2, w, h);
  ctx.fillStyle = hit > 0 ? mix(R.health, R.ember, hit) : R.health;
  ctx.fillRect(sx - w / 2, sy - h / 2, w * frac, h);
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
  if (kind === 'satellite') {
    const [sx, sy] = worldToScreen(thing.x, thing.y);
    ctx.beginPath(); ctx.arc(sx, sy, (CONFIG.satellite.panelSpan / 2 + pad) * s, 0, TAU); ctx.stroke();
  } else if (kind === 'component') {
    if (thing.removed) return;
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
  drawRings();
  drawGrid();
  drawFields();
  drawFloor();
  drawBuilding();
  drawSatellite();
  drawBins();
  drawComponents();
  drawObjects();
  drawBullets();
  drawShips();
  drawParticles();
  drawHover();
}
