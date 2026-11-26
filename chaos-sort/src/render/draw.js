// Renders the whole scene from G every frame. Flat fills only. Reads the
// registries for shapes; never branches on a specific type id.
// Order, back to front: stars, board, walls, spout, vault, pegs, fields,
// pieces, balls, particles, floating coins, hover / selection.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { ctx, W, H, S, cam, worldToScreen } from '../core.js';
import { shapeOf } from '../registry/shapes.js';
import { geomFor } from '../registry/components.js';
import { PITCH, centerOf } from '../grid.js';

const TAU = Math.PI * 2;
const R = CONFIG.render;
const B = CONFIG.board;

function withPose(x, y, angle, fn) {
  const [sx, sy] = worldToScreen(x, y);
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(angle || 0); fn(); ctx.restore();
}

function viewRect() {
  const s = S();
  return [cam.x - W / 2 / s, cam.y - H / 2 / s, cam.x + W / 2 / s, cam.y + H / 2 / s];
}

function hash(ix, iy, salt) {
  let h = (ix * 374761393 + iy * 668265263 + salt * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// A star field in world space: several layers of cells, one candidate star
// per cell at a hashed offset, fading in and out with zoom.
function drawStars() {
  const st = R.stars, s = S();
  const [x0, y0, x1, y1] = viewRect();
  ctx.fillStyle = st.color;
  for (let li = 0; li < st.layers.length; li++) {
    const g = st.layers[li], px = g * s;
    if (px < st.fadeInPx || px > st.fadeOutPx * 3) continue;
    ctx.globalAlpha = Math.min(1, (px - st.fadeInPx) / st.fadeInPx) * Math.min(1, (st.fadeOutPx * 3 - px) / (st.fadeOutPx * 2));
    ctx.beginPath();
    for (let ix = Math.floor(x0 / g); ix * g <= x1; ix++) {
      for (let iy = Math.floor(y0 / g); iy * g <= y1; iy++) {
        if (hash(ix, iy, li * 7 + 1) > st.density) continue;
        const wx = (ix + hash(ix, iy, li * 7 + 2)) * g, wy = (iy + hash(ix, iy, li * 7 + 3)) * g;
        const [sx, sy] = worldToScreen(wx, wy);
        ctx.moveTo(sx + st.dot, sy); ctx.arc(sx, sy, st.dot, 0, TAU);
      }
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// The board: a dark slab between the walls, the spout's lip at the top, the
// vault's door at the bottom with its hearts.
function drawBoard() {
  const b = G.board, s = S();
  const [x0, top] = worldToScreen(b.x0, b.top), [x1, bottom] = worldToScreen(b.x1, b.bottom);
  ctx.fillStyle = R.boardFill;
  ctx.fillRect(x0, top, x1 - x0, bottom - top);
  // walls
  const wt = B.wallThickness * s;
  ctx.fillStyle = R.wall;
  ctx.fillRect(x0 - wt, top - 1, wt, bottom - top + 2);
  ctx.fillRect(x1, top - 1, wt, bottom - top + 2);
  ctx.fillStyle = R.boardEdge;
  ctx.fillRect(x0 - 1, top, 1, bottom - top); ctx.fillRect(x1, top, 1, bottom - top);
  // spout: a lip across the top with a gap the balls come through
  const gap = (b.x1 - b.x0) * B.spoutSpread * s + 0.6 * s;
  const [, sy] = worldToScreen(0, b.spoutY - 0.45);
  ctx.fillStyle = R.spout;
  ctx.fillRect(x0, sy - 0.25 * s, (x1 - x0 - gap) / 2, 0.25 * s);
  ctx.fillRect(x1 - (x1 - x0 - gap) / 2, sy - 0.25 * s, (x1 - x0 - gap) / 2, 0.25 * s);
  // the arrival line, and the vault door below it
  const [, ay] = worldToScreen(0, b.arriveY);
  const v = G.vault;
  ctx.fillStyle = v.flash > 0 ? mixRgb(R.vault, R.vaultHit, v.flash * 0.7) : R.vault;
  ctx.fillRect(x0, ay, x1 - x0, bottom - ay);
  ctx.fillStyle = R.vaultDoor;
  ctx.fillRect(x0, ay, x1 - x0, Math.max(2, 0.08 * s));
  // hearts
  const n = v.max, r = Math.max(4, 0.22 * s), gapH = r * 2.6;
  const cx = (x0 + x1) / 2, cy = (ay + bottom) / 2 + r * 0.2;
  for (let i = 0; i < n; i++) {
    heart(cx + (i - (n - 1) / 2) * gapH, cy, r, i < v.hearts ? R.heart : R.heartLost);
  }
  if (x1 - x0 > 200) {
    ctx.fillStyle = R.text; ctx.globalAlpha = 0.5;
    ctx.font = `600 ${Math.max(9, Math.min(12, 0.24 * s))}px "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('VAULT', x0 + 0.3 * s, cy);
    ctx.globalAlpha = 1;
  }
}

function heart(x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.3, y - r * 0.1, x - r * 0.6, y - r * 1.1, x, y - r * 0.4);
  ctx.bezierCurveTo(x + r * 0.6, y - r * 1.1, x + r * 1.3, y - r * 0.1, x, y + r * 0.9);
  ctx.closePath(); ctx.fill();
}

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
function mixRgb(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16), b = parseInt(hexB.slice(1), 16);
  const ch = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

// Pegs: every one that is still solid (a piece hides the one under it), the
// hovered one lit, the selected one brighter with a ring.
function drawPegs() {
  const s = S(), r = B.pegRadius * s;
  const h = G.pointer.hover?.kind === 'peg' ? G.pointer.hover : null;
  const sel = G.pegSel;
  ctx.fillStyle = R.peg;
  ctx.beginPath();
  for (const peg of G.board.pegs.values()) {
    if (!peg.on) continue;
    if ((h && h.col === peg.col && h.row === peg.row) || (sel && sel.col === peg.col && sel.row === peg.row)) continue;
    const [sx, sy] = worldToScreen(peg.x, peg.y);
    ctx.moveTo(sx + r, sy); ctx.arc(sx, sy, r, 0, TAU);
  }
  ctx.fill();
  for (const [k, color] of [[h, R.pegHover], [sel, R.pegSelected]]) {
    if (!k) continue;
    const p = centerOf(k.col, k.row), [sx, sy] = worldToScreen(p.x, p.y);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(sx, sy, r * 1.4, 0, TAU); ctx.fill();
  }
  if (sel) {
    const p = centerOf(sel.col, sel.row), [sx, sy] = worldToScreen(p.x, p.y);
    ctx.strokeStyle = R.selected; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.arc(sx, sy, (PITCH / 2 - 0.05) * s, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  }
}

// fields (drawUnder) go beneath the pegs so a cone never covers them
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
    // tier pips under the piece: one dot per upgrade bought
    if ((c.inst.tier ?? 0) > 0) {
      const [sx, sy] = worldToScreen(c.inst.x, c.inst.y);
      ctx.fillStyle = c.def.fill;
      for (let i = 0; i < c.inst.tier; i++) {
        ctx.beginPath(); ctx.arc(sx + (i - (c.inst.tier - 1) / 2) * 0.13 * s, sy + 0.42 * s, Math.max(1.2, 0.045 * s), 0, TAU); ctx.fill();
      }
    }
  }
}

// Exported so the palette and inspector draw icons with the same code.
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
      if (shape.spinMark) {
        shape.spinMark(ctx, o.type.geom, s);
        ctx.fillStyle = o.type.mark ?? shade(o.type.fill, 0.55); ctx.fill();
      }
    });
    // a hurt or tough enemy shows its health as an arc round the rim
    if (o.type.hostile && (o.maxHp > 1 || o.hp < o.maxHp)) {
      const [sx, sy] = worldToScreen(t.x, t.y), r = (o.type.geom.radius + 0.07) * s;
      ctx.strokeStyle = R.vaultHit; ctx.lineWidth = Math.max(1.5, 0.05 * s);
      ctx.beginPath(); ctx.arc(sx, sy, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0, o.hp / o.maxHp)); ctx.stroke();
    }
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

function drawFloats() {
  const life = CONFIG.effects.coinLife, s = S();
  ctx.font = `600 ${Math.max(10, Math.min(16, 0.3 * s))}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of G.floats) {
    const [sx, sy] = worldToScreen(f.x, f.y);
    ctx.globalAlpha = Math.min(1, (life - f.age) / (life * 0.4));
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, sx, sy);
  }
  ctx.globalAlpha = 1;
}

function ringAround(comp, pad) {
  if (comp.removed) return;
  const s = S(), [sx, sy] = worldToScreen(comp.inst.x, comp.inst.y);
  ctx.beginPath(); ctx.arc(sx, sy, (PITCH / 2 + pad - 0.05) * s, 0, TAU); ctx.stroke();
}

export function handleRadiusPx() {
  return Math.max(CONFIG.input.handleMinPixels, CONFIG.input.handleRadius * S());
}

function drawHandles(comp) {
  if (!comp.def.handles) return;
  const r = handleRadiusPx() * 0.6;
  const h = G.pointer.drag ?? G.pointer.hover;
  comp.def.handles.forEach((hd, i) => {
    const p = hd.get(comp.inst);
    const [sx, sy] = worldToScreen(p.x, p.y);
    const hot = h?.kind === 'handle' && h.ref === comp && h.handle === i;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU);
    if (hot) { ctx.fillStyle = R.handle; ctx.fill(); }
    ctx.strokeStyle = R.handle; ctx.stroke();
  });
}

function drawBlockedCell() {
  const d = G.pointer.drag;
  if (d?.kind !== 'component' || !d.blocked) return;
  const s = S(), p = centerOf(d.blocked.col, d.blocked.row), [sx, sy] = worldToScreen(p.x, p.y);
  ctx.fillStyle = R.cellBlocked;
  ctx.beginPath(); ctx.arc(sx, sy, (PITCH / 2 - 0.08) * s, 0, TAU); ctx.fill();
}

function drawHover() {
  drawBlockedCell();
  ctx.lineWidth = 1.5; ctx.setLineDash([]);
  if (G.selected) { ctx.strokeStyle = R.selected; ringAround(G.selected, 0.05); drawHandles(G.selected); }
  const h = G.pointer.drag ?? G.pointer.hover;
  if (h?.kind === 'component' && h.ref !== G.selected) { ctx.strokeStyle = R.hover; ringAround(h.ref, 0); }
}

export function render() {
  ctx.fillStyle = R.background;
  ctx.fillRect(0, 0, W, H);
  drawStars();
  drawBoard();
  drawFields();
  drawPegs();
  drawComponents();
  drawObjects();
  drawParticles();
  drawFloats();
  drawHover();
}

