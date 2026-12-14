// One renderer for everything: play, replays, thumbnails and the editor all
// draw the board through drawWorld(), so what a designer sees while building
// is exactly what a player sees. Each piece kind draws itself (pieces/*.js);
// this file owns the background, the goal, the ball, effects and the camera.
//
// Art direction: the Niagara Escarpment in October. The board is the level's
// own scene (scenery.js: sky, valley, limestone, a place along the brow),
// shared with its thumbnail. Pieces are lit from the upper left like the land,
// with a thin ivory edge so they read against the brightest foliage. No glows,
// nothing flashes; motion belongs to the world (the ball rolls, leaves and
// stars fly when it comes home).
import { BOARD, VIEW, BALL_R, GOAL_R, TAU, clamp } from './core.js';
import { DRAW_ORDER, KINDS } from './pieces/index.js';
import { COL, dot, ring, leaf, drawRoute, routeStart } from './pieces/common.js';
import { goalStart } from './level.js';
import { drawMarble } from './marbles.js';
import { planFor, drawSkyFast, drawLand, drawBranch, cliffBox, branchBox, mapleLeaf } from './scenery.js';

export { COL };

// ---------------------------------------------------------------------------
// Views. A view maps design px to device px: {scale, left, top, spanX, spanY}.
// `size` is the level's boundary ({w, h}).

const sizeOf = (lvl) => lvl?.size ?? BOARD;

// the whole level, centred (thumbnails)
export function fitView(cw, ch, size = BOARD, pad = 0) {
  const s = Math.min(cw / (size.w + pad * 2), ch / (size.h + pad * 2));
  return viewAt(cw, ch, size.w / 2, size.h / 2, s);
}
// a view centred on (cx, cy) at `scale` device px per design px (the editor)
export function viewAt(cw, ch, cx, cy, scale) {
  const spanX = cw / scale, spanY = ch / scale;
  return { scale, left: cx - spanX / 2, top: cy - spanY / 2, spanX, spanY, cropped: false };
}

// The play camera, after Slang's: a fixed zoom (so a phone shows pieces at a
// readable size instead of shrinking the board to a sliver, and a big level
// shows a window of it rather than a postage stamp), following the ball with a
// gentle lerp, clamped so it never shows past the boundary. When the screen is
// bigger than the level in an axis, that axis is simply centred.
export const CAM = {
  minSpan: 430, // design px across the short side, at least, on small screens
  maxZoom: 0.9, // CSS px per design px when zoomed in for a small screen
  lerp: 0.08, // per frame, like Slang
};
// scale in device px per design px; r = devicePixelRatio
export function camScale(cw, ch, r = 1, size = BOARD) {
  const fit = Math.min(cw / Math.min(size.w, VIEW.w), ch / Math.min(size.h, VIEW.h)) / r; // CSS px per design px
  const small = Math.min(CAM.maxZoom, Math.min(cw, ch) / r / CAM.minSpan);
  return Math.max(fit, small) * r;
}
export function camClamp(v, span, size) {
  const over = size - span;
  return over >= 0 ? clamp(v, 0, over) : over / 2;
}
// The play camera's zoom steps. Close is the follow camera above; Whole
// fits the entire level on screen, with a little margin; Wide sits halfway
// between (geometrically).
//
// A step that would show nearly all of the level shows all of it instead: a
// camera that slices a thin strip off the top or the sides (a 900 × 460
// level on a sideways phone, say) hides pieces for no gain, which feels
// worse than either following the ball properly or showing everything.
export const ZOOMS = [
  { key: 'close', label: 'Close' },
  { key: 'wide', label: 'Wide' },
  { key: 'whole', label: 'Whole level' },
];
const SNAP = 0.8; // show the whole level if that means zooming out by no more than this
const WHOLE_MARGIN = 0.96; // Whole level leaves a thin border round the level
export function zoomScale(key, cw, ch, r = 1, size = BOARD) {
  const close = camScale(cw, ch, r, size);
  const fit = Math.min(cw / size.w, ch / size.h);
  if (fit >= close) return close; // the whole level is already on screen
  const whole = fit * WHOLE_MARGIN;
  const s = key === 'whole' ? whole : key === 'wide' ? Math.sqrt(close * whole) : close;
  return whole >= s * SNAP ? whole : s;
}
// cam = {x, y}: the design point the camera centres on (before clamping);
// scale: device px per design px (default: the Close step)
export function camView(cw, ch, cam, r = 1, size = BOARD, scale = 0) {
  const s = scale || zoomScale('close', cw, ch, r, size);
  const spanX = cw / s, spanY = ch / s;
  const left = camClamp(cam.x - spanX / 2, spanX, size.w);
  const top = camClamp(cam.y - spanY / 2, spanY, size.h);
  return { scale: s, left, top, spanX, spanY, cropped: spanX < size.w - 1 || spanY < size.h - 1 };
}

