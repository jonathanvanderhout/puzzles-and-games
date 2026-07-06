// Extract named top-level declarations from a source file into a new module.
// Moves each function/const/let/class declaration (plus its contiguous leading
// // comment block), auto-prefixes `export`, removes it from the source, and
// writes the collected declarations to the output file. Import lines are added
// by hand afterwards. Wiring statements (foo.onclick = …) aren't named decls and
// are moved separately.
//
// usage: node _extract.mjs <srcFile> <name1,name2,…> <outFile>
import { parseAst } from 'rollup/parseAst';
import { readFileSync, writeFileSync } from 'node:fs';

const [srcFile, namesCsv, outFile] = process.argv.slice(2);
const names = new Set(namesCsv.split(',').map(s => s.trim()).filter(Boolean));
const src = readFileSync(srcFile, 'utf8');
const lines = src.split('\n');
const ast = parseAst(src, {});
const lineOf = off => src.slice(0, off).split('\n').length;   // 1-based

// which top-level statements match a requested name?
const targets = [];
for (const node of ast.body) {
  let hit = null;
  if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id && names.has(node.id.name)) hit = node.id.name;
  else if (node.type === 'VariableDeclaration') {
    for (const d of node.declarations) if (d.id.type === 'Identifier' && names.has(d.id.name)) { hit = d.id.name; break; }
  }
  if (hit) targets.push({ node, name: hit });
}

const found = new Set(targets.map(t => t.name));
const missing = [...names].filter(n => !found.has(n));
if (missing.length) { console.error('NOT FOUND as top-level decls: ' + missing.join(', ')); process.exit(2); }

// compute line ranges (1-based, inclusive), extending up over leading // comments
const remove = new Set();
const blocks = [];
for (const { node } of targets) {
  let startLine = lineOf(node.start);
  const endLine = lineOf(node.end);
  while (startLine > 1) {
    const prev = lines[startLine - 2].trim();          // line above (0-based idx = startLine-2)
    if (prev.startsWith('//')) startLine--; else break;
  }
  blocks.push({ startLine, endLine });
  for (let l = startLine; l <= endLine; l++) remove.add(l);
}
blocks.sort((a, b) => a.startLine - b.startLine);

// build the extracted text (auto-export each declaration's first code line)
const chunks = [];
for (const b of blocks) {
  const seg = lines.slice(b.startLine - 1, b.endLine).slice();
  for (let i = 0; i < seg.length; i++) {
    const t = seg[i].trimStart();
    if (/^(async function |function |const |let |class )/.test(t)) {
      seg[i] = seg[i].replace(/^(\s*)/, '$1export ');
      break;                        // only the declaration's own first line
    }
  }
  chunks.push(seg.join('\n'));
}

writeFileSync(outFile, chunks.join('\n\n') + '\n');

// rewrite source without the removed lines
const kept = lines.filter((_, i) => !remove.has(i + 1));
writeFileSync(srcFile, kept.join('\n'));

console.log(`extracted ${targets.length} decls → ${outFile}`);
console.log('  ' + [...found].join(', '));
