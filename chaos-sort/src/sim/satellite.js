// The orbital processing station: the one drop point for sortable objects.
// Not a physics body. It idles with a slow drift around a home point the
// player can drag anywhere inside CONFIG.satellite.band; ships dock above
// it and whatever they unload appears just below the hull and falls.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { spawnObject } from './objects.js';
import { snapToGrid } from '../grid.js';

const SAT = CONFIG.satellite;

export function initSatellite() {
  G.satellite = { x: SAT.start.x, y: SAT.start.y, home: { ...SAT.start }, dragging: false };
}

// Snap a world point to the grid, clamp it into the allowed band and make
// it the new home. Snapping first keeps the drop lined up with the tiles;
// the band clamp then only bites at the edges.
export function setSatelliteHome(x, y) {
  const b = SAT.band, floorY = CONFIG.world.floorY, cx = CONFIG.bins.centerX;
  const p = snapToGrid(x, y);
  G.satellite.home.x = Math.max(cx - b.maxX, Math.min(cx + b.maxX, p.x));
  G.satellite.home.y = Math.max(floorY - b.maxAltitude, Math.min(floorY - b.minAltitude, p.y));
}

export function tickSatellite() {
  const s = G.satellite, d = SAT.drift, t = G.time;
  s.x = s.home.x + Math.sin((t / d.periodX) * Math.PI * 2) * d.ampX;
  s.y = s.home.y + Math.sin((t / d.periodY) * Math.PI * 2 + 1.3) * d.ampY;
}

export function satelliteHitTest(wx, wy) {
  const s = G.satellite;
  return Math.abs(wx - s.x) <= SAT.panelSpan / 2 && Math.abs(wy - s.y) <= SAT.bodyHalfHeight + 0.15;
}

// where an inbound ship parks
export function dockPoint() {
  return { x: G.satellite.x, y: G.satellite.y - SAT.dockOffset };
}

export function dropFromSatellite(type) {
  const s = G.satellite;
  return spawnObject(type, s.x + (Math.random() * 2 - 1) * SAT.dropJitterX, s.y + SAT.dropOffset);
}