// screen (device px) → design px
export const toDesign = (view, sx, sy) => ({ x: sx / view.scale + view.left, y: sy / view.scale + view.top });

// Background. The level's scenery (sky, land, dots) never moves, so in play
// it is cut into 512 px tiles at the play zoom, each rendered once and then
// copied 1:1 every frame (a handful of plain image copies, cheap with or
// without a GPU). The editor and thumbnails, whose zoom changes or which draw
// once, paint it directly. The lethal edge is a stroke on top either way.
const TILE = 512;
const tiles = new Map(); // key → canvas, most recently used last
let tilePixels = 0;
const stamps = new WeakMap(); // editor canvas → {key, canvas}
const planMemo = new WeakMap(); // level → plan, for levels that don't change (play, thumbnails)
function planOf(lvl, size, editor) {
  let plan = editor ? null : planMemo.get(lvl);
  if (!plan || plan.size !== size) {
    plan = planFor(lvl, size, clearOf(lvl, size));
    if (!editor) planMemo.set(lvl, plan);
  }
  return plan;
}
// the static scenery for the board rect (x0..x1, y0..y1), at `scale`
function paintScenery(g, plan, scale, x0, y0, x1, y1, snapGrid) {
  const size = plan.size;
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(size.w, x1); y1 = Math.min(size.h, y1);
  if (x1 <= x0 || y1 <= y0) return;
  drawSkyFast(g, plan, scale, x0, y0, x1, y1);
  drawLand(g, plan, scale, x0, y0, x1, y1);
  if (plan.branch && y0 < size.h * 0.4) drawBranch(g, plan, scale);
  if (snapGrid && snapGrid * scale > 9) dots(g, snapGrid, 0, Math.max(0.6, 0.9 / scale), COL.snapDot, x0, y0, x1, y1);
  dots(g, 40, 20, Math.max(1.2, 0.8 / scale), COL.dot, x0, y0, x1, y1);
}
// one path, one fill
function dots(g, gap, off, r, color, x0, y0, x1, y1) {
  g.fillStyle = color;
  g.beginPath();
  for (let x = Math.ceil((x0 - off) / gap) * gap + off; x <= x1; x += gap)
    for (let y = Math.ceil((y0 - off) / gap) * gap + off; y <= y1; y += gap) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
  g.fill();
}
function tileOf(plan, s, i, j) {
  const key = `${plan.key}|${s.toFixed(5)}|${i}|${j}`;
  let c = tiles.get(key);
  if (c) { tiles.delete(key); tiles.set(key, c); return c; }
  c = document.createElement('canvas');
  c.width = c.height = TILE;
  const g = c.getContext('2d');
  g.fillStyle = COL.void;
  g.fillRect(0, 0, TILE, TILE);
  g.setTransform(s, 0, 0, s, -i * TILE, -j * TILE);
  const x0 = (i * TILE) / s, y0 = (j * TILE) / s;
  paintScenery(g, plan, s, x0, y0, x0 + TILE / s, y0 + TILE / s, 0);
  tiles.set(key, c);
  tilePixels += TILE * TILE;
  return c;
}
function background(ctx, view, lvl, snapGrid, mode) {
  const size = sizeOf(lvl);
  const plan = planOf(lvl, size, mode === 'editor');
  const w = ctx.canvas.width, h = ctx.canvas.height, s = view.scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (mode === 'play' && view.tileScale && Math.abs(view.tileScale / s - 1) > 1e-4) {
    // mid-zoom: copy the tiles of one of the two settled zooms, stretched,
    // rather than making a new set of tiles every frame of the zoom
    const ts = view.tileScale, k = s / ts;
    const ox = view.left * ts, oy = view.top * ts;
    for (let i = Math.floor(ox / TILE); i * TILE < ox + w / k; i++)
      for (let j = Math.floor(oy / TILE); j * TILE < oy + h / k; j++)
        ctx.drawImage(tileOf(plan, ts, i, j), (i * TILE - ox) * k, (j * TILE - oy) * k, TILE * k + 1, TILE * k + 1);
  } else if (mode === 'play') {
    // whole device pixels, so every copy is 1:1
    const ox = Math.round(view.left * s), oy = Math.round(view.top * s);
    for (let i = Math.floor(ox / TILE); i * TILE < ox + w; i++)
      for (let j = Math.floor(oy / TILE); j * TILE < oy + h; j++) ctx.drawImage(tileOf(plan, s, i, j), i * TILE - ox, j * TILE - oy);
    // and get one or two of the tiles just outside the view ready, so a moving
    // camera finds them made instead of making a column at once
    const ia = Math.floor(ox / TILE) - 1, ib = Math.floor((ox + w) / TILE) + 1, ja = Math.floor(oy / TILE) - 1, jb = Math.floor((oy + h) / TILE) + 1;
    const nx = Math.ceil(size.w * s / TILE), ny = Math.ceil(size.h * s / TILE);
    let made = 0;
    for (let i = ia; i <= ib && made < 2; i++)
      for (let j = ja; j <= jb && made < 2; j++) {
        if (i > ia && i < ib && j > ja && j < jb) continue; // the ring only
        if (i < -1 || j < -1 || i > nx || j > ny) continue;
        if (!tiles.has(`${plan.key}|${s.toFixed(5)}|${i}|${j}`)) { tileOf(plan, s, i, j); made++; }
      }
    const keep = Math.max(4e6, 3.5 * w * h); // room for a second zoom's tiles
    for (const [k, c] of tiles) {
      if (tilePixels <= keep) break;
      tiles.delete(k);
      tilePixels -= c.width * c.height;
    }
  } else if (mode === 'editor') {
    // the editor redraws every frame but its view mostly sits still: keep a
    // stamp of the scenery for the current view and copy it while it holds
    const key = [w, h, s.toFixed(5), view.left.toFixed(2), view.top.toFixed(2), plan.key, snapGrid].join();
    let st = stamps.get(ctx.canvas);
    if (!st || st.key !== key) {
      const c = st?.canvas ?? document.createElement('canvas');
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = COL.void;
      g.fillRect(0, 0, w, h);
      g.setTransform(s, 0, 0, s, -view.left * s, -view.top * s);
      paintScenery(g, plan, s, view.left, view.top, view.left + view.spanX, view.top + view.spanY, snapGrid);
      stamps.set(ctx.canvas, (st = { key, canvas: c }));
    }
    ctx.drawImage(st.canvas, 0, 0);
  } else {
    ctx.fillStyle = COL.void;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.setTransform(s, 0, 0, s, -view.left * s, -view.top * s);
  if (mode === 'still') paintScenery(ctx, plan, s, view.left, view.top, view.left + view.spanX, view.top + view.spanY, snapGrid);
  // the lethal edges (sides and floor): a quiet line; past it the ball is lost
  ctx.strokeStyle = COL.edge;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = 2 / Math.max(s, 0.35);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(0, size.h); ctx.lineTo(size.w, size.h); ctx.lineTo(size.w, 0);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// Where the pieces are, so the scenery keeps ledges and the branch out of
// their way (see scenery.js). Coarse: each piece's anchor and its handles.
function clearOf(lvl, size) {
  const pts = [lvl.ball, goalStart(lvl)];
  for (const k of DRAW_ORDER) for (const o of lvl[k.list]) { pts.push(o); for (const h of k.handles(o)) pts.push(h); }
  const cb = cliffBox(size), bb = branchBox(size), pad = 36;
  const none = (f) => !pts.some((q) => q && f(q));
  return {
    left: none((q) => q.x < cb.w + pad && q.y > cb.top - pad),
    right: none((q) => q.x > size.w - cb.w - pad && q.y > cb.top - pad),
    branchL: none((q) => q.x < bb.w + pad && q.y < bb.h + pad),
    branchR: none((q) => q.x > size.w - bb.w - pad && q.y < bb.h + pad),
  };
}
// The goal: a still pool of lake blue with one ring breathing slowly outward.
function drawGoal(ctx, gp, t, win = 0) {
  const f = (t * 0.35) % 1;
  ctx.save();
  ctx.strokeStyle = COL.goal;
  ctx.globalAlpha = (1 - f) * 0.35;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(gp.x, gp.y, GOAL_R + 2 + f * 16, 0, TAU);
  ctx.stroke();
  ctx.restore();
  dot(ctx, gp.x, gp.y, GOAL_R + 2.5, COL.goalEdge);
  dot(ctx, gp.x, gp.y, GOAL_R, COL.goal);
  dot(ctx, gp.x, gp.y, GOAL_R - 5, COL.goalInner);
  ctx.save();
  ctx.strokeStyle = COL.goalHi;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(gp.x, gp.y, GOAL_R - 8, Math.PI * 1.05, Math.PI * 1.45);
  ctx.stroke();
  ctx.restore();
  dot(ctx, gp.x, gp.y, GOAL_R - 11, COL.goal);
  if (win > 0) {
    ctx.save();
    ctx.globalAlpha = win * 0.5;
    dot(ctx, gp.x, gp.y, GOAL_R - 5, COL.goal);
    ctx.restore();
  }
}

// Effects owned by play (game.js), drawn matte in normal blending:
//   parts: leaves and specks {x, y, vx, vy, life, max, color, r, leaf?, a, spin}
//   rings: soft ripples {x, y, r0, r1, life, max, color}
function drawFx(ctx, fx) {
  ctx.save();
  for (const r of fx.rings ?? []) {
    const f = 1 - r.life / r.max;
    ctx.globalAlpha = (1 - f) * 0.45;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - f, 2)), 0, TAU);
    ctx.stroke();
  }
  for (const p of fx.parts ?? []) {
    ctx.globalAlpha = Math.min(1, (p.life / p.max) * 2);
    if (p.leaf) mapleLeaf(ctx, p.x, p.y, p.r, p.a, p.color);
    else if (p.star) star(ctx, p.x, p.y, p.r, p.a);
    else dot(ctx, p.x, p.y, p.r * (0.5 + 0.5 * (p.life / p.max)), p.color);
  }
  ctx.restore();
}

