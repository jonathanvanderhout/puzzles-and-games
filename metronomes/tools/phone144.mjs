// The 144 preset on phones: node tools/phone144.mjs [port]
import pw from 'playwright';
import { OUT } from '../tests/out.mjs';
const port = process.argv[2] || process.env.PORT || 5192;
const b = await pw.chromium.launch({channel:'chrome'});
for(const [name, w, h] of [['portrait', 390, 844], ['small', 360, 640], ['landscape', 844, 390]]){
  for(const theme of ['dark', 'light']){
    const ctx = await b.newContext({viewport:{width:w, height:h}, deviceScaleFactor:3, isMobile:true, hasTouch:true, colorScheme:theme});
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.goto(`http://localhost:${port}/#cols=12&rows=12`);
    if(name === 'portrait' && theme === 'dark') await p.screenshot({path:`${OUT}/ph-${name}-card.png`});
    await p.click('#startBtn');
    // phone bar's Next until the 144 preset
    // (loaded from a share link: same as the 144 preset)
    await p.waitForTimeout(2500);
    await p.screenshot({path:`${OUT}/ph-${name}-${theme}.png`});
    if(theme === 'dark'){ await p.waitForTimeout(20000); await p.screenshot({path:`${OUT}/ph-${name}-${theme}-late.png`}); }
    const info = await p.evaluate(() => ({hash: location.hash, perf: window.__perf, mbar: getComputedStyle(document.getElementById('mbar')).display}));
    console.log(name, theme, info.hash, `step ${info.perf.step.toFixed(1)} draw ${info.perf.draw.toFixed(1)}`, 'mbar', info.mbar, errs);
    await ctx.close();
  }
}
await b.close();
