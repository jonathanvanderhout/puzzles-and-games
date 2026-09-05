// Live ring stock. Each registry ring gets an asteroid list: plain records
// scattered in the band, each already typed (so a ship knows what it is
// carrying and the belt is drawn in the colours it will yield). Ships claim
// an asteroid when they set out (nobody else targets it) and take it when
// they arrive. Refill trickles in while below capacity.
import { G } from '../state.js';
import { listRings } from '../registry/rings.js';

export function initRings() {
  G.rings = listRings().map((def) => {
    const ring = { def, asteroids: [], refill: 0 };
    for (let i = 0; i < def.capacity; i++) ring.asteroids.push(makeAsteroid(def));
    return ring;
  });
}

function makeAsteroid(def) {
  const [a0, a1] = def.arc;
  const a = a0 + Math.random() * (a1 - a0);
  const r = def.radius + (Math.random() - 0.5) * def.width;
  return {
    x: def.center.x + Math.cos(a) * r,
    y: def.center.y + Math.sin(a) * r,
    type: def.pickType(),
    scale: 0.7 + Math.random() * 0.6,   // drawn size variation only
    claimed: false,
  };
}

export function tickRings(dt) {
  for (const ring of G.rings) {
    if (ring.asteroids.length >= ring.def.capacity) { ring.refill = 0; continue; }
    ring.refill += ring.def.replenishPerSecond * dt;
    while (ring.refill >= 1 && ring.asteroids.length < ring.def.capacity) {
      ring.refill -= 1;
      ring.asteroids.push(makeAsteroid(ring.def));
    }
  }
}

export function unclaimedCount(ring) {
  let n = 0;
  for (const a of ring.asteroids) if (!a.claimed) n++;
  return n;
}

// Reserve a random unclaimed asteroid, or null if the belt is picked clean.
export function claimAsteroid(ring) {
  const free = ring.asteroids.filter((a) => !a.claimed);
  if (free.length === 0) return null;
  const a = free[Math.floor(Math.random() * free.length)];
  a.claimed = true;
  return a;
}

export function releaseAsteroid(a) {
  a.claimed = false;
}

// Remove a claimed asteroid from its ring; returns its object type.
export function takeAsteroid(ring, a) {
  const i = ring.asteroids.indexOf(a);
  if (i >= 0) ring.asteroids.splice(i, 1);
  return a.type;
}

// Nearest ring (by centre-line distance from a point) that still has stock.
export function nearestStockedRing(x, y) {
  let best = null, bestD = Infinity;
  for (const ring of G.rings) {
    if (unclaimedCount(ring) === 0) continue;
    const d = Math.abs(Math.hypot(x - ring.def.center.x, y - ring.def.center.y) - ring.def.radius);
    if (d < bestD) { best = ring; bestD = d; }
  }
  return best;
}
