// Resource ring registry. A ring is an asteroid belt: a stock of resources
// in an arc-shaped band around the planet that ships harvest and that
// slowly refills. Rings are pure data (no Rapier handles; asteroids are
// never physical). sim/rings.js owns the live stock, render/draw.js draws
// it, sim/ships.js takes from it.
//
// Contract:
//   id, label
//   center: { x, y }        - centre of the orbit (default: the planet centre)
//   radius                  - orbit radius, metres from center
//   width                   - radial thickness of the band
//   arc: [a0, a1]           - angular span (radians, screen convention: -PI/2 is up)
//   capacity                - max asteroids in stock
//   replenishPerSecond      - refill rate while below capacity
//   yields                  - null = every spawnable object type by spawnWeight,
//                             or [{ type: objectTypeId, weight }]
//   asteroidRadius          - drawn size of one asteroid
//   pickType()              - derived: choose an object type for a new asteroid
//
// The CONFIG.rings entries are registered on import; anything else is
// registerRing({...}) with no other edits.

import { CONFIG } from '../gameConfig.js';
import { OBJECT_TYPES, spawnableTypes } from './objects.js';

export const RINGS = {};

export function planetCenter() {
  return { x: 0, y: CONFIG.world.floorY + CONFIG.planet.radius };
}

function weightedPick(entries, weightOf) {
  const total = entries.reduce((s, e) => s + weightOf(e), 0);
  let r = Math.random() * total;
  for (const e of entries) { r -= weightOf(e); if (r <= 0) return e; }
  return entries[entries.length - 1];
}

export function registerRing(def) {
  if (!def.id) throw new Error('ring needs an id');
  const full = {
    center: planetCenter(),
    width: 10,
    arc: [-Math.PI / 2 - Math.PI / 9, -Math.PI / 2 + Math.PI / 9],
    capacity: 100,
    replenishPerSecond: 1,
    yields: null,
    asteroidRadius: 1,
    ...def,
  };
  if (full.yields) {
    for (const y of full.yields) {
      if (!OBJECT_TYPES[y.type]) throw new Error(`ring "${full.id}" yields unknown object type "${y.type}"`);
    }
    full.pickType = () => OBJECT_TYPES[weightedPick(full.yields, (y) => y.weight ?? 1).type];
  } else {
    full.pickType = () => weightedPick(spawnableTypes(), (t) => t.spawnWeight);
  }
  RINGS[full.id] = full;
  return full;
}

export function listRings() {
  return Object.values(RINGS);
}

// CONFIG.rings uses "altitude above the surface" + "half-angle about
// straight up" because that is how you think about adding a belt; the
// registry record stores the resolved orbit.
for (const r of CONFIG.rings) {
  const { altitude, arcHalfAngle, ...rest } = r;
  registerRing({
    ...rest,
    radius: CONFIG.planet.radius + altitude,
    arc: [-Math.PI / 2 - arcHalfAngle, -Math.PI / 2 + arcHalfAngle],
  });
}
