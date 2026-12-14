// npm run check: every official level is valid, clean and beatable.
//
// For each level in levels/schedule.json: normalize it, print its checks (the
// same ones the editor shows), and run the solver headlessly. Exits non-zero
// if any level is missing, has an error, wasn't solved or wins with no input,
// so it can gate a deploy.
//
// A level can carry a proof: levels/proofs/<slug>.json holds a winning run
// (written by the editor when you beat the level in a test and then save it
// to the schedule). A proof that still wins is enough; the solver only runs
// for levels without one (or whose proof no longer wins). Long levels need a
// proof, because the solver gives up after 25 s of play.
//
// The "effort" column is a rough difficulty hint for ordering the schedule:
// how many runs the solver tried before it found one (higher = harder to find
// a way through), and how many times its run changes keys.
//
//   npm run check               all levels
//   npm run check -- slow-roll  only levels whose slug contains "slow-roll"
//   NOTES=1 npm run check       also print notes
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import R from '@dimforge/rapier2d-compat';
import { normalize, lint } from '../src/level.js';
import { solve, trivialWins } from '../src/solver.js';
import { runInputs, unrle } from '../src/sim.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'levels');
const sched = JSON.parse(fs.readFileSync(path.join(dir, 'schedule.json'), 'utf8'));
const only = process.argv[2];
await R.init();

let bad = 0;
const listed = new Set(sched.levels);
if (listed.size !== sched.levels.length) { console.log('FAIL  schedule.json lists a level twice'); bad++; }
for (const f of fs.readdirSync(dir))
  if (f.endsWith('.json') && f !== 'schedule.json' && !listed.has(f.slice(0, -5)))
    console.log(`note  ${f} is not in schedule.json (it won't be released)`);

const day = (i) => new Date(Date.parse(sched.start + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10);
for (const [i, slug] of sched.levels.entries()) {
  if (only && !slug.includes(only)) continue;
  const file = path.join(dir, slug + '.json');
  if (!fs.existsSync(file)) { console.log(`FAIL  ${slug}: no file levels/${slug}.json`); bad++; continue; }
  const lvl = normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
  const issues = lint(lvl);
  const proofFile = path.join(dir, 'proofs', slug + '.json');
  let res = null;
  if (fs.existsSync(proofFile)) {
    const t0 = Date.now();
    const inputs = unrle(JSON.parse(fs.readFileSync(proofFile, 'utf8')).inputs);
    if (runInputs(R, lvl, inputs).status === 'won') res = { found: true, proof: true, inputs, explored: 0, trivial: trivialWins(R, lvl), ms: Date.now() - t0 };
    else issues.push({ sev: 'warn', msg: 'Its proof run no longer wins (the level changed?). Beat it in a test and save it again.' });
  }
  res ??= solve(R, lvl, { budgetMs: 60000 });
  if (res.trivial.includes('idle')) issues.push({ sev: 'error', msg: 'Wins without any input: the ball just rolls in.' });
  else if (res.trivial.length) issues.push({ sev: 'warn', msg: `Wins by simply ${res.trivial.join(' or ')}.` });
  const ok = res.found && !issues.some((x) => x.sev === 'error');
  if (!ok) bad++;
  let changes = 0;
  if (res.found) for (let k = 1; k < res.inputs.length; k++) if (res.inputs[k] !== res.inputs[k - 1]) changes++;
  const found = res.proof ? `proof run, ${(res.inputs.length / 60).toFixed(1)} s, ${String(changes).padStart(2)} key changes`
    : res.found ? `effort ${String(res.explored).padStart(6)} runs, ${String(changes).padStart(2)} key changes` : `NOT SOLVED (${res.reason})`;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  #${String(i + 1).padStart(2)} ${day(i)} ${slug.padEnd(18)} ${found}  [${(res.ms / 1000).toFixed(1)} s]`);
  for (const x of issues) if (x.sev !== 'note' || process.env.NOTES) console.log(`        ${x.sev}: ${x.msg}`);
}
console.log(bad ? `\n${bad} level(s) need attention.` : '\nAll levels pass.');
process.exit(bad ? 1 : 0);
