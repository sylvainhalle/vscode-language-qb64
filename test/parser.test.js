// Run with: node test/parser.test.js
'use strict';
const assert = require('assert');
const { scan, normalize } = require('../parser');

const src = [
  "'$INCLUDE: 'lib/util.bi'",
  "REM $INCLUDE: 'other.bm'",
  "DECLARE SUB DrawIt (x%)",
  "CONST MAXP = 10, Title$ = \"Hi: there\"",
  "DIM SHARED score AS LONG, names$(1 TO 5)",
  "DIM AS _UNSIGNED LONG count1, count2",
  "REDIM _PRESERVE SHARED arr(10) AS INTEGER",
  "TYPE Player",
  "  pname AS STRING * 10",
  "  AS SINGLE px, py",
  "END TYPE",
  "DIM p AS Player",
  "CLS: PRINT \"x\" ' comment: DIM fake",
  "start:",
  "10 PRINT \"ten\"",
  "GOTO start",
  "DECLARE LIBRARY",
  "  FUNCTION ext_fn& (BYVAL a AS LONG)",
  "END DECLARE",
  "SUB DrawIt (x%, BYVAL y AS INTEGER)",
  "  STATIC calls AS INTEGER",
  "  DIM local1 AS DOUBLE: DIM local2",
  "  SHARED score",
  "inner: PRINT x%",
  "END SUB",
  "FUNCTION Twice# (v#)",
  "  Twice# = v# * 2",
  "END FUNCTION",
  "DIM after AS INTEGER, _",
  "    cont AS INTEGER",
].join('\n');

const { symbols, includes } = scan(src);
const find = (k) => symbols.filter((s) => s.key === k);
const one = (k) => { const r = find(k); assert.strictEqual(r.length, 1, k + ': ' + JSON.stringify(r)); return r[0]; };

assert.deepStrictEqual(includes, ['lib/util.bi', 'other.bm']);
assert.strictEqual(normalize('Title$'), 'title');
assert.strictEqual(normalize('a$10'), 'a');
assert.strictEqual(normalize('n~%%'), 'n');

assert.strictEqual(one('maxp').kind, 'const');
assert.strictEqual(one('title').line, 3);
assert.strictEqual(one('score').kind, 'variable');
assert.strictEqual(one('score').scope, null);
assert.strictEqual(one('names').kind, 'variable');
assert.ok(one('count1') && one('count2'));
assert.strictEqual(one('arr').scope, null);
assert.strictEqual(one('player').kind, 'type');
assert.strictEqual(one('pname').container, 'Player');
assert.strictEqual(one('px').kind, 'field');
assert.strictEqual(one('py').kind, 'field');
assert.strictEqual(one('p').kind, 'variable');
assert.strictEqual(find('fake').length, 0);
assert.strictEqual(find('cls').length, 0);
assert.strictEqual(one('start').kind, 'label');
assert.strictEqual(one('10').kind, 'label');
assert.strictEqual(one('ext_fn').kind, 'function');
assert.strictEqual(one('ext_fn').scope, null);
assert.strictEqual(find('a').length, 0, 'library params are not recorded');
const d = one('drawit');
assert.strictEqual(d.kind, 'sub');
assert.strictEqual(d.line, 19);
assert.strictEqual(d.col, 4);
assert.strictEqual(one('x').scope, 'drawit');
assert.strictEqual(one('y').scope, 'drawit');
assert.strictEqual(one('calls').scope, 'drawit');
assert.strictEqual(one('local1').scope, 'drawit');
assert.strictEqual(one('local2').scope, 'drawit');
assert.strictEqual(one('inner').scope, 'drawit');
assert.strictEqual(one('twice').kind, 'function');
assert.strictEqual(one('v').scope, 'twice');
assert.strictEqual(one('after').scope, null);
assert.strictEqual(one('cont').line, 28);
assert.strictEqual(one('score').col, 11);

console.log('parser: all tests passed (' + symbols.length + ' symbols)');
