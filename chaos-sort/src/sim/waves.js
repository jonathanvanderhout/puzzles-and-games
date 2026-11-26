// The spout. Good guys drop steadily the whole game; enemies come in waves
// (CONFIG.waves): wave n drops count(n) enemies interval(n) seconds apart,
// then a breather runs before wave n+1 — or the player calls the next wave
// early. Enemies carry the wave's hp and toll with them, so a straggler
// from wave 3 is still a wave-3 enemy when wave 4 is on.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { OBJECT_TYPES } from '../registry/objects.js';
import { spawnObject } from './objects.js';
import { spoutPoint } from './board.js';

const W = CONFIG.waves;

export function initWaves() {
  G.wave = { n: 0, phase: 'breather', timer: W.firstBreather, left: 0, dropTimer: 0, goodTimer: W.goodInterval };
}

// Skip the breather (the Call wave button / space).
export function callWave() {
  const w = G.wave;
  if (w.phase !== 'breather' || G.gameOver) return false;
  startWave(w.n + 1);
  return true;
}

function startWave(n) {
  const w = G.wave;
  w.n = n; w.phase = 'wave'; w.left = W.count(n); w.dropTimer = 0;
}

function drop(type, n) {
  const p = spoutPoint();
  const extra = type.hostile
    ? { hp: W.hp(n), maxHp: W.hp(n), toll: W.toll(n) }
    : { worth: CONFIG.economy.goodWorth + W.worthBonus(n) };
  spawnObject(type, p.x, p.y, p.vx, 0, extra);
}

export function tickWaves(dt) {
  const w = G.wave;
  if (G.gameOver) return;
  // good guys: always
  w.goodTimer -= dt;
  if (w.goodTimer <= 0) { w.goodTimer += W.goodInterval; drop(OBJECT_TYPES.good, w.n); }
  if (w.phase === 'breather') {
    w.timer -= dt;
    if (w.timer <= 0) startWave(w.n + 1);
    return;
  }
  // a wave: enemies one by one, then the breather once the last is out
  w.dropTimer -= dt;
  if (w.left > 0 && w.dropTimer <= 0) {
    w.dropTimer += W.interval(w.n);
    w.left--;
    drop(OBJECT_TYPES.enemy, w.n);
  }
  if (w.left === 0 && !G.objects.some((o) => !o.dead && o.type.hostile)) {
    w.phase = 'breather'; w.timer = W.breather;
  }
}

// how many enemies are still to come or on the board this wave
export function enemiesLeft() {
  return G.wave.left + G.objects.filter((o) => !o.dead && o.type.hostile).length;
}
