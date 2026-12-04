import { createHash } from 'node:crypto';
import { assertJson } from './json.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) => record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const dense = value => Array.isArray(value) && Array.from({ length: value.length }, (_, i) => Object.hasOwn(value, i)).every(Boolean);
const line = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value.isWellFormed() && value.trim() === value && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
const identifier = (value, max) => typeof value === 'string' && /^[a-z][a-z0-9_-]*$(?![\s\S])/.test(value) && value.length <= max && !['unknown', 'constructor', 'prototype', '__proto__'].includes(value);
const name = value => typeof value === 'string' && /^--[A-Za-z_][A-Za-z0-9_-]{0,29}$(?![\s\S])/.test(value);
const token = value => typeof value === 'string' && value.length > 0 && value.length <= 48 && value.isWellFormed() && !/[\x00-\x08\x0b\x0e-\x1f\x7f\p{Cf}]/u.test(value);
const canonical = value => Array.isArray(value) ? value.map(canonical) : record(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export const LIMITS = Object.freeze({ environments: 3, declarations: 16, consumers: 8, nodesPerValue: 16, fallbackTokens: 16, tokenUnits: 48, expandedTokens: 64, inputBytes: 65536, analysisBytes: 524288 });
export const POLICY = Object.freeze({ name: 'css-variable-token-subset-2022-v1', limits: LIMITS,
  reference: 'CSS Variables Level 1 Candidate Recommendation Snapshot, 16 June 2022, sections 2.3 and 3',
  scope: 'one post-cascade declaration environment; ASCII case-sensitive names; explicit token and var nodes; literal-token-only fallbacks',
  cycles: 'every declared property in a directed reference cycle is invalid before substitution, even when its var node has a fallback',
  fallback: 'null means absent; an array including [] is a literal fallback; invalid or missing references may use it; expansion limits never use fallbacks',
  output: 'opaque upstream token spellings are preserved as separate array entries; no CSS string serialization or token validation',
  excluded: 'CSS parsing, cascade, inheritance, registered properties, CSS-wide keywords, animation taint, nested fallback references, arbitrary substitution functions and consuming-property grammar',
  currentDraft: 'The October 2026 editor draft delegates substitution/cycles to CSS Values; this bounded implementation is not a full current CSS engine.' });
export const POLICY_HASH = hash(POLICY);
function validateValue(raw) {
  if (!dense(raw) || raw.length > LIMITS.nodesPerValue) throw new Error('A value must contain zero to sixteen token or var nodes.');
  return raw.map(node => {
    if (node?.type === 'token' && keys(node, ['type', 'value']) && token(node.value)) return { type: 'token', value: node.value };
    if (node?.type === 'var' && keys(node, ['type', 'name', 'fallback']) && name(node.name)
      && (node.fallback === null || dense(node.fallback) && node.fallback.length <= LIMITS.fallbackTokens && node.fallback.every(token))) return { type: 'var', name: node.name, fallback: node.fallback === null ? null : [...node.fallback] };
    throw new Error('Use token/value or var/name/fallback nodes; fallbacks contain literal token strings only.');
  });
}
export function validateCssInput(raw) {
  assertJson(raw);
  if (!keys(raw, ['snapshotId', 'title', 'context', 'environments', 'consumers']) || !identifier(raw.snapshotId, 40) || !line(raw.title, 40) || !line(raw.context, 80)
    || !dense(raw.environments) || raw.environments.length < 1 || raw.environments.length > LIMITS.environments
    || !dense(raw.consumers) || raw.consumers.length < 1 || raw.consumers.length > LIMITS.consumers) throw new Error('Supply snapshot metadata, one to three environments and one to eight consumers.');
  const envIds = new Set(), envLabels = new Set();
  const environments = raw.environments.map(env => {
    if (!keys(env, ['id', 'label', 'reference', 'declarations']) || !identifier(env.id, 12) || envIds.has(env.id) || !line(env.label, 24)
      || env.label.toLowerCase() === 'unknown' || envLabels.has(env.label.toLowerCase()) || !line(env.reference, 40)
      || !dense(env.declarations) || env.declarations.length > LIMITS.declarations) throw new Error('Invalid environment metadata or declaration list.');
    envIds.add(env.id); envLabels.add(env.label.toLowerCase()); const names = new Set();
    const declarations = env.declarations.map(declaration => {
      if (!keys(declaration, ['name', 'value']) || !name(declaration.name) || names.has(declaration.name)) throw new Error('Declaration names must be unique supported ASCII custom-property names.');
      names.add(declaration.name); return { name: declaration.name, value: validateValue(declaration.value) };
    }).sort((a, b) => compare(a.name, b.name));
    return { id: env.id, label: env.label, reference: env.reference, declarations };
  }).sort((a, b) => compare(a.id, b.id));
  const consumerIds = new Set();
  const consumers = raw.consumers.map(consumer => {
    if (!keys(consumer, ['id', 'label', 'value']) || !identifier(consumer.id, 24) || consumerIds.has(consumer.id) || !line(consumer.label, 60)) throw new Error('Consumers require unique IDs and labels.');
    consumerIds.add(consumer.id); return { id: consumer.id, label: consumer.label, value: validateValue(consumer.value) };
  }).sort((a, b) => compare(a.id, b.id));
  const input = { snapshotId: raw.snapshotId, title: raw.title, context: raw.context, environments, consumers };
  if (Buffer.byteLength(JSON.stringify(input)) > LIMITS.inputBytes) throw new Error('CSS input exceeds 64 KiB.');
  return input;
}
export function resolveCss(raw, environmentId) {
  const input = validateCssInput(raw), environment = input.environments.find(env => env.id === environmentId);
  if (!environment) throw new Error('Select a documented declaration environment.');
  const declarations = new Map(environment.declarations.map(item => [item.name, item.value]));
  const graph = new Map([...declarations].map(([key, value]) => [key, [...new Set(value.filter(node => node.type === 'var').map(node => node.name))].sort(compare)]));
  // Small bounded graph: reachability identifies SCC membership without recursive token expansion.
  const reachable = start => {
    const seen = new Set(), pending = [...graph.get(start)];
    while (pending.length) { const next = pending.pop(); if (seen.has(next)) continue; seen.add(next); if (graph.has(next)) pending.push(...graph.get(next)); }
    return seen;
  };
  const reach = new Map([...graph.keys()].map(key => [key, reachable(key)])), cycles = [], cyclic = new Map();
  for (const key of graph.keys()) if (reach.get(key).has(key) && !cyclic.has(key)) {
    const group = [...graph.keys()].filter(other => reach.get(key).has(other) && reach.get(other).has(key)).sort(compare);
    cycles.push(group); for (const member of group) cyclic.set(member, group);
  }
  const cyclePath = start => {
    const allowed = new Set(cyclic.get(start));
    const walk = (current, path) => {
      for (const next of graph.get(current)) {
        if (next === start) return [...path, start];
        if (allowed.has(next) && !path.includes(next)) { const found = walk(next, [...path, next]); if (found) return found; }
      }
      return null;
    };
    return walk(start, [start]);
  };
  const memo = new Map();
  const invalid = (code, path, extra = {}) => ({ status: 'invalid', tokens: null, fallbacks: [], diagnostic: { code, path, ...extra } });
  function resolveVariable(variable) {
    if (!declarations.has(variable)) return invalid('missing', [variable]);
    if (memo.has(variable)) return memo.get(variable);
    const result = cyclic.has(variable) ? invalid('cycle', cyclePath(variable), { cycleMembers: cyclic.get(variable) }) : resolveValue(declarations.get(variable), variable);
    memo.set(variable, result); return result;
  }
  function resolveValue(nodes, owner) {
    const tokens = [], fallbacks = [];
    for (const [at, node] of nodes.entries()) {
      let added;
      if (node.type === 'token') added = [node.value];
      else {
        const target = resolveVariable(node.name);
        if (target.status === 'limited') return { status: 'limited', tokens: null, fallbacks, diagnostic: { ...target.diagnostic, path: [owner, ...target.diagnostic.path] } };
        if (target.status === 'resolved') added = target.tokens;
        else if (node.fallback !== null) {
          added = node.fallback;
          fallbacks.push({ at, name: node.name, cause: { ...target.diagnostic, path: [owner, ...target.diagnostic.path] } });
        } else return { ...target, fallbacks, diagnostic: { ...target.diagnostic, path: [owner, ...target.diagnostic.path] } };
      }
      if (tokens.length + added.length > LIMITS.expandedTokens) return { status: 'limited', tokens: null, fallbacks, diagnostic: { code: 'expansion_limit', path: [owner], at, maxTokens: LIMITS.expandedTokens } };
      tokens.push(...added);
    }
    return { status: 'resolved', tokens, fallbacks, diagnostic: null };
  }
  const resolvedDeclarations = [...declarations.keys()].map(variable => ({ name: variable, ...resolveVariable(variable) }));
  const consumers = input.consumers.map(consumer => ({ id: consumer.id, label: consumer.label, ...resolveValue(consumer.value, `consumer:${consumer.id}`) }));
  const limited = [...resolvedDeclarations, ...consumers].some(item => item.status === 'limited');
  const status = limited ? 'limited' : consumers.some(item => item.status === 'invalid') ? 'invalid' : 'resolved';
  const analysis = { status, environment: { id: environment.id, label: environment.label, reference: environment.reference },
    declarations: resolvedDeclarations, consumers, cycleGroups: cycles,
    dependencies: [...graph].flatMap(([from, targets]) => targets.map(to => ({ from, to, declared: declarations.has(to) }))),
    invalidDeclarationCount: resolvedDeclarations.filter(item => item.status === 'invalid').length,
    resolutionBundle: status === 'resolved' ? consumers.map(({ id, tokens }) => ({ id, tokens })) : null,
    sourceHash: hash(input), environmentHash: hash(environment), policyHash: POLICY_HASH,
    browserVerified: false, propertyGrammarChecked: false, stylesheetWritten: false };
  if (Buffer.byteLength(JSON.stringify(analysis)) > LIMITS.analysisBytes) throw new Error('Analysis exceeds its explicit output bound.');
  return analysis;
}
