// QB64 language support: go to definition and document outline.
// Plain JavaScript that runs in VS Code's extension host. No build step, no npm dependencies.
'use strict';

const vscode = require('vscode');
const { scan, normalize, KIND } = require('./parser');

const LANG = 'qb64';
const GLOB = '**/*.{bas,bi,bm,inc,BAS,BI,BM,INC,Bas,Bi,Bm}';
const WORD = /\d+|[A-Za-z_][A-Za-z0-9_.]*[$%&!#~`]*\d*/;

// uri string -> { stamp, symbols, includes }
const cache = new Map();

async function readUri(uri) {
  const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (open) return { text: open.getText(), stamp: 'v' + open.version };
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    const stamp = 'm' + stat.mtime + ':' + stat.size;
    const hit = cache.get(uri.toString());
    if (hit && hit.stamp === stamp) return { stamp };
    const bytes = await vscode.workspace.fs.readFile(uri);
    return { text: new TextDecoder('utf-8').decode(bytes), stamp };
  } catch (e) {
    return null; // missing include, unreadable file
  }
}

async function indexOf(uri) {
  const key = uri.toString();
  const r = await readUri(uri);
  if (!r) return null;
  const hit = cache.get(key);
  if (hit && hit.stamp === r.stamp) return hit;
  const entry = Object.assign({ stamp: r.stamp, uri }, scan(r.text));
  cache.set(key, entry);
  return entry;
}

// Resolve an $INCLUDE path: relative to the including file, then to the workspace folder.
async function resolveInclude(fromUri, rel) {
  const candidates = [vscode.Uri.joinPath(fromUri, '..', rel)];
  const folder = vscode.workspace.getWorkspaceFolder(fromUri);
  if (folder) candidates.push(vscode.Uri.joinPath(folder.uri, rel));
  for (const c of candidates) {
    try { await vscode.workspace.fs.stat(c); return c; } catch (e) { /* try next */ }
  }
  return null;
}

// Files that matter for a document: the document itself, every file that
// includes it (directly or not), and everything those files include.
// With wide=false, only the document and what it includes are scanned (fast).
async function relatedFiles(docUri, wide) {
  const all = new Map();
  const load = async (uri) => {
    const k = uri.toString();
    if (all.has(k)) return all.get(k);
    const entry = await indexOf(uri);
    const node = { uri, entry, includes: [] };
    all.set(k, node);
    if (entry) {
      for (const rel of entry.includes) {
        const target = await resolveInclude(uri, rel);
        if (target) node.includes.push(target.toString());
      }
    }
    return node;
  };

  await load(docUri);
  if (wide && vscode.workspace.workspaceFolders) {
    const files = await vscode.workspace.findFiles(GLOB, '**/node_modules/**', 2000);
    for (const f of files) await load(f);
  }
  // Load included files that are outside the workspace too.
  for (let changed = true; changed;) {
    changed = false;
    for (const node of [...all.values()]) {
      for (const k of node.includes) {
        if (!all.has(k)) { await load(vscode.Uri.parse(k)); changed = true; }
      }
    }
  }

  // Roots: files that include docUri, transitively.
  const reaches = (from, target, seen = new Set()) => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    const n = all.get(from);
    return !!n && n.includes.some((k) => reaches(k, target, seen));
  };
  const target = docUri.toString();
  const roots = [...all.keys()].filter((k) => reaches(k, target));

  const result = new Set();
  const walk = (k) => {
    if (result.has(k)) return;
    result.add(k);
    const n = all.get(k);
    if (n) n.includes.forEach(walk);
  };
  roots.forEach(walk);
  return [...result].map((k) => all.get(k)).filter((n) => n && n.entry);
}

