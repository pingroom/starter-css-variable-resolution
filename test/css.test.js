import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCssInput, resolveCss, LIMITS, hash } from '../src/css.js';
import { validateInput, cssPlan, requestFor, previewInput } from '../src/model.js';
import { parseStrictJson } from '../src/json.js';
import { CONFIG, id } from '../src/mock.js';
const token = value => ({ type: 'token', value });
const ref = (name, fallback = null) => ({ type: 'var', name, fallback });
const declaration = (name, value) => ({ name, value });
const fixture = (declarations = [], value = [ref('--a')]) => ({ snapshotId: 'sample', title: 'Theme export', context: 'Identify the retained environment.',
  environments: [{ id: 'day', label: 'Day', reference: 'Export revision one', declarations }], consumers: [{ id: 'main', label: 'Main token sequence', value }] });
const calc = (declarations, value) => resolveCss(fixture(declarations, value), 'day');
const consumer = result => result.consumers[0];

test('literal tokens keep boundaries, whitespace and order; source is untouched', () => {
  const input = fixture([declaration('--a', [token('20'), token('px'), token(' '), token('red')])]);
  const before = structuredClone(input), result = resolveCss(input, 'day');
  assert.deepEqual(consumer(result).tokens, ['20', 'px', ' ', 'red']);
  assert.deepEqual(result.resolutionBundle, [{ id: 'main', tokens: ['20', 'px', ' ', 'red'] }]);
  assert.deepEqual(input, before); assert.equal(result.browserVerified, false); assert.equal(result.propertyGrammarChecked, false);
});
test('missing without fallback invalidates whole value and retains the complete dependency path', () => {
  const result = calc([declaration('--a', [token('prefix'), ref('--b')]), declaration('--b', [ref('--missing')])]);
  assert.equal(result.status, 'invalid'); assert.equal(result.resolutionBundle, null);
  assert.equal(consumer(result).tokens, null); assert.deepEqual(consumer(result).diagnostic, { code: 'missing', path: ['consumer:main', '--a', '--b', '--missing'] });
  assert.ok(result.dependencies.some(edge => edge.from === '--b' && edge.to === '--missing' && !edge.declared));
});
test('missing fallback distinguishes null, empty and literal tokens', () => {
  assert.equal(consumer(calc([], [ref('--absent')])).status, 'invalid');
  assert.deepEqual(consumer(calc([], [ref('--absent', [])])).tokens, []);
  assert.deepEqual(consumer(calc([], [token('before'), ref('--absent', ['red', ' ']), token('after')])).tokens, ['before', 'red', ' ', 'after']);
});
test('empty declared value is valid; case-sensitive names remain separate', () => {
  const result = calc([declaration('--a', []), declaration('--A', [token('UPPER')])], [ref('--a', ['not-used']), ref('--A')]);
  assert.deepEqual(consumer(result).tokens, ['UPPER']); assert.deepEqual(consumer(result).fallbacks, []);
});
test('self-cycle invalidates its declaration even when it has an empty fallback; outside fallback recovers', () => {
  const result = calc([declaration('--a', [ref('--a', [])])], [ref('--a', ['fallback'])]);
  assert.deepEqual(result.cycleGroups, [['--a']]); assert.deepEqual(result.declarations[0].diagnostic.path, ['--a', '--a']);
  assert.deepEqual(consumer(result).tokens, ['fallback']); assert.equal(result.status, 'resolved'); assert.equal(result.invalidDeclarationCount, 1);
});
test('every SCC member is invalid; noncyclic dependents can use fallbacks', () => {
  const result = calc([declaration('--a', [ref('--b', ['a-fallback'])]), declaration('--b', [ref('--c')]), declaration('--c', [ref('--a')]), declaration('--safe', [ref('--a', ['safe'])])], [ref('--safe')]);
  assert.deepEqual(result.cycleGroups, [['--a', '--b', '--c']]); assert.equal(result.invalidDeclarationCount, 3); assert.deepEqual(consumer(result).tokens, ['safe']);
  for (const entry of result.declarations.filter(d => d.status === 'invalid')) {
    assert.equal(entry.diagnostic.path[0], entry.name); assert.equal(entry.diagnostic.path.at(-1), entry.name);
    for (let i = 1; i < entry.diagnostic.path.length; i++) assert.ok(result.dependencies.some(e => e.from === entry.diagnostic.path[i-1] && e.to === entry.diagnostic.path[i]));
  }
});
test('references are in the static graph even after an earlier missing reference', () => {
  const result = calc([declaration('--a', [ref('--missing'), ref('--b')]), declaration('--b', [ref('--a')])]);
  assert.deepEqual(result.cycleGroups, [['--a', '--b']]); assert.equal(consumer(result).diagnostic.code, 'cycle');
});
test('unrelated invalid declarations are diagnosed without suppressing a valid consumer bundle', () => {
  const result = calc([declaration('--bad', [ref('--missing')])], []);
  assert.equal(result.status, 'resolved'); assert.equal(result.invalidDeclarationCount, 1); assert.deepEqual(result.resolutionBundle[0].tokens, []);
});
test('64-token expansion succeeds; 128-token expansion is refused and cannot use fallback', () => {
  const declarations = [declaration('--x0', [token('x')])];
  for (let i = 1; i <= 7; i++) declarations.push(declaration(`--x${i}`, [ref(`--x${i-1}`), ref(`--x${i-1}`)]));
  const exact = calc(declarations.slice(0,7), [ref('--x6')]); assert.equal(consumer(exact).tokens.length, 64);
  const limited = calc(declarations, [ref('--x7', ['not-used'])]);
  assert.equal(limited.status, 'limited'); assert.equal(consumer(limited).status, 'limited'); assert.equal(limited.resolutionBundle, null);
  assert.deepEqual(consumer(limited).diagnostic.path, ['consumer:main', '--x7']); assert.equal(consumer(limited).diagnostic.maxTokens, 64);
  assert.equal(consumer(limited).tokens, null);
});
test('canonical declaration/environment/consumer order does not change hash; token order does', () => {
  const input = fixture([declaration('--b', [token('b')]), declaration('--a', [token('a')])], [ref('--a'), ref('--b')]);
  const canonical = validateCssInput(input); input.environments[0].declarations.reverse();
  assert.equal(hash(validateCssInput(input)), hash(canonical)); input.consumers[0].value.reverse(); assert.notEqual(hash(validateCssInput(input)), hash(canonical));
});
test('known selection completes diagnostic analysis, while missing and Unknown withhold it', () => {
  const input = fixture(); assert.equal(cssPlan(input, 'day').status, 'complete'); assert.equal(cssPlan(input, 'day').analysis.status, 'invalid');
  assert.deepEqual(cssPlan(input, null), { status: 'incomplete', analysis: null }); assert.deepEqual(cssPlan(input, 'unknown'), { status: 'unknown', analysis: null });
  assert.throws(() => cssPlan(input, 'other')); assert.throws(() => resolveCss(input, 'other'));
});
test('question contains environment references and hashes, never token/consumer bodies', () => {
  const input = fixture([declaration('--a', [token('PRIVATE_LITERAL')])]); input.consumers[0].label = 'PRIVATE_CONSUMER';
  const request = requestFor(input, CONFIG, 'environment', id(1));
  assert.equal(request.responder_scope, 'direct'); assert.equal(request.options.at(-1).value, 'unknown'); assert.ok(request.prompt.includes('Export revision one'));
  assert.ok(!JSON.stringify(request).includes('PRIVATE_')); assert.equal(request.data.input_hash, hash(validateInput(input)));
  assert.deepEqual(previewInput(input, CONFIG).source, validateInput(input));
});
test('malformed shapes, unsupported names, nested fallback references and oversize values fail closed', () => {
  for (const mutate of [
    x => { x.extra = true; }, x => { x.environments = []; }, x => { x.environments = Array(4).fill(x.environments[0]); },
    x => { x.environments[0].declarations = [declaration('--a', []), declaration('--a', [])]; },
    x => { x.environments[0].id = 'day\n'; }, x => { x.environments[0].label = 'Unknown'; },
    x => { x.environments[0].declarations = [declaration('--é', [])]; }, x => { x.environments[0].declarations = [declaration('--a\n', [])]; },
    x => { x.consumers[0].value = [{ type: 'var', name: '--a' }]; },
    x => { x.consumers[0].value = [ref('--a', [ref('--b')])]; }, x => { x.consumers[0].value = [token('x'.repeat(49))]; },
    x => { x.consumers[0].value = [token('\ud800')]; }, x => { x.consumers[0].value = [token('\u0000')]; },
    x => { x.consumers[0].value = [token('\u202e')]; }, x => { x.consumers[0].value = Array(17).fill(token('x')); },
    x => { x.consumers[0].value = [ref('--a', Array(17).fill('x'))]; }, x => { x.consumers[0].value = []; x.consumers[0].value.length=2; },
    x => { Object.defineProperty(x, 'title', { get() { throw Error('getter must never run'); }, enumerable:true }); },
    x => { x.environments[0].declarations = Array.from({length:17},(_,i)=>declaration(`--x${i}`,[])); },
  ]) { const input = fixture(); mutate(input); assert.throws(() => validateCssInput(input)); }
});
test('strict JSON rejects duplicate keys, rounded numbers, invalid Unicode and excess depth', () => {
  for (const raw of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '9007199254740993', '-0', '1.0', '1e0', '"\\ud800"', '['.repeat(26)+'0'+']'.repeat(26)]) assert.throws(() => parseStrictJson(raw));
  assert.equal(parseStrictJson('1'), 1);
});
test('bounded maximum graph/consumer output stays within the private export limit', () => {
  const declarations = Array.from({length:16},(_,i)=>declaration(`--x${i}`, [ref(`--x${(i+1)%16}`)]));
  const input = fixture(declarations); input.consumers = Array.from({length:8},(_,i)=>({id:`c${i}`,label:'Consumer',value:Array.from({length:16},(_,j)=>ref(`--x${j}`,Array(16).fill('x'.repeat(20))))}));
  const result = resolveCss(input,'day'); assert.equal(result.status,'limited'); assert.ok(Buffer.byteLength(JSON.stringify(result,null,2))<512*1024);
  assert.equal(result.cycleGroups[0].length,16); assert.equal(LIMITS.expandedTokens,64);
});
test('otherwise valid metadata and token arrays cannot exceed the 64 KiB input cap', () => {
  const input = fixture([]); input.consumers = Array.from({length:8},(_,i)=>({id:`c${i}`,label:'Consumer',value:Array.from({length:16},()=>ref('--missing',Array(16).fill('x'.repeat(48))))}));
  assert.throws(()=>validateCssInput(input),/64 KiB/);
});
