// QB64 symbol scanner. Plain JavaScript, no dependencies, no VS Code API,
// so it can be tested with `node test/parser.test.js`.
'use strict';

// Kinds of symbols the scanner records.
const KIND = {
  SUB: 'sub', FUNCTION: 'function', TYPE: 'type', FIELD: 'field',
  CONST: 'const', VARIABLE: 'variable', LABEL: 'label'
};

// Words that may be followed by ":" at the start of a line without being labels.
const NOT_LABELS = new Set([
  'beep', 'case', 'cls', 'do', 'else', 'end', 'endif', 'loop', 'next', 'randomize',
  'resume', 'return', 'stop', 'system', 'wend', 'exit', 'continue', 'run', 'chain'
]);

// Strip a QB64 type suffix ($, %, &, !, #, ~%, %%, &&, ##, `, $10, `8 ...)
// and lower-case, so that `Score%` and `SCORE` compare equal.
function normalize(name) {
  return name.replace(/[$%&!#~`][$%&!#~`\d]*$/, '').toLowerCase();
}

// Split a line into its code part and drop the comment (' or REM).
// Returns the code with string contents kept, so columns stay the same.
function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inString = !inString;
    else if (!inString && c === "'") return line.slice(0, i);
  }
  return line;
}

// Split code into statements at ":" outside strings. Each item keeps its column.
function splitStatements(code) {
  const out = [];
  let inString = false, start = 0;
  for (let i = 0; i <= code.length; i++) {
    const c = code[i];
    if (c === '"') inString = !inString;
    if (i === code.length || (c === ':' && !inString)) {
      const raw = code.slice(start, i);
      const lead = raw.length - raw.trimStart().length;
      const text = raw.trim();
      if (text) out.push({ text, col: start + lead });
      start = i + 1;
    }
  }
  return out;
}

