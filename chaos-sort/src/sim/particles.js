// Tiny transient particle system for incinerate / clear feedback. Purely
// visual, lives in the sim tick so it advances with simulated time.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';

export function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5;
    G.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2,
      life: CONFIG.effects.particleLife * (0.6 + Math.random() * 0.6),
      age: 0, color, r: 0.05 + Math.random() * 0.08,
    });
  }
}

// A short directed puff (rocket exhaust): a couple of sparks each tick
// along `angle`, with a little spread, that fall and fade fast.
export function exhaust(x, y, angle, color) {
  for (let i = 0; i < 2; i++) {
    const a = angle + (Math.random() - 0.5) * 0.6, sp = 4 + Math.random() * 6;
    G.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0.25 + Math.random() * 0.2, age: 0, color, r: 0.04 + Math.random() * 0.06,
    });
  }
}

export function tickParticles(dt) {
  for (const p of G.particles) {
    p.age += dt;
    p.vy += CONFIG.physics.gravity * 0.4 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  G.particles = G.particles.filter((p) => p.age < p.life);
}
