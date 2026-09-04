// Renders the whole scene from G every frame. Flat fills only. Reads the
// registries for shapes; never branches on a specific type id.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { ctx, W, H, S, cam, worldToScreen } from '../core.js';
import { shapeOf } from '../registry/shapes.js';
import { heldIn } from '../sim/bins.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;

function withPose(x, y, angle, fn) {
  const [sx, sy] = worldToScreen(x, y);
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(angle || 0); fn(); ctx.restore();
}

function drawGrid() {
  const s = S(), g = R.grid.size;
  const [x0, y0] = [cam.x - W / 2 / s, cam.y - H / 2 / s];
  const [x1, y1] = [cam.x + W / 2 / s, cam.y + H / 2 / s];
  const r = R.grid.dot;
  ctx.fillStyle = R.grid.color;
  ctx.beginPath();
  for (let x = Math.floor(x0 / g) * g; x <= x1; x += g) {
    for (let y = Math.floor(y0 / g) * g; y <= y1; y += g) {
      if (y >= CONFIG.world.floorY) continue;   // no dots on the floor slab
      const [sx, sy] = worldToScreen(x, y);
      ctx.moveTo(sx + r, sy); ctx.arc(sx, sy, r, 0, TAU);
    }
  }
  ctx.fill();
}

function drawFloor() {
  const w = CONFIG.world, s = S();
  const [sx, sy] = worldToScreen(-w.floorHalfWidth, w.floorY);
  const wpx = w.floorHalfWidth * 2 * s;
  ctx.fillStyle = R.ink;
  ctx.fillRect(sx, sy, wpx, Math.max(w.floorThickness * s, H));
  ctx.fillStyle = R.inkEdge;                  // one crisp highlight line on the top edge
  ctx.fillRect(sx, sy, wpx, 1);
}

// A funnel mouth. The countdown to the next drop is a thin bar that fills
// along the lip: the only moving part.
function drawSpawner() {
  const sp = CONFIG.spawn, s = S();
  const hw = (sp.jitterX + 0.6), top = sp.y - 1.3, lip = sp.y - 0.5;
  const [x0, y0] = worldToScreen(sp.x - hw, top);
  const [x1] = worldToScreen(sp.x + hw, top);
  const [mx0, y1] = worldToScreen(sp.x - hw * 0.55, lip);
  const [mx1] = worldToScreen(sp.x + hw * 0.55, lip);
  ctx.fillStyle = R.ink;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(mx1, y1); ctx.lineTo(mx0, y1); ctx.closePath(); ctx.fill();
  const frac = Math.max(0, Math.min(1, G.spawnTimer / sp.interval));
  ctx.fillStyle = R.text;
  ctx.fillRect(mx0, y1 - 2, (mx1 - mx0) * frac, 2);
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
  }
}

// Exported so the palette can draw an icon with the same code.
export function drawComponentBody(c, def, inst, s) {
  if (def.draw) { def.draw(c, inst, s); return; }
  shapeOf(def.shape).path(c, def.geom, s);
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

function ringAround(thing, kind, pad) {
  const s = S();
  if (kind === 'component') {
    if (thing.removed) return;
    const r = thing.def.shape ? shapeOf(thing.def.shape).boundingRadius(thing.def.geom) + pad : 0.3 + pad;
    const [sx, sy] = worldToScreen(thing.inst.x, thing.inst.y);
    ctx.beginPath(); ctx.arc(sx, sy, r * s, 0, TAU); ctx.stroke();
  } else {
    if (thing.dead) return;
    const t = thing.body.translation();
    const [sx, sy] = worldToScreen(t.x, t.y);
    ctx.beginPath(); ctx.arc(sx, sy, (shapeOf(thing.type.shape).boundingRadius(thing.type.geom) + pad) * s, 0, TAU); ctx.stroke();
  }
}

function drawHover() {
  ctx.lineWidth = 1.5;
  if (G.selected && !G.selected.removed) {
    ctx.strokeStyle = R.selected; ctx.setLineDash([]);
    ringAround(G.selected, 'component', 0.2);
  }
  const h = G.pointer.drag ?? G.pointer.hover;
  if (h && h.ref !== G.selected) {
    ctx.strokeStyle = R.hover;
    ringAround(h.ref, h.kind, 0.12);
  }
}

export function render() {
  ctx.fillStyle = R.background;
  ctx.fillRect(0, 0, W, H);
  drawGrid();
  drawFields();
  drawFloor();
  drawSpawner();
  drawBins();
  drawComponents();
  drawObjects();
  drawParticles();
  drawHover();
}
