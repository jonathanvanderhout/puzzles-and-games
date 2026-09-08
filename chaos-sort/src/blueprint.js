// A ship on its own, apart from any level: the player's part tiles with
// their settings and keys, in cells counted from the bench's bottom-left
// corner. That frame is what lets a machine built for one job be dropped
// onto the bench of another, or kept in the library and brought back later.
//
// Two stores, both localStorage:
//   shipshop.ship.<levelId>   what was on the bench the last time this job
//                             was open; put back when it is opened again
//   shipshop.blueprints       the library: { name: ship } saved by the player
import { G } from './state.js';
import { placeComponent, removeComponent } from './sim/components.js';
import { COMPONENT_TYPES } from './registry/components.js';
import { isPart } from './sim/ship.js';
import { cellOfComponent, centerOf, isFree } from './grid.js';
import { clearSelection } from './selection.js';

const VERSION = 1;
const LIB = 'shipshop.blueprints';
const perLevel = (id) => `shipshop.ship.${id}`;

// the player's parts, wherever they were built (not where they have driven to)
export function playerParts() {
  return G.components.filter((c) => !c.locked && isPart(c));
}

// The bench's bottom-left cell: the origin ships are measured from. With no
// bench (the workshop) the parts' own bottom-left corner is used instead.
function origin(parts) {
  const z = G.level?.zone;
  if (z) return { col: z.col0, row: z.row1 };
  let col = Infinity, row = -Infinity;
  for (const c of parts) { const k = cellOfComponent(c); col = Math.min(col, k.col); row = Math.max(row, k.row); }
  return { col, row };
}

export function serializeShip() {
  const parts = playerParts();
  const o = origin(parts);
  return {
    version: VERSION,
    tiles: parts.map((c) => {
      const inst = structuredClone(c.inst);
      if (c.inPlay && c.buildPose) Object.assign(inst, c.buildPose);
      const k = c.inPlay && c.buildPose ? cellOfComponent({ inst: c.buildPose }) : cellOfComponent(c);
      delete inst.x; delete inst.y;
      return { kind: c.kind, dc: k.col - o.col, dr: o.row - k.row, inst };
    }),
  };
}

// Put a ship on the bench. Parts the job does not issue, parts over the
// budget, and parts whose cell is taken or off the bench are left out and
// counted, so the caller can say so. Existing player parts stay unless
// `replace` is set.
export function restoreShip(data, { replace = true, canAdd = () => true } = {}) {
  const out = { placed: 0, skipped: 0 };
  if (!data || !Array.isArray(data.tiles)) return out;
  if (replace) for (const c of playerParts()) removeComponent(c);
  clearSelection();
  const o = origin([]);
  for (const t of data.tiles) {
    const def = COMPONENT_TYPES[t.kind];
    if (!def || !def.part) { out.skipped++; continue; }
    const col = (Number.isFinite(o.col) ? o.col : 0) + t.dc, row = (Number.isFinite(o.row) ? o.row : -1) - t.dr;
    if (!isFree(col, row) || !canAdd(t.kind)) { out.skipped++; continue; }
    const p = centerOf(col, row);
    const comp = placeComponent(t.kind, p.x, p.y, t.inst?.angle ?? 0);
    Object.assign(comp.inst, t.inst ?? {}, { x: comp.inst.x, y: comp.inst.y });
    for (const set of def.settings ?? []) {                  // clamp any slider a type has since re-scaled
      if (set.type !== 'number' || typeof comp.inst[set.key] !== 'number') continue;
      comp.inst[set.key] = Math.min(set.max, Math.max(set.min, comp.inst[set.key]));
    }
    out.placed++;
  }
  return out;
}

// ---- per-level bench memory ------------------------------------------------
export function saveLevelShip(levelId) {
  try { localStorage.setItem(perLevel(levelId), JSON.stringify(serializeShip())); } catch { /* full or blocked: the bench is just not remembered */ }
}
export function loadLevelShip(levelId) {
  try { const raw = localStorage.getItem(perLevel(levelId)); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

// ---- the library -----------------------------------------------------------
function readLib() {
  try { return JSON.parse(localStorage.getItem(LIB) || '{}') || {}; } catch { return {}; }
}
function writeLib(lib) {
  try { localStorage.setItem(LIB, JSON.stringify(lib)); return true; } catch { return false; }
}

// [{ name, parts: n, kinds: { body: 2, ... }, savedAt }], newest first
export function listBlueprints() {
  const lib = readLib();
  return Object.entries(lib).map(([name, ship]) => {
    const kinds = {};
    for (const t of ship.tiles ?? []) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
    return { name, parts: ship.tiles?.length ?? 0, kinds, savedAt: ship.savedAt ?? '' };
  }).sort((a, b) => (b.savedAt > a.savedAt ? 1 : -1));
}
export function saveBlueprint(name) {
  const lib = readLib();
  lib[name] = { ...serializeShip(), savedAt: new Date().toISOString() };
  return writeLib(lib);
}
export function getBlueprint(name) { return readLib()[name] ?? null; }
export function deleteBlueprint(name) {
  const lib = readLib();
  delete lib[name];
  return writeLib(lib);
}
