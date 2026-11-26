// 12×12 rack in the browser: screenshot + achieved speed. node tools/gridshot.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome'});
const p = await b.newPage({viewport:{width:1400, height:900}});
const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
const set = (label, v) => p.evaluate(([label,v])=>{ const r=[...document.querySelectorAll('.row')].find(r=>r.querySelector('label')?.textContent.startsWith(label)); const i=r.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); }, [label, v]);
await set('Metronomes per row', 12); await set('Rows', 12);
await p.waitForTimeout(8000);
const t1 = await p.evaluate(()=>parseFloat(sTime.textContent)); await p.waitForTimeout(10000);
const t2 = await p.evaluate(()=>parseFloat(sTime.textContent));
console.log(`12x12: ${(t2-t1)/10}x real time (1x requested); ticking ${await p.textContent('#sTick')}; weight rows ${await p.evaluate(()=>document.querySelectorAll('#groups details').length)}`);
await p.screenshot({path:`${OUT}/grid.png`});
console.log('errors', errs);
await b.close();
