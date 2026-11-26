// Phones: after every experiment, the "more on a computer" card. node tests/more.mjs [port]
import pw from 'playwright';
import { OUT } from './out.mjs';
const port = process.argv[2] || process.env.PORT || 5192;
const b = await pw.chromium.launch({channel:'chrome'});
const ctx = await b.newContext({viewport:{width:390, height:844}, deviceScaleFactor:3, isMobile:true, hasTouch:true, colorScheme:'dark'});
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], {origin:`http://localhost:${port}`});
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
let ok = true; const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); ok &&= cond; };
await p.goto(`http://localhost:${port}/`); await p.tap('#startBtn');
const open = () => p.evaluate(() => document.getElementById('more').open);
await p.tap('#mNext'); await p.waitForTimeout(900);
check('first Next goes to experiment 2', await p.evaluate(() => location.hash) === '#platform=fixed', await p.evaluate(() => location.hash));
for(let i = 0; i < 5; i++){ await p.tap('#mNext'); await p.waitForTimeout(200); check(`no card on experiment ${i + 3}`, !(await open())); }
await p.tap('#mNext'); await p.waitForTimeout(300);
check('card after the last experiment', await open());
await p.screenshot({path:`${OUT}/more-card.png`});
await p.tap('#moreSend'); await p.waitForTimeout(300);
check('send: link copied (no share sheet in this browser)', (await p.textContent('#moreSend')) === 'Link copied', await p.textContent('#moreSend'));
await p.tap('#moreAgain'); await p.waitForTimeout(900);
check('start over closes it, back to experiment 1', !(await open()) && (await p.evaluate(() => location.hash)) === '');
for(let i = 0; i < 8; i++){ await p.tap('#mNext'); await p.waitForTimeout(150); }
check('only once per visit', !(await open()));
check('no page errors', !errs.length, errs.join(' | '));
await b.close(); process.exit(ok ? 0 : 1);
