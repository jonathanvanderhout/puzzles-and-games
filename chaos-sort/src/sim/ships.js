// The fleet. Every ship runs the same loop, generic over its registry type:
//
//   outbound  -> fly to the asteroid it claimed
//   loading   -> dwell at the belt, then take the asteroid as cargo
//   inbound   -> fly to the satellite's dock (which moves; re-aim every tick)
//   unloading -> dwell, then the satellite drops the cargo; claim the next
//   waiting   -> no stock anywhere: hold at the dock and poll
//
// Ships are plain data moved at constant speed; they never touch Rapier.
import { G } from '../state.js';
import { SHIP_TYPES } from '../registry/ships.js';
import { claimAsteroid, takeAsteroid, nearestStockedRing } from './rings.js';
import { dockPoint, dropFromSatellite } from './satellite.js';
import { CONFIG } from '../gameConfig.js';

export function initShips() {
  for (const [kind, v] of Object.entries(CONFIG.economy.ships)) {
    for (let i = 0; i < v.start; i++) addShip(kind);
  }
}

export function addShip(kind) {
  const type = SHIP_TYPES[kind];
  if (!type) throw new Error(`unknown ship "${kind}"`);
  const d = dockPoint();
  const ship = {
    id: G.nextShipId++, kind, type,
    x: d.x, y: d.y, angle: -Math.PI / 2,
    state: 'waiting', timer: 0,
    ring: null, target: null,      // ring record + claimed asteroid while outbound/loading
    cargo: null,                   // object type while inbound/unloading
    ringId: null,                  // pin to a ring id, or null = nearest with stock
  };
  G.ships.push(ship);
  setOut(ship);
  return ship;
}

export function shipCount(kind) {
  return kind ? G.ships.filter((s) => s.kind === kind).length : G.ships.length;
}

function pickRing(ship) {
  if (ship.type.chooseRing) return ship.type.chooseRing(ship, G.rings);
  if (ship.ringId) return G.rings.find((r) => r.def.id === ship.ringId) ?? null;
  return nearestStockedRing(ship.x, ship.y);
}

// Try to claim work; fall back to waiting at the dock.
function setOut(ship) {
  const ring = pickRing(ship);
  const a = ring ? claimAsteroid(ring) : null;
  if (!a) { ship.state = 'waiting'; ship.ring = null; ship.target = null; return; }
  ship.ring = ring; ship.target = a; ship.state = 'outbound';
}

// Move toward (tx, ty) at the ship's speed; true once it arrives this tick.
function flyToward(ship, tx, ty, dt) {
  const dx = tx - ship.x, dy = ty - ship.y;
  const dist = Math.hypot(dx, dy);
  const step = ship.type.speed * dt;
  if (dist > 1e-6) ship.angle = Math.atan2(dy, dx);
  if (dist <= step) { ship.x = tx; ship.y = ty; return true; }
  ship.x += (dx / dist) * step; ship.y += (dy / dist) * step;
  return false;
}

export function tickShips(dt) {
  if (G.shipsPaused) return;          // the fleet holds wherever it is, cargo and claims intact
  for (const ship of G.ships) {
    switch (ship.state) {
      case 'outbound':
        if (flyToward(ship, ship.target.x, ship.target.y, dt)) { ship.state = 'loading'; ship.timer = 0; }
        break;
      case 'loading':
        ship.timer += dt;
        if (ship.timer >= ship.type.dwell) {
          ship.cargo = takeAsteroid(ship.ring, ship.target);
          ship.target = null; ship.ring = null;
          ship.state = 'inbound';
        }
        break;
      case 'inbound': {
        const d = dockPoint();
        if (flyToward(ship, d.x, d.y, dt)) { ship.state = 'unloading'; ship.timer = 0; }
        break;
      }
      case 'unloading': {
        const d = dockPoint();
        ship.x = d.x; ship.y = d.y;             // ride along with the drifting satellite
        ship.timer += dt;
        if (ship.timer >= ship.type.dwell) {
          dropFromSatellite(ship.cargo);
          ship.cargo = null;
          setOut(ship);
        }
        break;
      }
      case 'waiting': {
        const d = dockPoint();
        ship.x = d.x; ship.y = d.y;
        setOut(ship);
        break;
      }
    }
  }
}
