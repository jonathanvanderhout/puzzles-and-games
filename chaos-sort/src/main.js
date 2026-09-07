// Boot: init Rapier, build the world + bins, wire input and UI, start the
// loop. Order matters only in that the registries must be imported before
// anything reads them (they self-register on import).
import RAPIER from '@dimforge/rapier2d-compat';
import './registry/objects.js';
import './registry/components.js';
import './registry/rings.js';
import './registry/ships.js';
import { G } from './state.js';
import { initWorld } from './sim/world.js';
import { initBins } from './sim/bins.js';
import { initSatellite } from './sim/satellite.js';
import { initRings } from './sim/rings.js';
import { initShips } from './sim/ships.js';
import { initEnemies } from './sim/enemies.js';
import { initBuilding } from './sim/building.js';
import { initPointer } from './input/pointer.js';
import { initPalette } from './ui/palette.js';
import { initHud } from './ui/hud.js';
import { startLoop } from './loop.js';

await RAPIER.init();
initWorld(RAPIER);
initBins();
initBuilding();          // after the bins: its footprint is derived from them
initSatellite();
initRings();
initShips();
initEnemies();
initPointer();
initPalette();
initHud();
startLoop();

// handy for poking at things from the console
window.G = G;
