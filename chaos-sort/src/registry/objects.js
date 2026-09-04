// Sortable object registry. An object type is a plain record:
//
//   {
//     id,                // unique key
//     shape, geom,       // see registry/shapes.js
//     density, friction, restitution, linearDamping,
//     fill, stroke,      // appearance (flat fill; render/draw.js does the rest)
//     mark?,             // colour of the spin mark; default = darker fill
//     sortKey,           // which bin accepts it (matches bin.sortKey)
//     tags: [],          // free-form, for future rules (e.g. 'heavy', 'fragile')
//     spawnWeight,       // relative odds in the random spawner (0 = never spawns)
//     draw?(ctx, type, S) // optional custom renderer in local frame
//   }
//
// The two v0 circle types are GENERATED from CONFIG.colors so adding a
// colour is a one-line config change. Anything else — a heavy green square,
// a bouncy triangle — is registerObjectType({...}) with no other edits:
// spawn, physics, bins and rendering all read the record.

import { CONFIG } from '../gameConfig.js';

export const OBJECT_TYPES = {};

export function registerObjectType(def) {
  if (!def.id) throw new Error('object type needs an id');
  const full = {
    tags: [],
    spawnWeight: 1,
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

export function spawnableTypes() {
  return listObjectTypes().filter((t) => t.spawnWeight > 0);
}

let roundRobinIdx = 0;

export function pickSpawnType(mode = CONFIG.spawn.pick) {
  const types = spawnableTypes();
  if (types.length === 0) throw new Error('no spawnable object types');
  if (mode === 'roundRobin') return types[roundRobinIdx++ % types.length];
  const total = types.reduce((s, t) => s + t.spawnWeight, 0);
  let r = Math.random() * total;
  for (const t of types) { r -= t.spawnWeight; if (r <= 0) return t; }
  return types[types.length - 1];
}
