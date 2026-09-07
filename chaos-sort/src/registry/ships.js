// Ship type registry. A ship ferries one asteroid at a time from a ring to
// the satellite. Ships are not physical: sim/ships.js moves them as plain
// data; render/draw.js draws them.
//
// Contract:
//   id, label, description
//   speed                  - metres per second, constant
//   dwell                  - seconds spent loading at the belt and again unloading
//   size                   - hull length in metres (also the hit radius)
//   minPixels              - drawn no smaller than this so it stays visible zoomed out
//   hostile                - true for the enemy's ships (sim/enemies.js runs them,
//                            the palette never lists them)
//   chooseRing(ship, rings)- optional: which ring to harvest next (default: nearest with stock)
//   draw(ctx, ship, px)    - optional custom renderer in the ship's local frame
//                            (+x is forward, px = hull length in pixels)
//
// Tunables come from CONFIG.ships[id].

import { CONFIG } from '../gameConfig.js';

export const SHIP_TYPES = {};

export function registerShipType(def) {
  if (!def.id) throw new Error('ship type needs an id');
  const full = {
    speed: 100,
    dwell: 0.25,
    size: 1,
    minPixels: 6,
    fill: CONFIG.render.tool,
    ...CONFIG.ships[def.id],
    ...def,
  };
  SHIP_TYPES[full.id] = full;
  return full;
}

export function listShipTypes() {
  return Object.values(SHIP_TYPES);
}

// ---------------------------------------------------------------------------
// Built-in ships
// ---------------------------------------------------------------------------

registerShipType({
  id: 'scout',
  label: 'Scout',
  description: 'A small hauler. Carries one asteroid at a time.',
});

registerShipType({
  id: 'raider',
  label: 'Raider',
  description: 'An enemy hauler. Fetches a rock from a belt and drops it on the facility.',
  hostile: true,
  fill: CONFIG.render.enemy,
});
