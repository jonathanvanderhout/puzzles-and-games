// Em-dash remover. Replaces the em-dashes across the repo (prose, code comments,
// docs, UI copy) with ordinary punctuation, choosing per occurrence from its
// context rather than substituting one character everywhere:
//
//   LABEL   "Levels — hand-built puzzles"        → colon   (short label, then its gloss)
//   PAREN   "the peg — the wooden one — snaps"   → commas  (a dash pair around an aside)
//   JOIN    "it latches — so the tongue holds"   → comma   (clause opening with a connective)
//   PLAIN   anything else                        → comma
//   GLYPH   '—' as a value (empty-cell markers)  → left alone
//
// Usage:
//   node _dedash.mjs                 # report every occurrence + its proposed rewrite
//   node _dedash.mjs --apply         # write the rewrites
//   node _dedash.mjs --rule=LABEL    # report/apply only one rule (repeatable)
//   node _dedash.mjs path/to/file …  # limit to specific files
//
// The report is the point: the heuristics below are good, not perfect, so read
// the LABEL/PLAIN lines before trusting them. Re-running is safe (idempotent —
// once a dash is gone there is nothing left to match).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const DASH = '—';
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ONLY_RULES = args.filter(a => a.startsWith('--rule=')).map(a => a.slice(7).toUpperCase());
const FILE_ARGS = args.filter(a => !a.startsWith('--'));

// binary / generated / vendored files never carry prose worth rewriting
const SKIP = /\.(png|jpg|jpeg|gif|webp|ico|svg|woff2?|ttf|mp3|wav|webm|db|lock)$/i;
const SKIP_PATH = /(^|\/)(node_modules|dist|package-lock\.json)(\/|$)/;

// A clause that opens with one of these is a continuation of the sentence, so the
// dash was doing a comma's job. (Kept deliberately small: these are the words that
// CANNOT start a fresh sentence-as-gloss, which is what the colon rule wants.)
const CONNECTIVES = new Set([
  'so', 'but', 'and', 'or', 'nor', 'yet', 'because', 'since', 'though', 'although',
  'which', 'who', 'whose', 'that', 'then', 'while', 'whereas', 'unless', 'until',
  'if', 'once', 'as', 'not', 'never', 'even', 'plus', 'minus', 'with', 'without',
  'including', 'i.e.', 'e.g.', 'ie', 'eg',
]);

