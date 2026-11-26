// Ball registry ("objects"). A ball type is a plain record:
//
//   {
//     id,                // unique key
//     shape, geom,       // see registry/shapes.js
//     density, friction, restitution, linearDamping,
//     fill, mark,        // appearance (flat fill + spin mark; render/draw.js does the rest)
//     sortKey,           // its team key; pieces with a team filter match on it
//     hostile,           // true: an enemy. Takes a toll at the vault, can be hurt.
//     hp,                // (hostile) hits it takes; sim/waves.js scales it per wave
//     tags: [],          // free-form
//     draw?(ctx, type, S) // optional custom renderer in local frame
//   }
//
// The two team types are GENERATED from CONFIG.teams. Anything else is
// registerObjectType({...}) with no other edits.

import { CONFIG } from '../gameConfig.js';

export const OBJECT_TYPES = {};

export function registerObjectType(def) {
  if (!def.id) throw new Error('object type needs an id');
  const full = {
    tags: [],
    stroke: null,
    hostile: false,
    hp: 1,
    ...CONFIG.ball,
    ...def,
    geom: { ...CONFIG.ball.geom, ...(def.geom || {}) },
  };
  OBJECT_TYPES[full.id] = full;
  return full;
}

for (const t of CONFIG.teams) {
  registerObjectType({
    id: t.key,
    label: t.label,
    fill: t.hex,
    mark: t.mark,
    sortKey: t.key,
    hostile: t.key === 'enemy',
    tags: ['ball', t.key],
  });
}

export const teamHex = Object.fromEntries(CONFIG.teams.map((t) => [t.key, t.hex]));

export function listObjectTypes() {
  return Object.values(OBJECT_TYPES);
}
