// Start card, experiments, shared links, About, phone layout. node tests/shell.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from './out.mjs';
const port = process.argv[2] || process.env.PORT || 5192, url = `http://localhost:${port}/`;
const b = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
const errs = []; const check = (n, ok, x='') => console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
{ const p = await (await b.newContext({viewport:{width:1600, height:900}})).newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(url); await p.waitForTimeout(1500);
  check('waits behind the start card', await p.evaluate(()=>sTime.textContent) === '0 s' && await p.isVisible('#start'));
  await p.screenshot({path:`${OUT}/shell-start.png`});
  await p.click('#startBtn'); await p.waitForTimeout(1500);
  check('Start runs it, sound on', !(await p.isVisible('#start')) && parseFloat(await p.evaluate(()=>sTime.textContent)) > 0, await p.textContent('#soundBtn'));
  await p.click('text=Bolt the board down'); await p.waitForTimeout(800);
  check('experiment sets its values', await p.evaluate(()=>[...document.querySelectorAll('.option.selected')].some(b=>b.textContent==='Fixed to table')));
  check('experiment link in the URL', (await p.evaluate(()=>location.hash)).includes('platform=fixed'), await p.evaluate(()=>location.hash));
  await p.screenshot({path:`${OUT}/shell-preset.png`});
  await p.click('#aboutBtn'); await p.waitForTimeout(300);
  check('How it works opens', await p.isVisible('#about'));
  await p.keyboard.press('Escape'); }
{ const p = await (await b.newContext({viewport:{width:1600, height:900}})).newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(url + '#cols=12&rows=12&gravity=1.62&s=5'); await p.waitForTimeout(1200); await p.click('#startBtn'); await p.waitForTimeout(1200);
  check('a shared link opens its setup', await p.evaluate(()=>sTick.textContent) === '144/144',
        await p.evaluate(()=>[...document.querySelectorAll('.field')].filter(f=>/^(Per row|Rows|Gravity)/.test(f.querySelector('.field-label')?.textContent)).map(f=>f.querySelector('.val').textContent).join(' ')));
}
{ const ctx = await b.newContext({viewport:{width:390, height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2});
  const p = await ctx.newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(url); await p.waitForTimeout(1200);
  await p.screenshot({path:`${OUT}/shell-phone-start.png`});
  await p.tap('#startBtn'); await p.waitForTimeout(1500);
  const vis = await p.evaluate(()=>['#bar','#panel','#mbar'].map(s=>getComputedStyle(document.querySelector(s)).display));
  check('phone: no bar or panel, just four buttons', vis[0]==='none' && vis[1]==='none' && vis[2]!=='none', JSON.stringify(vis));
  await p.tap('#mNext'); await p.waitForTimeout(2500);
  await p.screenshot({path:`${OUT}/shell-phone.png`});
  await p.tap('#mNext'); await p.waitForTimeout(400);
  // (fresh visit opens on Classic five, so two taps = the third experiment)
  check('phone: Next experiment cycles', (await p.evaluate(()=>location.hash)).includes('tempoSpread=5'), await p.evaluate(()=>location.hash));
}
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
