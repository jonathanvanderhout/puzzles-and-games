// 12x12 in the browser at 1x and 3x: achieved speed, CPU badge, frame time
import pw from 'playwright';
const {chromium} = pw;
const b = await chromium.launch({channel:'chrome'});
const p = await b.newPage({viewport:{width:1400, height:900}});
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
const set=(label,v)=>p.evaluate(([label,v])=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith(label)); const i=f.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); },[label,v]);
await set('Per row',12); await set('Rows',12);
for(const speed of [1, 3, 6]){
  await set('Speed', speed); await p.waitForTimeout(3000);
  const s1 = await p.evaluate(()=>parseFloat(sTime.textContent)); 
  const f = await p.evaluate(()=>new Promise(r=>{ let n=0; const t0=performance.now(); const f=()=>{ if(++n<120) requestAnimationFrame(f); else r((performance.now()-t0)/120); }; requestAnimationFrame(f); }));
  const s2 = await p.evaluate(()=>parseFloat(sTime.textContent));
  const badge = await p.evaluate(()=>document.getElementById('cpuBadge').style.display !== 'none');
  console.log(`speed ${speed}x: achieved ${((s2-s1)/(f*120/1000)).toFixed(2)}x, frame ${f.toFixed(1)} ms, CPU badge ${badge ? 'SHOWN' : 'hidden'}`);
}
await b.close();
