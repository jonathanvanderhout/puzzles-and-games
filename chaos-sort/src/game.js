// A game: the board with nothing on it, a full purse, a whole vault and
// the first breather on the clock. restart() puts it all back; the board
// itself (walls, pegs) is built once and stays.
import { G } from './state.js';
import { clearComponents } from './sim/components.js';
import { clearObjects } from './sim/objects.js';
import { initEconomy } from './sim/economy.js';
import { initWaves } from './sim/waves.js';
import { clearSelection } from './selection.js';
import { goHome } from './core.js';

export function restart() {
  clearSelection();
  G.pointer.drag = null; G.pointer.hover = null;
  clearComponents();
  clearObjects();
  G.particles = [];
  initEconomy();
  initWaves();
  G.speed = 1;
}

export function newGame() {
  restart();
  goHome();
}
