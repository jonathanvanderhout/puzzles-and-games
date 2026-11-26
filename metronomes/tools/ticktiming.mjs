// Tick timing in a real browser: are locked beats one even, identical tick?
// node tools/ticktiming.mjs [port] [cols] [rows]
import pw from 'playwright';
const port = process.argv[2] || process.env.PORT || 5192, cols = process.argv[3] || 5, rows = process.argv[4] || 1;
const b = await pw.chromium.launch({channel:'chrome', headless: !process.env.HEADED, args:['--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-frame-rate-limit']});
const p = await (await b.newContext({viewport:{width:1600, height:900}})).newPage();
p.on('pageerror', e => console.log('ERR', String(e)));
await p.goto(`http://localhost:${port}/`); await p.click('#startBtn');
const set = (label, v) => p.evaluate(([label, v]) => { const f = [...document.querySelectorAll('.field')].find(f => f.querySelector('.field-label')?.textContent.startsWith(label)); const i = f.querySelector('input'); i.value = v; i.dispatchEvent(new Event('input')); }, [label, v]);
await set('Per row', cols); await set('Rows', rows);
await set('Speed', 8); await p.waitForTimeout(12000); await set('Speed', 1);
await p.waitForTimeout(2000);
// watch frames + plays for 15 s
await p.evaluate(() => { window.__frames = []; let l = performance.now(); const f = n => { window.__frames.push(n - l); l = n; requestAnimationFrame(f); }; requestAnimationFrame(f); window.__tickStats.plays.length = 0; });
await p.waitForTimeout(15000);
const r = await p.evaluate(() => ({plays: window.__tickStats.plays, frames: window.__frames, perf: window.__perf, sR: document.querySelector('#sR').textContent, tick: document.querySelector('#sTick').textContent}));
const fr = r.frames.slice(1).sort((a, b) => a - b);
console.log(`r ${r.sR} ticking ${r.tick}  step ${r.perf.step.toFixed(2)}ms draw ${r.perf.draw.toFixed(2)}ms`);
console.log(`frames ${fr.length}: median ${fr[fr.length>>1].toFixed(1)} p99 ${fr[Math.floor(fr.length*0.99)].toFixed(1)} max ${fr[fr.length-1].toFixed(1)}  >40ms: ${fr.filter(x => x > 40).length}`);
const pl = r.plays;
const late = pl.filter(x => x.at > x.when);
console.log(`plays ${pl.length}, late ${late.length}`, late.slice(0, 5).map(x => ((x.at - x.when)*1000).toFixed(1) + 'ms'));
const hist = {}; for(const x of pl){ const k = `n${x.n}/w${x.w}`; hist[k] = (hist[k] || 0) + 1; }
console.log('cluster sizes', hist);
const iv = []; for(let i = 1; i < pl.length; i++) iv.push((pl[i].when - pl[i-1].when)*1000);
console.log('intervals ms', iv.slice(0, 40).map(x => x.toFixed(1)).join(' '));
await b.close();
