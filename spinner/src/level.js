// The level format: one place that knows what a level is.
//
// A level is plain, named-field JSON, so the files in levels/ read and diff
// cleanly. Every reader goes through normalize(), which fills defaults, rounds
// numbers and migrates the oldest format, so nothing else in the app has to
// cope with missing or legacy fields.
//
//   {
//     name,
//     size: {w, h},     // the boundary; left out of files for 900 × 460
//     scene: {preset, seed, time?},   // the landscape behind it (scenery.js); optional
//     ball: {x, y},
//     goal: {x, y, path?, start?, loop?, speed?},   // a path makes it travel like a block
//     spinners: [...], flippers: [...], blocks: [...], ...   // one list per kind, see pieces/
//   }
//
// Positions are design pixels from the boundary's top-left; angles are radians,
// clockwise (canvas y points down). Lists that are empty are left out of the
// files but always present after normalize().
import { BOARD, NEW_SIZE, SIZE_MIN, SIZE_MAX, BALL_R, GOAL_R, SPEEDS, clamp } from './core.js';
import { KINDS, KIND_ORDER } from './pieces/index.js';
import { pt, num, normRoute, hasRoute, routeStart, routePoints, offBoard, segDist } from './pieces/common.js';
import { PRESETS, TIMES, OLD_PLACES, presetFromSeed, randomScene } from './scenery.js';

export { KINDS, KIND_ORDER };

// a new level starts big, with a ball, a spinner and a goal near its middle
export function blankLevel(name = '') {
  const cx = NEW_SIZE.w / 2, cy = NEW_SIZE.h / 2;
  return normalize({
    name, size: NEW_SIZE, scene: randomScene(), ball: { x: cx - 330, y: cy - 160 }, goal: { x: cx + 330, y: cy + 180 },
    spinners: [{ x: cx - 250, y: cy - 60, len: 220, angle: 0, speed: 'normal' }],
  });
}

const snapSize = (v, d, lo, hi) => Math.round(clamp(num(v, d), lo, hi) / 10) * 10;
export const normSize = (s) => ({ w: snapSize(s?.w, BOARD.w, SIZE_MIN.w, SIZE_MAX.w), h: snapSize(s?.h, BOARD.h, SIZE_MIN.h, SIZE_MAX.h) });
const isDefaultSize = (s) => s.w === BOARD.w && s.h === BOARD.h;

// Move everything by (dx, dy): the editor uses this when the boundary's left
// or top edge is dragged, so the origin stays at the top-left corner. Routes
// and arms are relative to their piece, so only anchors move.
export function shiftLevel(lvl, dx, dy) {
  const mv = (o) => { o.x = Math.round((o.x + dx) * 10) / 10; o.y = Math.round((o.y + dy) * 10) / 10; };
  mv(lvl.ball);
  mv(lvl.goal);
  for (const k of KIND_ORDER) lvl[k.list].forEach(mv);
}

export function normGoal(raw) {
  const g = pt(raw, { x: 780, y: 400 });
  if (raw?.path?.length) {
    normRoute(g, raw);
    if (!hasRoute(g)) return { x: g.x, y: g.y };
  }
  return g;
}

export function normalize(raw) {
  if (!raw || typeof raw !== 'object') raw = {};
  if (Array.isArray(raw.ball)) raw = fromV1(raw);
  const lvl = {
    name: String(raw.name ?? '').slice(0, 45),
    size: normSize(raw.size),
    ball: pt(raw.ball, { x: 120, y: 60 }),
    goal: normGoal(raw.goal),
  };
  const sc = normScene(raw.scene);
  if (sc) lvl.scene = sc;
  for (const k of KIND_ORDER) lvl[k.list] = (Array.isArray(raw[k.list]) ? raw[k.list] : []).slice(0, 60).map((o) => k.norm(o ?? {}));
  return lvl;
}

// The scenery: a named preset and a seed. Without one a level's landscape
// comes from its name, so naming a scene keeps it put through renames.
export function normScene(s) {
  if (!s || typeof s !== 'object') return null;
  const seed = Math.floor(Math.abs(num(s.seed, 0))) % 2 ** 31;
  const old = OLD_PLACES[s.preset];
  const preset = old ? old.preset ?? presetFromSeed(seed) : PRESETS.some((p) => p.key === s.preset) ? s.preset : null;
  if (!preset) return null;
  const time = TIMES.some((t) => t.key === s.time) ? s.time : old?.time;
  return time && time !== 'afternoon' ? { preset, seed, time } : { preset, seed };
}

// where the goal is at the start (it may sit partway along a route)
export const goalStart = (lvl) => (lvl.goal.path ? routeStart(lvl.goal) : lvl.goal);

