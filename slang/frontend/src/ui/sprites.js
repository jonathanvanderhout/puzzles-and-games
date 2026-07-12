// Game-art icons: the SAME sprites the game draws (render/art.js), rendered small
// for the UI — so a menu apple is literally the apple you climb to, and the brand
// mark is the actual axolotl mid-breath. This is the personality half of the icon
// system; icons.js is the neutral Lucide chrome half.
//
// Static markup carries <span data-sprite="apple"> placeholders (hydrated by
// hydrateSprites); innerHTML strings use spriteImg() (a cached data-URL <img>).
import { spriteCanvas } from './icons.js';
import {
  drawAxolotl, drawAppleSprite, drawWoodPeg, drawWindApple,
  drawEnemyBall, drawPortalRing, drawCoin, drawWindCoin,
} from '../render/art.js';

// name → draw(ctx, px, t). Each fills a px×px box; the offsets account for stems,
// spikes and gills that poke past the nominal radius. `t` (ms) drives animation.
const SPRITES = {
  apple:    (c, px)    => drawAppleSprite(c, px * 0.5, px * 0.60, px * 0.34),
  wind:     (c, px)    => drawWindApple(c, px * 0.5, px * 0.60, px * 0.32),
  wood:     (c, px)    => drawWoodPeg(c, px * 0.5, px * 0.5, px * 0.44),
  enemy:    (c, px)    => drawEnemyBall(c, px * 0.5, px * 0.5, px * 0.32),
  ghost:    (c, px)    => drawEnemyBall(c, px * 0.5, px * 0.52, px * 0.36, { kind: 'ghost' }),
  rolly:    (c, px)    => drawEnemyBall(c, px * 0.5, px * 0.5, px * 0.32, { kind: 'rolly' }),
  jumper:   (c, px)    => drawEnemyBall(c, px * 0.5, px * 0.42, px * 0.32, { kind: 'jumper' }),
  portal:   (c, px)    => drawPortalRing(c, px * 0.5, px * 0.5, px * 0.38, '#ff9d5c', 0.7),
  redcoin:  (c, px)    => drawCoin(c, px * 0.5, px * 0.5, px * 0.42, { spin: 0.7 }),
  windcoin: (c, px)    => drawWindCoin(c, px * 0.5, px * 0.5, px * 0.42, { spin: 0.7 }),
  // mode-card mascots — the axolotl caught mid-mechanic, reusing its own game
  // states: 'aiming' shows the sling, 'flying' shows the tucked wall-climb.
  fling:    (c, px)    => drawAxolotl(c, { x: px * 0.5, y: px * 0.56, r: px * 0.27,
                            state: 'aiming', tongue: { x: px * 0.5, y: px * 0.02 },
                            tension: 0.7, seed: 1, t: 0 }),
  fly:      (c, px)    => drawAxolotl(c, { x: px * 0.46, y: px * 0.5, r: px * 0.27,
                            state: 'flying', vx: 240, vy: -70, seed: 2, t: 400 }),
  // hero brand mark — the resting axolotl, animated (breathes + blinks).
  axolotl:  (c, px, t) => drawAxolotl(c, { x: px * 0.5, y: px * 0.52, r: px * 0.30,
                            state: 'resting', showTongue: false, seed: 3, t }),
};
const ANIMATED = new Set(['axolotl']);

// A <canvas> for a named sprite. Animated ones run a rAF that only redraws while
// on screen (offsetParent) and stops if the node leaves the DOM.
export function spriteEl(name, px = 24) {
  const draw = SPRITES[name];
  if (!draw) { console.warn('sprite: unknown name', name); return document.createElement('span'); }
  const cv = spriteCanvas(px, (c) => draw(c, px, 0));
  if (ANIMATED.has(name)) {
    const ctx = cv.getContext('2d');
    const t0 = performance.now();
    const tick = () => {
      if (!cv.isConnected) return;              // removed from DOM → let it die
      if (cv.offsetParent !== null) {           // skip the work while hidden
        ctx.clearRect(0, 0, px, px);
        draw(ctx, px, performance.now() - t0);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  return cv;
}

// Cached data-URL <img> for use inside innerHTML strings. Sizing is left to CSS
// (.icon.sprite → 1em) so it scales with the surrounding text; px is just the
// render resolution.
const urlCache = new Map();
export function spriteImg(name, px = 20, { cls = '' } = {}) {
  const key = name + '@' + px;
  let url = urlCache.get(key);
  if (!url) {
    const draw = SPRITES[name] || (() => {});
    url = spriteCanvas(px, (c) => draw(c, px, 0)).toDataURL();
    urlCache.set(key, url);
  }
  return `<img class="icon sprite ${cls}" src="${url}" alt="" aria-hidden="true">`;
}

// Fill every <span data-sprite="name"> under root with its sprite canvas.
// Optional data-sprite-size (px) sets the render+display size (defaults 24).
export function hydrateSprites(root = document) {
  for (const el of root.querySelectorAll('[data-sprite]')) {
    if (el.dataset.spriteDone) continue;
    const px = el.dataset.spriteSize ? Number(el.dataset.spriteSize) : 24;
    el.appendChild(spriteEl(el.dataset.sprite, px));
    el.dataset.spriteDone = '1';
  }
}
