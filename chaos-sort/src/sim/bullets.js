// Turret fire. Bullets are plain data (no Rapier): a point moving at a fixed
// speed that dies on its first hostile object, on the floor, or when its
// life runs out. Only hostile objects can be hit; a bullet passes straight
// through circles, components and the player's own things.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { shapeOf } from '../registry/shapes.js';
import { destroyObject } from './objects.js';

const BL = CONFIG.defense.bullets;

export function fireBullet(x, y, angle, damage) {
  G.bullets.push({ x, y, vx: Math.cos(angle) * BL.speed, vy: Math.sin(angle) * BL.speed, age: 0, damage });
}

export function tickBullets(dt) {
  if (G.bullets.length === 0) return;
  const floorY = CONFIG.world.floorY;
  for (const b of G.bullets) {
    b.age += dt;
    if (b.age > BL.life) { b.dead = true; continue; }
    // sweep the step so a fast bullet cannot skip over a small rock
    const x0 = b.x, y0 = b.y;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.y > floorY) { b.dead = true; continue; }
    for (const obj of G.objects) {
      if (obj.dead || !obj.type.hostile) continue;
      const t = obj.body.translation();
      const r = shapeOf(obj.type.shape).boundingRadius(obj.type.geom) + BL.radius;
      if (segDist(t.x, t.y, x0, y0, b.x, b.y) > r) continue;
      obj.hp -= b.damage;
      b.dead = true;
      if (obj.hp <= 0) { G.rocksShot++; destroyObject(obj, 'shot'); }
      break;
    }
  }
  G.bullets = G.bullets.filter((b) => !b.dead);
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
