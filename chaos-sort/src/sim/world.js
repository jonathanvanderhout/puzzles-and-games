// World bootstrap: gravity and the collision groups. The board's own
// geometry (walls, pegs) is built by sim/board.js.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';

// collision groups for fixed board geometry: only balls touch it
export function worldGroups() {
  const L = CONFIG.physics.layers;
  return (L.world << 16) | L.object;
}

// collision groups for a ball: hits everything
export function objectGroups() {
  const L = CONFIG.physics.layers;
  return (L.object << 16) | (L.object | L.component | L.world);
}

// collision groups for a piece: only balls touch it (a swinging arm passes
// through the pegs and the walls)
export function componentGroups() {
  const L = CONFIG.physics.layers;
  return (L.component << 16) | L.object;
}

export function initWorld(RAPIER) {
  G.RAPIER = RAPIER;
  G.world = new RAPIER.World({ x: 0, y: CONFIG.physics.gravity });
  G.world.timestep = CONFIG.physics.dt;
}
