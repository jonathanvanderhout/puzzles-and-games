import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome'});
const p = await b.newPage({viewport:{width:1400, height:820}});
const errs = []; p.on('pageerror', e=>errs.push(String(e))); p.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
await p.goto(`http://localhost:${process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
await p.waitForTimeout(3000);
await p.screenshot({path:`${OUT}/shot1.png`});
// speed up to 8x to see sync
await p.evaluate(()=>{ const r=[...document.querySelectorAll('.row')].find(r=>r.textContent.startsWith('Speed')); const i=r.querySelector('input'); i.value=8; i.dispatchEvent(new Event('input')); });
await p.waitForTimeout(14000);
await p.screenshot({path:`${OUT}/shot2.png`});
console.log('stats', await p.evaluate(()=>[sTime.textContent, sR.textContent, sTick.textContent].join(' ')));
// rebuild params: count + platform
await p.evaluate(()=>{ const r=[...document.querySelectorAll('.row')].find(r=>r.textContent.startsWith('Metronomes')); const i=r.querySelector('input'); i.value=9; i.dispatchEvent(new Event('input')); });
await p.evaluate(()=>{ const s=[...document.querySelectorAll('select')].find(s=>s.querySelector('option[value=fixed]')); s.value='fixed'; s.dispatchEvent(new Event('change')); });
await p.waitForTimeout(2000);
await p.screenshot({path:`${OUT}/shot3.png`});
console.log('errors', errs);
await b.close();
