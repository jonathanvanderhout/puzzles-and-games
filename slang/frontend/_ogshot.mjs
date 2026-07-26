// Regenerate public/og-image.png: the 1200x630 social-card image, captured
// straight out of the live game canvas rather than mocked up.
//
// It runs an endless fling climb under the auto-climber, grabs the canvas
// backing store on frames where the axolotl is mid-flight with the tongue out,
// then crops the wide card band around the axolotl. Capture happens at the
// game's normal 480x800 phone framing (the fling world is only baseMX = 9.6 m
// wide, so a 1200-px-wide viewport would just letterbox it in black); the
// 960x504 band off the 2x backing store is upscaled 1.25x to 1200x630, which
// the flat vector art takes cleanly.
//
// Needs a dev server (and ImageMagick `convert`):
//   API_TARGET=http://localhost:8001 npx vite --port 5199 --strictPort
//   node _ogshot.mjs                 # writes candidates to /tmp, lists them
//   PICK=2 node _ogshot.mjs          # …and installs that one as the og image
//
// Fly mode is deliberately not an option: the auto-climber is fling-only
// (see `auto` in game/modes.js), so nothing would drive the shot.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import pw from '/home/jonathan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://localhost:5199';
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'ogshot-'));
const BIOME = process.env.BIOME || 'orchard';   // reset() randomises it; orchard is the signature look
const MINH = +(process.env.MINH || 14);         // climb this high first, so the frame isn't all dirt
const N = +(process.env.N || 8);
const PICK = process.env.PICK;
const CARD_W = 1200, CARD_H = 630;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({
  viewport: { width: 900, height: 1000 },
  deviceScaleFactor: 2,                          // core.js caps its dpr at 2 -> 960x1600 backing store
});
page.on('pageerror', e => console.log('[pageerror]', e.message));

// waitForFunction resolves immediately on an async predicate (the pending
// promise is truthy), so every wait here polls evaluate() instead.
const pollFor = async (fn, ms, label) => {
  for (let t = 0; t < ms; t += 100) {
    if (await page.evaluate(fn)) return;
    await page.waitForTimeout(100);
  }
  throw new Error('timed out waiting for ' + label);
};

await page.goto(BASE);
await pollFor(async () => {
  const { G } = await import('/src/state.js');
  return !!G.world;
}, 20000, 'world');

await page.evaluate(async ({ biome, minh }) => {
  const { G } = await import('/src/state.js');
  const { setViewSize } = await import('/src/core.js');
  const { reset } = await import('/src/game/generate.js');
  const { setAuto } = await import('/src/game/autoclimb.js');
  G.gameMode = 'endless'; G.endlessKind = 'fling';
  G.communityLevel = null; G.testing = false;
  document.body.dataset.view = 'play';
  setViewSize(480, 800);
  reset();
  G.biome = biome;
  setAuto(true);
  window.__minh = minh;
}, { biome: BIOME, minh: MINH });

await pollFor(async () => {
  const { G } = await import('/src/state.js');
  return (G.baseY - G.head.translation().y) > window.__minh;
}, 60000, `height > ${MINH}m`);

const shots = [];
for (let i = 0; i < N * 80 && shots.length < N; i++) {
  const snap = await page.evaluate(async () => {
    const { G } = await import('/src/state.js');
    const { cv, S } = await import('/src/core.js');
    if (!G.state || G.state.mode !== 'flying') return null;
    if (!G.trail || G.trail.length < 6) return null;   // tongue trail visible
    const t = G.head.translation();
    const d = cv.width / (cv.clientWidth || 480);
    return { png: cv.toDataURL('image/png'), h: Math.round(G.baseY - t.y),
             apples: G.apples, hy: Math.round((t.y - G.camY) * S * d), ch: cv.height };
  });
  if (!snap) { await page.waitForTimeout(60); continue; }

  const n = shots.length;
  const raw = path.join(OUT, `raw-${n}.png`);
  const card = path.join(OUT, `card-${n}.png`);
  fs.writeFileSync(raw, Buffer.from(snap.png.split(',')[1], 'base64'));
  // centre the band on the axolotl, clamped inside the frame
  const bandH = Math.round(960 * CARD_H / CARD_W);
  const top = Math.min(Math.max(snap.hy - bandH / 2, 0), snap.ch - bandH);
  execFileSync('convert', [raw, '-crop', `960x${bandH}+0+${Math.round(top)}`,
                           '+repage', '-resize', `${CARD_W}x${CARD_H}`, card]);
  shots.push(card);
  console.log(`card-${n}.png  height=${snap.h}m apples=${snap.apples}`);
  await page.waitForTimeout(700);    // spread candidates across different shots
}

await browser.close();

if (PICK != null && shots[+PICK]) {
  const dest = new URL('./public/og-image.png', import.meta.url).pathname;
  fs.copyFileSync(shots[+PICK], dest);
  console.log(`installed card-${PICK}.png -> public/og-image.png`);
} else {
  console.log(`\n${shots.length} candidates in ${OUT}\nre-run with PICK=<n> to install one.`);
}
