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

// Price of taking several pieces at once: owned copies are used up first
// (per kind), the rest costs sets. `ok` is whether the sets are there.
export function quoteAll(kinds) {
  const owned = { ...G.inventory };
  let sets = 0, free = 0;
  for (const k of kinds) {
    if ((owned[k] || 0) > 0) { owned[k]--; free++; } else sets += costOf(k);
  }
  return { sets, free, ok: sets <= G.sets };
}

// "3 free · 2 sets", "free", "2 sets"
export function priceLabelAll(kinds) {
  const q = quoteAll(kinds);
  const parts = [];
  if (q.free) parts.push(q.sets ? `${q.free} free` : 'free');
  if (q.sets) parts.push(`${q.sets} set${q.sets === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

// All or nothing.
export function tryTakeAll(kinds) {
  if (!quoteAll(kinds).ok) return false;
  for (const k of kinds) tryTake(k);
  return true;
}
