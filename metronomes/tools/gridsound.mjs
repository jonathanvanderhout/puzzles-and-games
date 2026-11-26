// 12x12 in the browser with sound on: how many sounds per second does the
// audio graph actually get, early (scattered) vs late (locked)?
import pw from 'playwright';
const {chromium} = pw;
const b = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
const p = await b.newPage({viewport:{width:1400, height:900}});
const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.addInitScript(()=>{ window.__starts=0; const st=AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start=function(...a){ window.__starts++; return st.apply(this,a); }; });
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
await p.mouse.click(400,300);
const set=(label,v)=>p.evaluate(([label,v])=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith(label)); const i=f.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); },[label,v]);
await set('Per row',12); await set('Rows',12); await p.mouse.click(400,300);
const rate = async () => { const a=await p.evaluate(()=>__starts); await p.waitForTimeout(3000); return ((await p.evaluate(()=>__starts))-a)/3; };
console.log('early: sounds/s', (await rate()).toFixed(0), 'r', await p.textContent('#sR'));
await p.waitForTimeout(60000);
console.log('sizes', await p.evaluate(()=>__tickStats.sizes.slice(-40).join(' ')));
console.log('after 60 s: sounds/s', (await rate()).toFixed(1), 'r', await p.textContent('#sR'), 'time', await p.textContent('#sTime'));
console.log('errors', errs);
await b.close();
