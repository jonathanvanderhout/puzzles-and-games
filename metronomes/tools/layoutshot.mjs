// Text layout in awkward layouts: tall rack at sync, and a narrow window.
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome'}); const errs = [];
async function shot(name, vw, vh, setup){
  const ctx = await b.newContext({viewport:{width:vw, height:vh}, colorScheme:'dark'});
  const p = await ctx.newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
  p.set=(label,v)=>p.evaluate(([label,v])=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith(label)); const i=f.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); },[label,v]);
  await setup(p);
  await p.screenshot({path:`${OUT}/${name}.png`}); await ctx.close();
}
const waitSync = async p => { await p.set('Speed', 6); for(let i=0;i<80;i++){ if(parseFloat(await p.evaluate(()=>sR.textContent)) > 0.97) break; await p.waitForTimeout(300); } await p.set('Speed', 1); await p.waitForTimeout(1800); };
await shot('lay-rack', 1600, 900, async p => { await p.set('Per row', 12); await p.set('Rows', 8); await waitSync(p); });
await shot('lay-narrow', 1000, 760, async p => { await p.set('Per row', 9); await waitSync(p); });
console.log('errors', errs); await b.close();
