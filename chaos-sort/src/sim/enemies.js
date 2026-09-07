// The enemy fleet. Raiders run a loop much like the player's ships, minus
// the satellite: they never dock anywhere.
//
//   outbound -> fly to a spot in a belt
//   loading  -> dwell, pick up a rock (conjured; they do not deplete the belt)
//   inbound  -> fly to a random drop point above the building
//   dropping -> dwell, let the rock go, choose a new belt
//
// How many there are is a function of time (CONFIG.enemies): none during
// the grace period, then `start`, plus one every `addEvery` seconds up to
// `max`. Raiders are plain data, never physics bodies; the rock they drop
// is a real object from the moment it is released.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { SHIP_TYPES } from '../registry/ships.js';
import { OBJECT_TYPES } from '../registry/objects.js';
import { spawnObject } from './objects.js';

const E = CONFIG.enemies;

export function initEnemies() {
  G.enemies = [];
}

export function raiderCount() { return G.enemies.length; }

// how many raiders the clock says there should be
function wanted() {
  if (G.gameOver) return 0;
  const t = G.time - E.graceSeconds;
  if (t < 0) return 0;
  return Math.min(E.max, E.start + Math.floor(t / E.addEvery));
}

function randomRingPoint() {
  const ring = G.rings[Math.floor(Math.random() * G.rings.length)];
  const d = ring.def, a = d.arc[0] + Math.random() * (d.arc[1] - d.arc[0]);
  const r = d.radius + (Math.random() - 0.5) * d.width;
  return { x: d.center.x + Math.cos(a) * r, y: d.center.y + Math.sin(a) * r };
}

function randomDropPoint() {
  const b = G.building, half = (b.x1 - b.x0) / 2;
  return { x: (b.x0 + b.x1) / 2 + (Math.random() * 2 - 1) * half * E.dropSpread, y: CONFIG.world.floorY - E.dropAltitude };
}

function spawnRaider() {
  const type = SHIP_TYPES.raider;
  const p = randomRingPoint();
  const ship = { id: G.nextShipId++, kind: 'raider', type, x: p.x, y: p.y, angle: Math.PI / 2,
    state: 'loading', timer: 0, target: null, cargo: null };
  G.enemies.push(ship);
}

function flyToward(ship, tx, ty, dt) {
  const dx = tx - ship.x, dy = ty - ship.y;
  const dist = Math.hypot(dx, dy);
  const step = ship.type.speed * dt;
  if (dist > 1e-6) ship.angle = Math.atan2(dy, dx);
  if (dist <= step) { ship.x = tx; ship.y = ty; return true; }
  ship.x += (dx / dist) * step; ship.y += (dy / dist) * step;
  return false;
}

export function tickEnemies(dt) {
  const n = wanted();
  while (G.enemies.length < n) spawnRaider();
  if (G.gameOver && G.enemies.length) G.enemies = [];      // they have what they came for
  for (const ship of G.enemies) {
    switch (ship.state) {
      case 'outbound':
        if (flyToward(ship, ship.target.x, ship.target.y, dt)) { ship.state = 'loading'; ship.timer = 0; }
        break;
      case 'loading':
        ship.timer += dt;
        if (ship.timer >= ship.type.dwell) {
          ship.cargo = OBJECT_TYPES.rock;
          ship.target = randomDropPoint();
          ship.state = 'inbound';
        }
        break;
      case 'inbound':
        if (flyToward(ship, ship.target.x, ship.target.y, dt)) { ship.state = 'dropping'; ship.timer = 0; }
        break;
      case 'dropping':
        ship.timer += dt;
        if (ship.timer >= ship.type.dwell) {
          spawnObject(ship.cargo, ship.x, ship.y + ship.type.size, 0, E.dropSpeed);
          ship.cargo = null;
          ship.target = randomRingPoint();
          ship.state = 'outbound';
        }
        break;
    }
  }
}
