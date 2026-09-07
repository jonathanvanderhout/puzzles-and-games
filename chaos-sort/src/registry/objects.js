// Dropped-shape registry ("objects"). An object type is a plain record:
//
//   {
//     id,                // unique key
//     shape, geom,       // see registry/shapes.js
//     density, friction, restitution, linearDamping,
//     fill, stroke,      // appearance (flat fill; render/draw.js does the rest)
//     mark?,             // colour of the spin mark; default = darker fill
//     sortKey,           // its colour key; level pieces with a colour filter match on it
//     tags: [],          // free-form, for future rules (e.g. 'heavy', 'fragile')
//     draw?(ctx, type, S) // optional custom renderer in local frame
//   }
//
// The circle types are GENERATED from CONFIG.colors so adding a colour is a
// one-line config change. Anything else — a heavy green square, a bouncy
// triangle — is registerObjectType({...}) with no other edits: the Dropper
// tile, physics and rendering all read the record.

import { CONFIG } from '../gameConfig.js';

export const OBJECT_TYPES = {};

export function registerObjectType(def) {
  if (!def.id) throw new Error('object type needs an id');
  const full = {
    tags: [],
    stroke: null,
    ...CONFIG.objectDefaults,
    ...def,
    geom: { ...CONFIG.objectDefaults.geom, ...(def.geom || {}) },
  };
  OBJECT_TYPES[full.id] = full;
  return full;
}

// One circle per colour, physically identical, differing only in colour.
for (const c of CONFIG.colors) {
  registerObjectType({
    id: `${c.key}Circle`,
    label: `${c.label} circle`,
    fill: c.hex,
    sortKey: c.key,
    tags: ['circle', c.key],
  });
}

export function listObjectTypes() {
  return Object.values(OBJECT_TYPES);
}