// Split at top-level commas (not inside parentheses or strings).
function splitCommas(text) {
  const out = [];
  let depth = 0, inString = false, start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '"') inString = !inString;
    else if (!inString && c === '(') depth++;
    else if (!inString && c === ')') depth--;
    if (i === text.length || (c === ',' && depth === 0 && !inString)) {
      out.push({ text: text.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  return out;
}

const IDENT = "[A-Za-z_][A-Za-z0-9_.]*[$%&!#~`]*\\d*";

// Scan one source text. Returns { symbols, includes }.
// Each symbol: { name, key, kind, line, col, scope, container }
//   key:       normalized name used for lookups
//   scope:     normalized SUB/FUNCTION name for locals, null for module level
//   container: TYPE name for fields
function scan(text) {
  const symbols = [];
  const includes = [];
  const lines = text.split(/\r?\n/);
  let scope = null;      // current SUB/FUNCTION
  let inType = null;     // current TYPE
  let inLibrary = false; // inside DECLARE LIBRARY ... END DECLARE

  const add = (name, kind, line, col, extra) => {
    const key = normalize(name);
    if (!key) return null;
    const sym = Object.assign({ name, key, kind, line, col, scope, container: null }, extra || {});
    symbols.push(sym);
    return sym;
  };

  for (let ln = 0; ln < lines.length; ln++) {
    const rawLine = lines[ln];

    // $INCLUDE metacommand, written as a comment: '$INCLUDE: 'file.bi' or REM $INCLUDE: 'file.bi'
    const inc = /^\s*(?:'|REM\b)?\s*\$INCLUDE\s*:\s*'([^']+)'/i.exec(rawLine);
    if (inc) { includes.push(inc[1].trim()); continue; }

    let code = stripComment(rawLine);

    // Line continuation with a trailing " _": join with following lines.
    while (/\s_\s*$/.test(code) && ln + 1 < lines.length) {
      code = code.replace(/_\s*$/, ' ') + stripComment(lines[ln + 1]);
      // Keep line numbers of the first line; only the definition line matters.
      lines[ln + 1] = '';
    }

    // Labels: a line number, or an identifier followed by ":" at the start of the line.
    let m = /^(\s*)(\d+)\b/.exec(code);
    if (m) {
      add(m[2], KIND.LABEL, ln, m[1].length);
      code = ' '.repeat(m[0].length) + code.slice(m[0].length);
    } else if ((m = /^(\s*)([A-Za-z][A-Za-z0-9_.]*)\s*:(?!=)/.exec(code)) && !NOT_LABELS.has(m[2].toLowerCase())) {
      add(m[2], KIND.LABEL, ln, m[1].length);
      code = ' '.repeat(m[0].length) + code.slice(m[0].length);
    }

    for (const st of splitStatements(code)) {
      const s = st.text;
      const colOf = (name, from) => {
        const i = rawLine.indexOf(name, st.col + (from || 0));
        return i >= 0 ? i : st.col;
      };

      if (/^DECLARE\s+(?:(?:DYNAMIC|CUSTOMTYPE|STATIC)\s+)?LIBRARY\b/i.test(s)) { inLibrary = true; continue; }
      if (/^END\s+DECLARE\b/i.test(s)) { inLibrary = false; continue; }
      if (/^DECLARE\s+(SUB|FUNCTION)\b/i.test(s)) continue; // forward declaration, not a definition

      if ((m = new RegExp('^(SUB|FUNCTION)\\s+(' + IDENT + ')', 'i').exec(s))) {
        const kind = m[1].toUpperCase() === 'SUB' ? KIND.SUB : KIND.FUNCTION;
        const saved = scope;
        scope = null;
        add(m[2], kind, ln, colOf(m[2], m[1].length));
        if (inLibrary) { scope = saved; continue; }
        scope = normalize(m[2]);
        // Parameters are locals of this SUB/FUNCTION.
        const p = /\((.*)\)/.exec(s);
        if (p) {
          const pstart = s.indexOf('(') + 1;
          for (const part of splitCommas(p[1])) {
            const pm = new RegExp('^\\s*(?:BYVAL\\s+|BYREF\\s+)?(' + IDENT + ')', 'i').exec(part.text);
            if (pm) add(pm[1], KIND.VARIABLE, ln, colOf(pm[1], pstart + part.offset));
          }
        }
        continue;
      }
      if (/^END\s+(SUB|FUNCTION)\b/i.test(s)) { scope = null; continue; }

      if ((m = /^TYPE\s+([A-Za-z_][A-Za-z0-9_.]*)\s*$/i.exec(s))) {
        add(m[1], KIND.TYPE, ln, colOf(m[1], 4));
        inType = m[1];
        continue;
      }
      if (/^END\s+TYPE\b/i.test(s)) { inType = null; continue; }
      if (inType) {
        // "name AS type"  or  "AS type name1, name2"
        if ((m = new RegExp('^(' + IDENT + ')\\s+AS\\s', 'i').exec(s))) {
          add(m[1], KIND.FIELD, ln, colOf(m[1]), { container: inType });
        } else if (/^AS\s/i.test(s)) {
          addDimList(s.slice(2), true, (n, off) => add(n, KIND.FIELD, ln, colOf(n, 2 + off), { container: inType }));
        }
        continue;
      }

      if ((m = /^CONST\s+/i.exec(s))) {
        for (const part of splitCommas(s.slice(m[0].length))) {
          const cm = new RegExp('^\\s*(' + IDENT + ')\\s*=', 'i').exec(part.text);
          if (cm) add(cm[1], KIND.CONST, ln, colOf(cm[1], m[0].length + part.offset));
        }
        continue;
      }

      // DIM, REDIM, STATIC, COMMON. A bare SHARED inside a SUB only refers to globals.
      if ((m = /^(DIM|REDIM|STATIC|COMMON)\s+((?:_PRESERVE\s+|SHARED\s+|\/\w*\/\s*)*)/i.exec(s))) {
        const shared = /SHARED/i.test(m[2]) || m[1].toUpperCase() === 'COMMON';
        const savedScope = scope;
        if (shared) scope = null;
        const rest = s.slice(m[0].length);
        addDimList(rest, /^AS\s/i.test(rest),
          (n, off) => add(n, KIND.VARIABLE, ln, colOf(n, m[0].length + off)));
        scope = savedScope;
        continue;
      }
    }
  }
  return { symbols, includes };
}

// Parse a declaration list. In the "AS type a, b(10)" form (typeFirst), the
// first item is "type a" and the name is its last word.
function addDimList(list, typeFirst, cb) {
  const body = typeFirst ? list.replace(/^\s*AS\s+/i, (x) => ' '.repeat(x.length)) : list;
  const parts = splitCommas(body);
  parts.forEach((part, i) => {
    let t = part.text.replace(/\(.*$/, '');      // drop array bounds
    if (!typeFirst) t = t.replace(/\s+AS\s.*$/i, ''); // drop "AS type"
    let name;
    if (typeFirst && i === 0) {
      const words = t.trim().split(/\s+/);
      name = words[words.length - 1];
    } else {
      name = t.trim().split(/\s+/)[0];
    }
    if (name && new RegExp('^' + IDENT + '$').test(name)) {
      cb(name, part.offset + part.text.indexOf(name));
    }
  });
}

module.exports = { scan, normalize, KIND };
