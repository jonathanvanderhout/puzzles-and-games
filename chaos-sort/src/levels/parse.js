// Levels are drawn, not listed: a level file holds an ASCII map, one
// character per grid cell, and this turns it into tiles. The bottom line of
// the map sits on the world's floor line (row -1) and the map is centred on
// x = 0, so a level is a picture of itself.
//
// The standard legend is below; a level can add to it or override a
// character with `legend: { C: { kind: 'crusher', angle: DOWN, stroke: 3 } }`
// — every key besides `kind` and `angle` is written onto the tile's
// instance, so a level can set a belt's speed or a crusher's reach right
// there. `b` marks the bench: the cells the player may build in. Their
// bounding box is the zone.
import { COMPONENT_TYPES } from '../registry/components.js';

const Q = Math.PI / 2;
export const RIGHT = 0, DOWN = Q, LEFT = Math.PI, UP = 3 * Q;

export const LEGEND = {
  '#': { kind: 'block' },
  '/': { kind: 'ramp', slope: 'full', mirror: 'no' },        // rises to the right
  '\\': { kind: 'ramp', slope: 'full', mirror: 'yes' },      // rises to the left
  'l': { kind: 'ramp', slope: 'low', mirror: 'no' },         // 1-in-2 slope, rising right: lower half...
  'h': { kind: 'ramp', slope: 'high', mirror: 'no' },        // ...and upper half (the next cell along)
  'L': { kind: 'ramp', slope: 'low', mirror: 'yes' },        // the same, rising left
  'H': { kind: 'ramp', slope: 'high', mirror: 'yes' },
  '=': { kind: 'slab', thickness: 0.5 },                     // a half-height step on the floor of its cell
  '-': { kind: 'slab', thickness: 0.2 },                     // a thin walkway
  '_': { kind: 'slab', thickness: 0.2, angle: LEFT },        // a thin ceiling
  'i': { kind: 'ice' },
  't': { kind: 'trampoline' },
  '>': { kind: 'conveyor', angle: RIGHT },
  '<': { kind: 'conveyor', angle: LEFT },
  '^': { kind: 'booster', angle: UP },
  '~': { kind: 'tar' },
  '*': { kind: 'bumper' },
  'g': { kind: 'glass' },
  's': { kind: 'saw' },
  'v': { kind: 'crusher', angle: DOWN },
  'p': { kind: 'platform' },
  'P': { kind: 'pendulum' },
  'G': { kind: 'goal' },
  'b': { zone: true },
};

// Strip the blank lines either end and the indentation the whole map shares.
function lines(map) {
  let rows = map.split('\n');
  while (rows.length && !rows[0].trim()) rows.shift();
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
  const indent = Math.min(...rows.filter((r) => r.trim()).map((r) => r.match(/^ */)[0].length));
  return rows.map((r) => r.slice(indent));
}

// { tiles: [{ kind, col, row, angle, ...settings }], zone, bounds, width, height }
// Cells: col 0 is the middle of the map; row -1 is the bottom line.
export function parseMap(map, legend = {}) {
  const rows = lines(map);
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  const left = -Math.floor(width / 2);
  const key = { ...LEGEND, ...legend };
  const tiles = [];
  let zone = null;
  rows.forEach((line, i) => {
    const row = i - height;                                    // bottom line -> -1
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === ' ' || ch === '.') continue;
      const spec = key[ch];
      if (!spec) throw new Error(`map: no legend for "${ch}"`);
      const col = left + j;
      if (spec.zone) {
        zone = zone ? { col0: Math.min(zone.col0, col), col1: Math.max(zone.col1, col), row0: Math.min(zone.row0, row), row1: Math.max(zone.row1, row) }
          : { col0: col, col1: col, row0: row, row1: row };
        continue;
      }
      if (!COMPONENT_TYPES[spec.kind]) throw new Error(`map: unknown tile "${spec.kind}"`);
      const { kind, angle = 0, zone: _z, ...settings } = spec;
      tiles.push({ kind, col, row, angle, settings });
    }
  });
  const bounds = { col0: left, col1: left + width - 1, row0: -height, row1: -1 };
  return { tiles, zone, bounds, width, height };
}
