// Paying for things. Owned inventory is spent first; otherwise sets. Shared
// by the palette (new piece) and the context menu (duplicate).
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';

export function costOf(kind) {
  return CONFIG.economy.inventory[kind]?.cost ?? Infinity;
}

export function ownedOf(kind) {
  return G.inventory[kind] || 0;
}

export function canTake(kind) {
  return ownedOf(kind) > 0 || G.sets >= costOf(kind);
}

// "free (×2 ready)" or "1 set"
export function priceLabel(kind) {
  const owned = ownedOf(kind), cost = costOf(kind);
  if (owned > 0) return `free · ×${owned} ready`;
  return `${cost} set${cost === 1 ? '' : 's'}`;
}

export function tryTake(kind) {
  if (ownedOf(kind) > 0) { G.inventory[kind]--; return true; }
  const cost = costOf(kind);
  if (G.sets >= cost) { G.sets -= cost; return true; }
  return false;
}

export function giveBack(kind) {
  G.inventory[kind] = ownedOf(kind) + 1;
}
