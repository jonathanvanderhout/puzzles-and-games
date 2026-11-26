// Runs the tests: node tests/run.mjs [sim|ui|all] (default all)
//   sim: physics checks in Node, no browser
//   ui:  browser tests (Playwright + your installed Chrome) against a dev
//        server this script starts on a free port
// A test fails if it exits non-zero or prints a line starting with FAIL.
// Screenshots go to test-output/.
import { spawn } from 'child_process';
import { createServer } from 'vite';
import { fileURLToPath } from 'url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SIM = ['sim', 'scale', 'stops', 'break', 'tip'];
const UI = ['ui', 'shell', 'explain', 'inspect', 'more', 'tablet', 'drag', 'egg'];
const which = process.argv[2] || 'all';
if(!['sim', 'ui', 'all'].includes(which)){ console.error('usage: node tests/run.mjs [sim|ui|all]'); process.exit(2); }

function run(name, env){
  return new Promise(res => {
    const t0 = Date.now(), out = [];
    const ch = spawn(process.execPath, [`tests/${name}.mjs`], {cwd: ROOT, env: {...process.env, ...env}});
    ch.stdout.on('data', d => out.push(String(d))); ch.stderr.on('data', d => out.push(String(d)));
    ch.on('close', code => {
      const text = out.join(''), fails = text.split('\n').filter(l => l.startsWith('FAIL'));
      const ok = code === 0 && fails.length === 0;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(8)} ${((Date.now() - t0)/1000).toFixed(0).padStart(3)} s`);
      if(!ok) console.log(text.split('\n').map(l => '     ' + l).join('\n'));
      res(ok);
    });
  });
}

const results = [];
if(which !== 'ui') for(const t of SIM) results.push(await run(t, {}));
if(which !== 'sim'){
  const server = await createServer({root: ROOT, logLevel: 'silent', server: {port: 5300, strictPort: false, hmr: false}});
  await server.listen();
  const port = server.config.server.port;
  // the actual port, if 5300 was taken
  const url = server.resolvedUrls?.local?.[0], actual = url ? new URL(url).port : port;
  for(const t of UI) results.push(await run(t, {PORT: actual}));
  await server.close();
}
const failed = results.filter(r => !r).length;
console.log(failed ? `\n${failed} of ${results.length} failed` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