// Markup/comment scaffolding that sits in front of the actual sentence. Stripping
// it is what lets "// offline — game still plays" read as a label.
const PREFIX = /^(?:\s*(?:\/\/+|\/\*+|\*+|#+|<!--|-{1,2}|\*|\d+\.|>)\s*)+/;
// inline markup that wraps a label: **bold**, `code`, <b>tags</b>, quotes
const MARKUP = /[*`_"'<>\[\]{}()]/g;
// a line that starts its own block (list item, heading, tag, new statement) is
// never a continuation of the line above it
const BLOCK = /^\s*(?:(?:\/\/+|\/\*+|\*+|#+|<!--)\s*)?(?:[-*]\s|\d+\.\s|#|<)/;
// a comment that starts on this line starts a new thought, whatever sat above it
const OPENS_COMMENT = /^\s*(?:\/\/|\/\*|<!--|#)/;

const files = (FILE_ARGS.length ? FILE_ARGS : gitFiles())
  .filter(f => !SKIP.test(f) && !SKIP_PATH.test(f));

function gitFiles() {
  return execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

// ---------------------------------------------------------------- classify
// Everything the rules need about one dash: the sentence fragment to its left
// (comment markers and markup stripped) and the words that follow it. A dash at
// end-of-line belongs to the next line's text, so the lookahead crosses lines.
function context(lines, li, col) {
  const line = lines[li];
  const before = line.slice(0, col);
  let after = line.slice(col + 1);
  if (!after.trim()) {                       // wrapped: the clause continues below
    const next = lines[li + 1] || '';
    after = next.replace(PREFIX, '');
  }
  // Left side: the sentence so far. Prose wraps, so this has to climb back through
  // continuation lines — otherwise a dash near the top of a wrapped line sees only
  // a couple of words and every one of them looks like a run-in label.
  let run = before;
  for (let k = li - 1; k >= 0 && li - k <= 3; k--) {
    const prev = lines[k];
    const body = prev.replace(PREFIX, '').trim();
    if (!body) break;                                  // blank line: new paragraph
    if (/[.!?]$/.test(body)) break;                    // previous sentence ended
    if (BLOCK.test(lines[k + 1])) break;               // this line opens a new block
    if (OPENS_COMMENT.test(lines[k + 1])) break;       // ...or opens its own comment
    if (/[;{}>]\s*$|\*\/\s*$/.test(prev)) break;       // previous line is code/markup
    run = body + ' ' + run;
  }
  const sentence = run.split(/(?<=[.!?;:])\s+/).pop() || run;
  const left = sentence.replace(PREFIX, '').replace(MARKUP, '').trim();
  const right = after.replace(/^\s*(?:<br\s*\/?>)?\s*/, '');
  const rightWord = (right.match(/^[\w.'’]+/) || [''])[0].toLowerCase();
  return { left, right, rightWord, wrapped: !line.slice(col + 1).trim() };
}

function classify(lines, li, col, dashesOnLine) {
  const line = lines[li];
  // a dash that IS the value ('—', "—", >—<) is a glyph — an empty-cell marker in
  // the UI, not punctuation. Quotes must hug it: `x` — `y` is still prose.
  if (/['"`>]$/.test(line.slice(0, col)) && /^['"`<]/.test(line.slice(col + 1))) return 'GLYPH';

  const { left, rightWord } = context(lines, li, col);

  // a matched pair on one line brackets an aside; commas do the same job
  if (dashesOnLine === 2) return 'PAREN';

  // a short, verb-free run-in title followed by its explanation reads as a colon
  const words = left.split(/\s+/).filter(Boolean);
  const isLabel = words.length > 0 && words.length <= 5 &&
                  !/[,;:]$/.test(left) &&
                  // one prose colon per line, whichever side of the dash it sits
                  // on ("exit: round burrow door — shared with…" must not gain a
                  // second). A colon with no space after it is code, not prose:
                  // `hint:'…'`, `--c-bg:#0a1a2a`, `9:16`.
                  !/:\s/.test(line.slice(0, col).replace(PREFIX, '')) &&
                  !/:/.test(line.slice(col + 1)) &&
                  !CONNECTIVES.has(rightWord) &&
                  !/^(is|are|was|were|has|have|does|do|will|can|must|should)$/i.test(words[words.length - 1]);
  if (isLabel) return 'LABEL';

  if (CONNECTIVES.has(rightWord)) return 'JOIN';
  return 'PLAIN';
}

// ---------------------------------------------------------------- rewrite
// Punctuation attaches to the word before it, so a spaced dash collapses to
// "<punct> " and a wrapped one to "<punct>" with the line break left intact.
const PUNCT = { LABEL: ':', PAREN: ',', JOIN: ',', PLAIN: ',' };

// Returns the replacement for line `li`, and for the line above it when the dash
// opened a line (wrapped prose): there the punctuation belongs to the end of the
// previous line, not to the front of this one.
function rewrite(lines, li, col, rule) {
  const line = lines[li];
  const raw = line.slice(0, col);
  const after = line.slice(col + 1).replace(/^\s+/, '');
  const punct = PUNCT[rule];
  const hasPunct = s => /[,;:.!?]$/.test(s.replace(/\s+$/, ''));

  if (!raw.replace(PREFIX, '').trim() && li > 0) {   // dash opens the line
    const prev = lines[li - 1];
    return {
      prev: prev.replace(/\s+$/, '') + (hasPunct(prev) ? '' : punct),
      line: raw.replace(/\s+$/, ' ') + after,
    };
  }
  const before = raw.replace(/\s+$/, '');
  const p = hasPunct(before) ? '' : punct;           // never double up: "…, — so"
  return { line: after ? before + p + ' ' + after : before + p };
}

// ---------------------------------------------------------------- run
const counts = { LABEL: 0, PAREN: 0, JOIN: 0, PLAIN: 0, GLYPH: 0 };
let changedFiles = 0;

for (const file of files) {
  let src;
  try { src = readFileSync(file, 'utf8'); } catch { continue; }
  if (!src.includes(DASH)) continue;

  const lines = src.split('\n');
  let touched = false;

  for (let li = 0; li < lines.length; li++) {
    // right-to-left so an earlier rewrite can't shift a later column on the line
    const cols = [...lines[li]].reduce((a, ch, i) => (ch === DASH ? [...a, i] : a), []);
    if (!cols.length) continue;
    const onLine = cols.length;
    for (const col of cols.reverse()) {
      const rule = classify(lines, li, col, onLine);
      counts[rule]++;
      if (rule === 'GLYPH') { report(file, li, lines[li], null, rule); continue; }
      if (ONLY_RULES.length && !ONLY_RULES.includes(rule)) continue;
      const out = rewrite(lines, li, col, rule);
      report(file, li, lines[li], out.line, rule);
      if (out.prev !== undefined) {
        report(file, li - 1, lines[li - 1], out.prev, rule + '/cont');
        lines[li - 1] = out.prev;
      }
      lines[li] = out.line;
      touched = true;
    }
  }

  if (touched && APPLY) { writeFileSync(file, lines.join('\n')); changedFiles++; }
}

function report(file, li, before, after, rule) {
  if (ONLY_RULES.length && !ONLY_RULES.includes(rule.split("/")[0])) return;
  console.log(`${file}:${li + 1}  [${rule}]`);
  console.log(`  - ${before.trim()}`);
  if (after !== null) console.log(`  + ${after.trim()}`);
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log('\n' + '-'.repeat(60));
console.log(Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('  ·  ') + `  ·  total ${total}`);
console.log(APPLY ? `applied to ${changedFiles} files`
                  : 'dry run — re-run with --apply to write (GLYPH is never rewritten)');
