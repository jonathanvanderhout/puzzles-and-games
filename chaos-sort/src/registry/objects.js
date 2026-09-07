// Sortable object registry. An object type is a plain record:
//
//   {
//     id,                // unique key
//     shape, geom,       // see registry/shapes.js
//     density, friction, restitution, linearDamping,
//     fill, stroke,      // appearance (flat fill; render/draw.js does the rest)
//     mark?,             // colour of the spin mark; default = darker fill
//     sortKey,           // which bin accepts it (matches bin.sortKey); null = no bin wants it
//     hostile?,          // true: an enemy rock. Explodes on its first contact with the
//                        //   building (floor, walls or bins) and deals `damage` to it; a
//                        //   component it hits takes `damage` too, but it bounces on;
//                        //   `hp` is how many turret hits break it (sim/bullets.js)
//     tags: [],          // free-form, for future rules (e.g. 'heavy', 'fragile')
//     spawnWeight,       // relative odds when a ring with yields: null makes an asteroid (0 = never)
//     draw?(ctx, type, S) // optional custom renderer in local frame
//   }
//
// The two v0 circle types are GENERATED from CONFIG.colors so adding a
// colour is a one-line config change. Anything else — a heavy green square,
// a bouncy triangle — is registerObjectType({...}) with no other edits:
// rings, physics, bins and rendering all read the record.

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

// The enemy's rock. Never harvested by the player's ships (spawnWeight 0);
// raiders carry it in from the belts and let it go over the grid.
const RK = CONFIG.defense.rock;
registerObjectType({
  id: 'rock',
  label: 'Rock',
  geom: { radius: RK.radius },
  density: RK.density,
  fill: RK.fill,
  mark: RK.mark,
  sortKey: null,
  hostile: true,
  hp: RK.hp,
  damage: RK.damage,
  spawnWeight: 0,
  tags: ['rock', 'hostile'],
});

export function listObjectTypes() {
  return Object.values(OBJECT_TYPES);
}

export function spawnableTypes() {
  return listObjectTypes().filter((t) => t.spawnWeight > 0);
}
