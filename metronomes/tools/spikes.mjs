// Which frames do a lot of work, and is it the stepping or the drawing?
// node tools/spikes.mjs [port] [cols] [rows]
import pw from 'playwright';
const port = process.argv[2] || process.env.PORT || 5192, cols = process.argv[3] || 5, rows = process.argv[4] || 1;
const b = await pw.chromium.launch({channel:'chrome'});
const p = await (await b.newContext({viewport:{width:1600, height:900}})).newPage();
p.on('pageerror', e => console.log('ERR', String(e)));
await p.goto(`http://localhost:${port}/`); await p.click('#startBtn');
const set = (label, v) => p.evaluate(([label, v]) => { const f = [...document.querySelectorAll('.field')].find(f => f.querySelector('.field-label')?.textContent.startsWith(label)); const i = f.querySelector('input'); i.value = v; i.dispatchEvent(new Event('input')); }, [label, v]);
await set('Per row', cols); await set('Rows', rows);
await p.waitForTimeout(1500);
await p.evaluate(() => { window.__perf.spikes.length = 0; });
await p.waitForTimeout(+process.env.SECS*1000 || 30000);
const r = await p.evaluate(() => window.__perf);
console.log(`${cols}x${rows}: step ${r.step.toFixed(2)} draw ${r.draw.toFixed(2)} ms; spikes ${r.spikes.length}`, JSON.stringify(r.spikes.slice(0, 20)));
await b.close();
