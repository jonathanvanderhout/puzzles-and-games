// Coins, the vault, and what a ball does when it gets there. Also the
// only place pieces are bought, upgraded and sold, so every price is paid
// exactly once and Sell knows what a piece cost.
//
//   good guy arrives     -> +worth coins
//   enemy arrives        -> its toll comes out of the purse; whatever the
//                           purse cannot cover is a hit on the vault
//   enemy destroyed      -> +bounty (sim/components.js hurt())
//   vault at 0 hearts    -> game over; the sim keeps running, the waves stop
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { destroyObject } from './objects.js';
import { burst } from './particles.js';
import { COMPONENT_TYPES, nextTier, applyTier } from '../registry/components.js';

const E = CONFIG.economy;

export function initEconomy() {
  G.coins = E.start;
  G.vault = { hearts: E.vaultHearts, max: E.vaultHearts, flash: 0 };
  G.gameOver = false;
  G.stats = { through: 0, lost: 0, killed: 0, earned: 0 };
  G.floats = [];
}

// a floating label ("+4", "-10", "♥") at a world point
export function float(x, y, text, color) {
  G.floats.push({ x, y, text, color, age: 0 });
}

export function pay(amount, x, y) {
  if (amount <= 0) return;
  G.coins += amount;
  G.stats.earned += amount;
  if (x != null) float(x, y, `+${amount}`, CONFIG.render.coin);
}

// Try to spend; false (and nothing spent) when the purse is short.
export function spend(amount) {
  if (G.coins < amount) return false;
  G.coins -= amount;
  return true;
}
export const canAfford = (amount) => G.coins >= amount;

function damageVault(hits) {
  const v = G.vault;
  if (v.hearts <= 0) return;
  v.hearts = Math.max(0, v.hearts - hits);
  v.flash = 1;
  if (v.hearts === 0) G.gameOver = true;
}

// A ball reached the vault (sim/board.js).
export function ballArrived(obj) {
  const t = obj.body.translation();
  if (obj.type.hostile) {
    const toll = obj.toll ?? E.enemyToll;
    const paid = Math.min(G.coins, toll);
    G.coins -= paid;
    G.stats.lost++;
    if (paid < toll) { damageVault(1); float(t.x, t.y - 0.6, paid ? `-${paid} ♥` : '♥', CONFIG.render.vaultHit); }
    else float(t.x, t.y - 0.6, `-${paid}`, CONFIG.render.vaultHit);
    burst(t.x, t.y, obj.type.fill, CONFIG.effects.clearParticles);
    destroyObject(obj);
  } else {
    const worth = obj.worth ?? E.goodWorth;
    G.stats.through++;
    pay(worth, t.x, t.y - 0.6);
    burst(t.x, t.y, obj.type.fill, CONFIG.effects.clearParticles);
    destroyObject(obj);
  }
}

// Damage from a piece. Returns true when the ball was destroyed.
export function hurt(obj, dmg) {
  if (obj.dead || !obj.type.hostile) return false;
  obj.hp -= dmg;
  if (obj.hp > 0) return false;
  const t = obj.body.translation();
  G.stats.killed++;
  pay(E.bounty, t.x, t.y - 0.4);
  destroyObject(obj, 'kill');
  return true;
}

// ---- buying, upgrading, selling ---------------------------------------------
export function priceOf(kind) { return COMPONENT_TYPES[kind].cost; }

// Coins a piece has had spent on it, in total.
export const spentOn = (comp) => comp.inst.spent ?? comp.def.cost;
export const refundFor = (comp) => Math.floor(spentOn(comp) * E.sellRefund);

// The next tier and what it costs, or null at the top.
export function upgradeOf(comp) { return nextTier(comp.def, comp.inst); }

export function upgrade(comp) {
  const t = upgradeOf(comp);
  if (!t || !spend(t.cost)) return false;
  applyTier(comp.def, comp.inst, (comp.inst.tier ?? 0) + 1);
  comp.inst.spent = spentOn(comp) + t.cost;
  burst(comp.inst.x, comp.inst.y, comp.def.fill, 6);
  return true;
}

export function tickEconomy(dt) {
  G.vault.flash = Math.max(0, G.vault.flash - dt * 2);
  for (const f of G.floats) { f.age += dt; f.y -= dt * 0.9; }
  const life = CONFIG.effects.coinLife;
  if (G.floats.some((f) => f.age >= life)) G.floats = G.floats.filter((f) => f.age < life);
}