// a little gold star (the win burst on a starred result)
function star(ctx, x, y, r, a) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const rr = k % 2 ? r * 0.45 : r, an = (k * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(Math.cos(an) * rr, Math.sin(an) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = '#f5c755';
  ctx.fill();
  ctx.strokeStyle = '#9a6414';
  ctx.lineWidth = Math.max(0.6, r * 0.14);
  ctx.stroke();
  ctx.restore();
}

// poses: {ball, goal, pieces: {list: [pose]}} from the sim, or restPoses(level).
// o: {editor, sel: {kind, i}, group: [{kind, i}] (several selected), unit (design px per device px), snapGrid, t (seconds, for ambient motion), fx, marble,
//     still (drawn once, e.g. a thumbnail: no background tiles)}
export function drawWorld(ctx, lvl, poses, view, o = {}) {
  const u = o.unit ?? 1, t = o.t ?? 0;
  background(ctx, view, lvl, o.editor ? o.snapGrid : 0, o.editor ? 'editor' : o.still ? 'still' : 'play');
  ctx.setTransform(view.scale, 0, 0, view.scale, -view.left * view.scale, -view.top * view.scale);
  const isSel = (kind, i) => (!!o.sel && o.sel.kind === kind && o.sel.i === i) || !!o.group?.some((r) => r.kind === kind && r.i === i);
  const D = (kind, i) => ({ sel: isSel(kind, i), editor: !!o.editor, u, t });

  // under-layers: sweeps, routes, ranges
  for (const k of DRAW_ORDER) if (k.under) lvl[k.list].forEach((p, i) => k.under(ctx, p, D(k.key, i)));
  if (lvl.goal.path) drawRoute(ctx, lvl.goal, isSel('goal'), COL.goal);

  // the goal sits under the pieces that might cross it
  const gp = poses.goal ?? goalStart(lvl);
  drawGoal(ctx, gp, t, o.fx?.win ?? 0);
  if (isSel('goal')) ring(ctx, gp.x, gp.y, GOAL_R + 10 * u, u);

  for (const k of DRAW_ORDER) {
    const list = lvl[k.list], ps = poses.pieces?.[k.list];
    for (let i = 0; i < list.length; i++) k.draw(ctx, list[i], ps?.[i] ?? k.rest?.(list[i]), D(k.key, i));
  }

  // ball: your marble (o.marble, a marbleDesign; none = the conker). It turns
  // with the physics body, so you can see it roll.
  const p = poses.ball;
  drawMarble(ctx, p.x, p.y, BALL_R, o.marble ?? null, p.a ?? 0);
  if (isSel('ball')) ring(ctx, p.x, p.y, BALL_R + 6 * u, u);
  if (o.fx) drawFx(ctx, o.fx);

  if (o.editor) drawHandles(ctx, handlesOf(lvl, o.sel), u);

  // a cropped play view points at the goal when it's out of sight
  if (!o.editor && view.cropped) goalPointer(ctx, gp, view, u, t);
}

function goalPointer(ctx, gp, view, u, t = 0) {
  const m = 22 * u;
  const lo = { x: view.left + m, y: view.top + m }, hi = { x: view.left + view.spanX - m, y: view.top + view.spanY - m };
  if (gp.x >= lo.x && gp.x <= hi.x && gp.y >= lo.y && gp.y <= hi.y) return;
  const x = clamp(gp.x, lo.x, hi.x), y = clamp(gp.y, lo.y, hi.y);
  const a = Math.atan2(gp.y - y, gp.x - x);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.fillStyle = COL.goal;
  ctx.beginPath();
  const s = 10 * u;
  ctx.moveTo(s, 0);
  ctx.lineTo(-s * 0.7, -s * 0.8);
  ctx.lineTo(-s * 0.3, 0);
  ctx.lineTo(-s * 0.7, s * 0.8);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Editor handles. The editor hit-tests exactly these, so what you can grab is
// always exactly what is drawn.

export function handlesOf(lvl, sel) {
  if (!sel || sel.kind === 'ball') return [];
  if (sel.kind === 'goal') {
    const g = lvl.goal;
    if (!g.path) return [];
    return [...g.path.map((p, k) => ({ type: 'way', k, x: g.x + p.x, y: g.y + p.y })), { type: 'start', ...routeStart(g) }];
  }
  const k = KINDS[sel.kind], o = lvl[k?.list]?.[sel.i];
  return o ? k.handles(o) : [];
}

function drawHandles(ctx, hs, u) {
  for (const h of hs) {
    if (h.type === 'way') { dot(ctx, h.x, h.y, 9 * u, COL.block); dot(ctx, h.x, h.y, 4 * u, COL.field); }
    else if (h.type === 'start') {
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = COL.field;
      ctx.fillRect(-7 * u, -7 * u, 14 * u, 14 * u);
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2 * u;
      ctx.strokeRect(-6 * u, -6 * u, 12 * u, 12 * u);
      ctx.restore();
    } else if (h.type === 'size' || h.type === 'radius') {
      ctx.fillStyle = COL.hub;
      ctx.fillRect(h.x - 6 * u, h.y - 6 * u, 12 * u, 12 * u);
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2 * u;
      ctx.strokeRect(h.x - 6 * u, h.y - 6 * u, 12 * u, 12 * u);
    } else if (h.type === 'swing') {
      dot(ctx, h.x, h.y, 8 * u, COL.field);
      ring(ctx, h.x, h.y, 7 * u, u, COL.spinner);
    } else { dot(ctx, h.x, h.y, 9 * u, COL.sel); dot(ctx, h.x, h.y, 4 * u, COL.field); }
  }
}

// Poses for a level at rest (editor, thumbnails): everything where it starts.
export function restPoses(lvl) {
  const pieces = {};
  for (const k of DRAW_ORDER) pieces[k.list] = lvl[k.list].map((o) => k.rest?.(o) ?? null);
  return { ball: lvl.ball, goal: goalStart(lvl), pieces };
}

// A static picture of a level (level browser cards).
export function drawThumb(canvas, lvl) {
  const r = Math.min(devicePixelRatio || 1, 2);
  // thumbnails always keep the board's aspect (CSS does too), so derive the
  // height: it can read 0 before layout settles
  const w = Math.round(canvas.clientWidth * r) || 300, h = Math.round((w * BOARD.h) / BOARD.w);
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const view = fitView(w, h, sizeOf(lvl));
  drawWorld(ctx, lvl, restPoses(lvl), view, { unit: 1 / view.scale, t: 0.6, still: true });
}

export const TAU_ = TAU;
