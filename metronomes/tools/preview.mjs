// The link-preview image: the "In sync" moment in presentation mode, 1200×630.
//   node tools/preview.mjs [dark|light]      (dev server on $PORT, default 5192)
// Writes public/preview.png (deployed with the page; og:image points at it)
// and test-output/preview.webp (a copy for the kernveld.com write-up).
// Rendered at 2× and scaled down in the browser, so it's crisp; no image
// libraries needed.
import pw from 'playwright';
import { writeFileSync } from 'fs';
import { OUT } from '../tests/out.mjs';
const theme = process.argv[2] === 'light' ? 'light' : 'dark';
const url = `http://localhost:${process.env.PORT || 5192}/`;
const W = 1200, H = 630;
const b = await pw.chromium.launch({channel:'chrome'});
const p = await (await b.newContext({viewport:{width:W, height:H}, deviceScaleFactor:2, colorScheme:theme})).newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto(url); await p.waitForTimeout(800);
const setSpeed = v => p.evaluate(v => {
  const f = [...document.querySelectorAll('.field')].find(f => f.querySelector('.field-label')?.textContent.startsWith('Speed'));
  const i = f.querySelector('input'); i.value = v; i.dispatchEvent(new Event('input', {bubbles:true}));
}, v);
await p.keyboard.press('p');                         // presentation mode: canvas only, fresh run
await p.mouse.move(W - 2, H - 2);                    // keep the pointer off the scene
await p.waitForFunction(() => window.__pick().t > 0, null, {timeout:20000, polling:200});   // past the title card and hold
await setSpeed(8);                                    // fast-forward to the lock
const t0 = Date.now();
while(!(await p.evaluate(() => window.__pick().syncAt))){
  if(Date.now() - t0 > 180000){ console.log('no sync within 3 min; giving up'); process.exit(1); }
  await p.waitForTimeout(200);
}
await setSpeed(1);
await p.waitForTimeout(1600);                         // the "In sync" title fully in (it fades in over 0.5 s, holds 3.5 s)
const shot = await p.screenshot({type:'png'});
// scale the 2× shot down to 1200×630 in the page, and encode PNG + WebP there
const [png, webp] = await p.evaluate(async ([b64, W, H]) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, W, H);
  return [c.toDataURL('image/png'), c.toDataURL('image/webp', 0.85)].map(u => u.split(',')[1]);
}, [shot.toString('base64'), W, H]);
const root = new URL('..', import.meta.url).pathname;
writeFileSync(`${root}public/preview.png`, Buffer.from(png, 'base64'));
writeFileSync(`${OUT}/preview.webp`, Buffer.from(webp, 'base64'));
console.log(`wrote public/preview.png and ${OUT}/preview.webp (${theme})`, errs.length ? errs : '');
await b.close();
