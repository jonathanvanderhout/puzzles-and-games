// Screenshots in both themes: node tools/themeshot.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome'});
const errs=[];
for(const theme of ['dark','light']){
  const ctx = await b.newContext({viewport:{width:1400, height:900}, colorScheme: theme});
  const p = await ctx.newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`);
  await p.evaluate(()=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith('Speed')); const i=f.querySelector('input'); i.value=6; i.dispatchEvent(new Event('input')); });
  await p.waitForTimeout(8000);
  await p.screenshot({path:`${OUT}/theme-${theme}.png`});
  await ctx.close();
}
console.log('errors', errs);
await b.close();