// The first version stored pieces as positional arrays and allowed negative
// speeds (reverse spinners). Reverse is gone, so signs are dropped here.
function grade(speed) {
  const s = Math.abs(num(speed, 1));
  return s < 0.7 ? 'slow' : s < 1.2 ? 'normal' : 'fast';
}
export function fromV1(v) {
  const bars = (list = []) => list.map(([x, y, len, angle]) => ({ x, y, len, angle }));
  return {
    name: String(v.name ?? '').replace(/^\d+\s*·\s*/, ''),
    ball: { x: v.ball[0], y: v.ball[1] },
    goal: { x: v.goal[0], y: v.goal[1] },
    spinners: (v.beams ?? []).map(([x, y, len, angle, speed]) => ({ x, y, len, angle, speed: grade(speed) })),
    ramps: bars(v.rails),
    springs: bars(v.springs),
    blocks: (v.blocks ?? []).map(([x, y, w, angle, speed, h, path]) => ({
      x, y, w, h, angle, speed: grade(speed), path: (path ?? []).map(([px, py]) => ({ x: px, y: py })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Checks: things a designer probably didn't mean. Severity: 'error' (the level
// can't work), 'warn' (almost certainly a mistake), 'note' (worth a look, e.g.
// a spinner that clips a ramp if turned all the way round, which is fine when
// the level never needs that much turning). An issue can point at a piece
// ({kind, i}) so the editor selects it when the issue is clicked.

export const pieceName = (kind, i) => `${KINDS[kind].label} ${i + 1}`;

export function lint(lvl) {
  const out = [];
  const add = (sev, msg, ref) => out.push({ sev, msg, ref });
  const g = goalStart(lvl);
  const off = (p, pad = 0) => offBoard(p, pad, lvl.size);
  if (off(lvl.ball)) add('error', 'The ball starts outside the level boundary.', { kind: 'ball' });
  if (off(g)) add('error', 'The goal is outside the level boundary.', { kind: 'goal' });
  if (Math.hypot(lvl.ball.x - g.x, lvl.ball.y - g.y) < GOAL_R + BALL_R) add('error', 'The ball starts inside the goal.', { kind: 'ball' });
  if (lvl.goal.path && routePoints(lvl.goal).some((p) => off(p, 10))) add('warn', "The goal's route leaves the boundary.", { kind: 'goal' });
  if (!KIND_ORDER.some((k) => k.controlled && lvl[k.list].length) && !lvl.goal.path)
    add('warn', 'Nothing moves on A or D: add a spinner, flipper, block or conveyor.');

  for (const k of KIND_ORDER)
    lvl[k.list].forEach((o, i) => {
      const ref = { kind: k.key, i };
      if (off(o, 30)) add('warn', `${pieceName(k.key, i)} is outside the boundary.`, ref);
      if (k.contains(o, lvl.ball, BALL_R)) add('warn', `The ball starts inside ${pieceName(k.key, i)}.`, ref);
      if (k.route && routePoints(o).some((p) => off(p, 20))) add('warn', `${pieceName(k.key, i)}'s route leaves the boundary.`, ref);
      if (k.contains(o, g, 6) && k.key !== 'wind') add('warn', `${pieceName(k.key, i)} covers the goal.`, ref);
    });

  // Moving pieces pass through fixed ones (kinematic bodies don't collide with
  // fixed geometry), which looks broken in play. Flag any sweep that overlaps.
  for (const k of KIND_ORDER.filter((k) => k.reach && k.controlled))
    lvl[k.list].forEach((s, i) => {
      const reach = k.reach(s);
      for (const f of ['ramp', 'spring', 'conveyor'])
        lvl[KINDS[f].list].forEach((b, j) => {
          if (KINDS[f].segments(b).some(([a, c]) => segDist(s, a, c) < reach + 4))
            add('note', `${pieceName(k.key, i)} sweeps through ${pieceName(f, j)} as it turns.`, { kind: k.key, i });
        });
    });
  return out;
}

// ---------------------------------------------------------------------------
// Sharing: a level travels inside a link (#play=…).

export function encodeLevel(lvl) {
  const bytes = new TextEncoder().encode(JSON.stringify(compact(normalize(lvl))));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeLevel(str) {
  try {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return normalize(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

// drop empty lists (files and links stay short; normalize() puts them back)
export function compact(l) {
  const out = { name: l.name };
  if (l.size && !isDefaultSize(l.size)) out.size = l.size;
  if (l.scene) out.scene = l.scene;
  Object.assign(out, { ball: l.ball, goal: l.goal });
  for (const k of KIND_ORDER) if (l[k.list]?.length) out[k.list] = l[k.list];
  return out;
}

export const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'level';

// Pretty JSON for level files: one line per piece, so a moved spinner is a
// one-line diff.
export function formatLevel(lvl) {
  const l = compact(normalize(lvl));
  const line = (o) => JSON.stringify(o);
  const out = ['{', `  "name": ${line(l.name)},`];
  if (l.size) out.push(`  "size": ${line(l.size)},`);
  if (l.scene) out.push(`  "scene": ${line(l.scene)},`);
  out.push(`  "ball": ${line(l.ball)},`);
  const lists = KIND_ORDER.filter((k) => l[k.list]).map((k) => k.list);
  out.push(`  "goal": ${line(l.goal)}${lists.length ? ',' : ''}`);
  lists.forEach((k, i) => {
    out.push(`  "${k}": [`, l[k].map((o) => '    ' + line(o)).join(',\n'), `  ]${i < lists.length - 1 ? ',' : ''}`);
  });
  out.push('}');
  return out.join('\n') + '\n';
}

export { SPEEDS, BOARD };