// Which SUB/FUNCTION contains a line, according to the scanned symbols.
function scopeAt(document, line) {
  let scope = null;
  for (let i = 0; i <= line; i++) {
    const t = document.lineAt(i).text;
    let m = /^\s*(?:SUB|FUNCTION)\s+([A-Za-z_][A-Za-z0-9_.]*[$%&!#~`]*\d*)/i.exec(t);
    if (m && !/^\s*DECLARE\b/i.test(t)) scope = normalize(m[1]);
    else if (/^\s*END\s+(?:SUB|FUNCTION)\b/i.test(t)) scope = null;
  }
  return scope;
}

function toLocation(node, sym) {
  return new vscode.Location(node.uri, new vscode.Position(sym.line, sym.col));
}

async function provideDefinition(document, position) {
  const range = document.getWordRangeAtPosition(position, WORD);
  if (!range) return null;
  const word = document.getText(range);
  const before = document.lineAt(position.line).text.slice(0, range.start.character);
  const wantType = /\bAS\s+$/i.test(before);
  const isNumber = /^\d+$/.test(word);

  // For "a.b.c", work out which part the cursor is on.
  const parts = word.split('.');
  let offset = position.character - range.start.character, partIndex = 0;
  for (let acc = 0; partIndex < parts.length - 1 && acc + parts[partIndex].length < offset; partIndex++) {
    acc += parts[partIndex].length + 1;
  }

  const here = document.uri.toString();
  const scope = scopeAt(document, position.line);
  let files = await relatedFiles(document.uri, false);
  const r = lookup();
  if (r && r.length) return r;
  // Not found in this file or its includes: also look in files that include this one.
  files = await relatedFiles(document.uri, true);
  return lookup();

  function search(key, kinds) {
    const local = [], global = [];
    for (const node of files) {
      for (const s of node.entry.symbols) {
        if (s.key !== key) continue;
        if (kinds && !kinds.includes(s.kind)) continue;
        if (s.scope === null) global.push(toLocation(node, s));
        else if (s.scope === scope && node.uri.toString() === here) local.push(toLocation(node, s));
      }
    }
    return local.length ? local : global;
  }

  function lookup() {
    if (isNumber) return search(word, [KIND.LABEL]);
    if (wantType) {
      const r = search(normalize(word), [KIND.TYPE]);
      if (r.length) return r;
    }
    if (parts.length > 1) {
      // QB64 allows dots in plain names, so try the whole word first.
      const whole = search(normalize(word), null);
      if (whole.length) return whole;
      if (partIndex > 0) return search(normalize(parts[partIndex]), [KIND.FIELD]);
      return search(normalize(parts[0]), null);
    }
    return search(normalize(word), null);
  }
}

const SYMBOL_KIND = {
  [KIND.SUB]: vscode.SymbolKind.Method,
  [KIND.FUNCTION]: vscode.SymbolKind.Function,
  [KIND.TYPE]: vscode.SymbolKind.Struct,
  [KIND.FIELD]: vscode.SymbolKind.Field,
  [KIND.CONST]: vscode.SymbolKind.Constant,
  [KIND.VARIABLE]: vscode.SymbolKind.Variable,
  [KIND.LABEL]: vscode.SymbolKind.Key
};

// Outline: SUBs and FUNCTIONs with their locals, TYPEs with their fields,
// and module-level CONSTs, variables and labels.
function provideDocumentSymbols(document) {
  const { symbols } = scan(document.getText());
  const last = document.lineCount - 1;
  const top = [], blocks = new Map(), types = new Map();

  const mk = (s, endLine) => {
    const start = new vscode.Position(s.line, s.col);
    const end = endLine === undefined ? document.lineAt(s.line).range.end : document.lineAt(endLine).range.end;
    const selEnd = start.translate(0, s.name.length);
    const sel = new vscode.Range(start, selEnd.isAfter(end) ? end : selEnd);
    return new vscode.DocumentSymbol(s.name, '', SYMBOL_KIND[s.kind], new vscode.Range(start, end), sel);
  };
  const endOf = (s, re) => {
    for (let i = s.line + 1; i <= last; i++) if (re.test(document.lineAt(i).text)) return i;
    return s.line;
  };

  for (const s of symbols) {
    if (s.kind === KIND.SUB || s.kind === KIND.FUNCTION) {
      const ds = mk(s, endOf(s, /^\s*END\s+(SUB|FUNCTION)\b/i));
      top.push(ds);
      if (!blocks.has(s.key)) blocks.set(s.key, ds);
    } else if (s.kind === KIND.TYPE) {
      const ds = mk(s, endOf(s, /^\s*END\s+TYPE\b/i));
      top.push(ds);
      types.set(s.name, ds);
    } else if (s.kind === KIND.FIELD) {
      const parent = types.get(s.container);
      const ds = mk(s);
      if (parent && parent.range.contains(ds.range)) parent.children.push(ds); else top.push(ds);
    } else if (s.scope !== null && blocks.has(s.scope)) {
      const parent = blocks.get(s.scope);
      const ds = mk(s);
      if (parent.range.contains(ds.range)) parent.children.push(ds); else top.push(ds);
    } else {
      top.push(mk(s));
    }
  }
  return top;
}

function activate(context) {
  const selector = { language: LANG };
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, { provideDefinition }),
    vscode.languages.registerDocumentSymbolProvider(selector, { provideDocumentSymbols }),
    vscode.workspace.onDidDeleteFiles((e) => e.files.forEach((f) => cache.delete(f.toString())))
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
