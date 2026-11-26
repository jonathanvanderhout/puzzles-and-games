// Art review screenshots: node tools/artshot.mjs <tag> [port]
//   <tag>-early.png (5, random start), <tag>-late.png (after locking),
//   <tag>-light.png, <tag>-rack.png (12x12)
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const tag = process.argv[2] || 'art', port = process.argv[3] || process.env.PORT || 5192;
const b = await chromium.launch({channel:'chrome'});
const errs = [];
async function page(theme){
  const ctx = await b.newContext({viewport:{width:1600, height:900}, colorScheme:theme});
  const p = await ctx.newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(`http://localhost:${port}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
  p.set = (label,v)=>p.evaluate(([label,v])=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith(label)); const i=f.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); },[label,v]);
  return p;
}
const p = await page('dark');
await p.waitForTimeout(2500); await p.screenshot({path:`${OUT}/${tag}-early.png`});
await p.set('Speed', 8); await p.waitForTimeout(9000); await p.set('Speed', 1); await p.waitForTimeout(1500);
await p.screenshot({path:`${OUT}/${tag}-late.png`});
console.log('late r', await p.textContent('#sR'), 't', await p.textContent('#sTime'));
const l = await page('light'); await l.waitForTimeout(2500); await l.screenshot({path:`${OUT}/${tag}-light.png`});
const r = await page('dark'); await r.set('Per row', 12); await r.set('Rows', 12); await r.waitForTimeout(2500);
await r.screenshot({path:`${OUT}/${tag}-rack.png`});
console.log('errors', errs);
await b.close();
