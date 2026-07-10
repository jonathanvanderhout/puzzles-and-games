// Unresolved-reference checker: parse a module and report identifiers used as
// references that are neither imported, declared somewhere in the module, nor a
// known global. Catches the one error a Vite build silently ignores — a
// forgotten import after moving a function out of main.js.
//
// Scope handling is deliberately module-wide (any declaration anywhere satisfies
// a reference): imprecise, but it never produces a false PASS for "forgot to
// import X" (X is declared nowhere → flagged), which is exactly what we guard.
import { parseAst } from 'rollup/parseAst';
import { readFileSync } from 'node:fs';

const GLOBALS = new Set([
  // JS builtins
  'Math','JSON','Object','Array','Number','String','Boolean','Symbol','Map','Set',
  'WeakMap','WeakSet','Promise','Date','RegExp','Error','Infinity','NaN','undefined',
  'parseInt','parseFloat','isNaN','isFinite','encodeURIComponent','decodeURIComponent',
  'Int8Array','Uint8Array','Float32Array','Float64Array','ArrayBuffer','Proxy','Reflect',
  'globalThis','structuredClone','console',
  // browser / DOM
  'window','document','navigator','location','history','localStorage','sessionStorage',
  'requestAnimationFrame','cancelAnimationFrame','setTimeout','clearTimeout','setInterval',
  'clearInterval','performance','fetch','AudioContext','webkitAudioContext','Image',
  'HTMLElement','CustomEvent','Event','FormData','URL','URLSearchParams','getComputedStyle',
  'Blob','File','MediaRecorder','VideoEncoder','AudioEncoder','VideoFrame','AudioData',
  'OfflineAudioContext',
]);

const FILE = process.argv[2];
const src = readFileSync(FILE, 'utf8');
const ast = parseAst(src, {});
const lineOf = off => src.slice(0, off).split('\n').length;

const declared = new Set();
const imported = new Set();
const refs = [];   // {name, start}

function patternIds(node) {
  if (!node) return;
  switch (node.type) {
    case 'Identifier': declared.add(node.name); break;
    case 'ObjectPattern': for (const p of node.properties) patternIds(p.type === 'RestElement' ? p.argument : p.value); break;
    case 'ArrayPattern': for (const e of node.elements) patternIds(e); break;
    case 'AssignmentPattern': patternIds(node.left); break;
    case 'RestElement': patternIds(node.argument); break;
  }
}

function role(node, parent, key) {
  if (!parent) return 'ref';
  switch (parent.type) {
    case 'MemberExpression': return (key === 'property' && !parent.computed) ? 'skip' : 'ref';
    case 'Property':
      if (parent.computed) return 'ref';
      if (parent.shorthand) return 'ref';        // value position of {x}
      return key === 'key' ? 'skip' : 'ref';
    case 'VariableDeclarator': return key === 'id' ? 'skip' : 'ref';
    case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression':
      return (key === 'id' || key === 'params') ? 'skip' : 'ref';
    case 'CatchClause': return key === 'param' ? 'skip' : 'ref';
    case 'ClassDeclaration': case 'ClassExpression': return key === 'id' ? 'skip' : 'ref';
    case 'LabeledStatement': case 'BreakStatement': case 'ContinueStatement':
      return key === 'label' ? 'skip' : 'ref';
    case 'MethodDefinition': case 'PropertyDefinition':
      return (key === 'key' && !parent.computed) ? 'skip' : 'ref';
    default: return 'ref';
  }
}

function walk(node, parent, key) {
  if (!node || typeof node.type !== 'string') return;
  switch (node.type) {
    case 'ImportDeclaration':
      for (const s of node.specifiers) imported.add(s.local.name);
      return;
    case 'FunctionDeclaration': case 'FunctionExpression':
      if (node.id) declared.add(node.id.name);
      for (const p of node.params) patternIds(p);
      break;
    case 'ArrowFunctionExpression':
      for (const p of node.params) patternIds(p);
      break;
    case 'ClassDeclaration': case 'ClassExpression':
      if (node.id) declared.add(node.id.name);
      break;
    case 'VariableDeclarator': patternIds(node.id); break;
    case 'CatchClause': if (node.param) patternIds(node.param); break;
    case 'Identifier':
      if (role(node, parent, key) === 'ref') refs.push({ name: node.name, start: node.start });
      return;
  }
  for (const k in node) {
    if (k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') walk(c, node, k); }
    else if (v && typeof v.type === 'string') walk(v, node, k);
  }
}
walk(ast, null, null);

const unresolved = refs.filter(r => !declared.has(r.name) && !imported.has(r.name) && !GLOBALS.has(r.name));
// collapse to unique names with first line
const byName = new Map();
for (const r of unresolved) if (!byName.has(r.name)) byName.set(r.name, lineOf(r.start));

if (byName.size) {
  console.log(`UNRESOLVED in ${FILE} (${byName.size}):`);
  for (const [n, ln] of [...byName].sort()) console.log(`  • ${n}  (first at line ${ln})`);
  process.exit(1);
} else {
  console.log(`OK ${FILE} — all references resolved (imports + declarations + globals).`);
}
