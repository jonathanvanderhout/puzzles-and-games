// Boot: init Rapier, build the board, wire input and UI, start the loop.
// The registries must be imported before anything reads them (they
// self-register on import).
import RAPIER from '@dimforge/rapier2d-compat';
import './registry/objects.js';
import './registry/components.js';
import { G } from './state.js';
import { initWorld } from './sim/world.js';
import { initBoard } from './sim/board.js';
import { initPointer } from './input/pointer.js';
import { initPalette } from './ui/palette.js';
import { initHud } from './ui/hud.js';
import { startLoop } from './loop.js';
import { newGame } from './game.js';

await RAPIER.init();
initWorld(RAPIER);
initBoard();
newGame();
initPointer();
initPalette();
initHud();
startLoop();

// handy for poking at things from the console
window.G = G;
