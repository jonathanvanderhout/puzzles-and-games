// Boot: init Rapier, build the world, wire input and UI, start the loop.
// Order matters only in that the registries must be imported before
// anything reads them (they self-register on import).
import RAPIER from '@dimforge/rapier2d-compat';
import './registry/objects.js';
import './registry/components.js';
import './registry/parts.js';
import './registry/hazards.js';
import { G } from './state.js';
import { initWorld } from './sim/world.js';
import { initKeys } from './input/keys.js';
import { initPointer } from './input/pointer.js';
import { initPalette } from './ui/palette.js';
import { initHud, say } from './ui/hud.js';
import { startLoop } from './loop.js';
import { initBoard, showBoard } from './ui/board.js';
import { initResults } from './ui/results.js';
import { initShips } from './ui/ships.js';
import { openMenu } from './level.js';

await RAPIER.init();
initWorld(RAPIER);
initKeys();
initPointer();
initPalette();
initHud();
initBoard();
initResults();
initShips(say);
openMenu();              // the board of work orders is the front door
showBoard();
startLoop();
window.addEventListener('beforeunload', () => openMenu());   // stash the bench on the way out

// handy for poking at things from the console
window.G = G;
