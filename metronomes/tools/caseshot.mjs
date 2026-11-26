// Close-up of one case: node tools/caseshot.mjs <tag> [port]
import pw from 'playwright';
import { OUT } from '../tests/out.mjs';
const tag = process.argv[2] || 'case', port = process.argv[3] || process.env.PORT || 5192;
const b = await pw.chromium.launch({channel:'chrome'});
const p = await (await b.newContext({viewport:{width:1600, height:900}, deviceScaleFactor:2, colorScheme:'dark'})).newPage();
await p.goto(`http://localhost:${port}/`); await p.click('#startBtn').catch(()=>{});
await p.evaluate(()=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith('Per row')); const i=f.querySelector('input'); i.value=1; i.dispatchEvent(new Event('input')); });
await p.waitForTimeout(1500);
const box = await p.evaluate(()=>{ const c=document.querySelector('canvas').getBoundingClientRect(); return {x:c.x,y:c.y,w:c.width,h:c.height}; });
const CLIP = process.argv[4]==="tight" ? {x:box.x+box.w*0.42, y:box.y+box.h*0.45, width:box.w*0.12, height:box.h*0.14} : {x:box.x+box.w*0.3, y:box.y+box.h*0.15, width:box.w*0.4, height:box.h*0.55};
await p.screenshot({path:`${OUT}/${tag}.png`, clip:CLIP});
await b.close();
