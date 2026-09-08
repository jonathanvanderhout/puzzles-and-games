// Saving and loading the design: every tile, with its settings and key
// bindings, as plain JSON in localStorage. One slot for now; the shape of
// the data is meant to become a level file later, so it carries a version.
//
// A save taken mid-play records the build layout (buildPose), not where
// the vehicle has driven to. A load stops play first and replaces every
// tile on the grid.
import { G } from './state.js';
import { placeComponent, removeComponent } from './sim/components.js';
import { COMPONENT_TYPES } from './registry/components.js';
import { stopPlay } from './sim/ship.js';
import { clearSelection } from './selection.js';

export const SLOT = 'shipshop.design';
const VERSION = 1;

// Tiles that have been replaced by a better one. A design saved before the
// change still loads; its plank comes back as the slab that took its job.
const RENAMED = { plank: 'slab', wedge: 'ramp' };

export function serializeDesign() {
  return {
    version: VERSION,
    savedAt: new Date().toISOString(),
    tiles: G.components.map((c) => {
      const inst = structuredClone(c.inst);
      if (c.inPlay && c.buildPose) Object.assign(inst, c.buildPose);
      return { kind: c.kind, inst };
    }),
  };
}

// Replace everything on the grid with the design. Unknown kinds (a type
// that has since been removed) are skipped, not fatal.
export function restoreDesign(data) {
  if (!data || !Array.isArray(data.tiles)) return 0;
  stopPlay();
  clearSelection();
  for (const c of [...G.components]) removeComponent(c);
  let n = 0;
  for (const t of data.tiles) {
    const kind = COMPONENT_TYPES[t.kind] ? t.kind : RENAMED[t.kind];
    if (!kind || !COMPONENT_TYPES[kind]) continue;
    const comp = placeComponent(kind, t.inst.x, t.inst.y, t.inst.angle);
    // settings and keys from the file, over fresh defaults (so a new
    // setting added since the save still gets a value)
    // a replacement type keeps only the pose: the old tile's settings meant
    // something else entirely
    if (kind === t.kind) Object.assign(comp.inst, t.inst, { x: comp.inst.x, y: comp.inst.y });
    // a number the type has since re-scaled (a balloon's drag when it went
    // from linear to squared) would come back nonsensical: keep every slider
    // inside the range the type declares today
    for (const set of comp.def.settings ?? []) {
      if (set.type !== 'number' || typeof comp.inst[set.key] !== 'number') continue;
      comp.inst[set.key] = Math.min(set.max, Math.max(set.min, comp.inst[set.key]));
    }
    n++;
  }
  return n;
}

export function newDesign() {
  stopPlay();
  clearSelection();
  for (const c of [...G.components]) removeComponent(c);
}

export function saveDesign() {
  try {
    localStorage.setItem(SLOT, JSON.stringify(serializeDesign()));
    return true;
  } catch { return false; }
}

export function hasSavedDesign() {
  try { return localStorage.getItem(SLOT) !== null; } catch { return false; }
}

export function loadDesign() {
  try {
    const raw = localStorage.getItem(SLOT);
    if (!raw) return 0;
    return restoreDesign(JSON.parse(raw));
  } catch { return 0; }
}
