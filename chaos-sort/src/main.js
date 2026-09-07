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
import { initHud } from './ui/hud.js';
import { startLoop } from './loop.js';
import { loadDesign } from './design.js';

await RAPIER.init();
initWorld(RAPIER);
initKeys();
initPointer();
initPalette();
initHud();
loadDesign();            // pick up where you left off, if there is a saved design
startLoop();

// handy for poking at things from the console
window.G = G;
