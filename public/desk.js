// The DBJ rules desk: the logic behind desk.html. Pure functions, tested in Node.
//
// 1. Every rule in plain words.
// 2. The impact of a rule change on every possible combination of answers.
// 3. What people need, aggregated from case files and decision records,
//    which hold no names.

import { match, evaluate, nearMisses, NO } from './engine.js';

// ---------- rules in plain words ----------

const optionLabel = (q, v) => q?.options.find((o) => o.value === v)?.label ?? String(v);
const jmd = (n) => 'J$' + Number(n).toLocaleString('en-US');

export function describeCondition(rules, cond) {
  const q = rules.questions.find((x) => x.id === cond.field);
  const name = q ? q.text.replace(/\?$/, '') : cond.field;
  const list = (vals) => vals.map((v) => optionLabel(q, v)).join('; ');
  switch (cond.op) {
    case 'in': return `${name}: one of ${list(cond.value)}`;
    case 'notIn': return `${name}: anything except ${list(cond.value)}`;
    case 'eq': return `${name}: ${optionLabel(q, cond.value)}`;
    case 'has': return `${name}: includes ${optionLabel(q, cond.value)}`;
    case 'lte': return `${name}: up to ${cond.field === 'years' ? cond.value + ' years' : jmd(cond.value)}`;
    case 'gte': return `${name}: at least ${cond.field === 'years' ? cond.value + ' years' : jmd(cond.value)}`;
    default: return `${name}: ${cond.op} ${JSON.stringify(cond.value)}`;
  }
}

// ---------- every possible applicant ----------

// Every combination of answers the questions allow. "documents" only varies
// over the documents some rule actually tests, so the count stays honest and small.
export function allApplicants(rules) {
  const tested = new Set();
  for (const p of rules.programmes) for (const c of p.conditions) if (c.field === 'documents') tested.add(c.value);
  const docSets = [[]];
  for (const d of tested) for (const s of [...docSets]) docSets.push([...s, d]);
  let combos = [{}];
  for (const q of rules.questions) {
    const values = q.type === 'multi' ? docSets : q.options.map((o) => o.value);
    const next = [];
    for (const c of combos) for (const v of values) next.push({ ...c, [q.id]: v });
    combos = next;
  }
  return combos;
}

const opens = (s) => s !== NO;

// What changing one programme does: who it newly reaches, who it now shuts out.
// Examples are distinct on the answers people see (documents aside) and spread
// across the whole range, not just the first ones found.
export function impact(before, after, programmeId, applicants = allApplicants(after), examples = 3) {
  const pb = before.programmes.find((p) => p.id === programmeId);
  const pa = after.programmes.find((p) => p.id === programmeId);
  const result = { total: applicants.length, before: 0, after: 0, opened: 0, closed: 0, openedExamples: [], closedExamples: [] };
  const opened = [];
  const closed = [];
  for (const a of applicants) {
    const was = pb ? opens(evaluate(pb, a).status) : false;
    const now = pa ? opens(evaluate(pa, a).status) : false;
    if (was) result.before++;
    if (now) result.after++;
    if (!was && now) opened.push(a);
    if (was && !now) closed.push(a);
  }
  result.opened = opened.length;
  result.closed = closed.length;
  result.openedExamples = spread(opened, examples);
  result.closedExamples = spread(closed, examples);
  return result;
}

function spread(list, n) {
  const key = (a) => JSON.stringify({ ...a, documents: undefined });
  const distinct = [];
  const seen = new Set();
  for (const a of list) { const k = key(a); if (!seen.has(k)) { seen.add(k); distinct.push(a); } }
  if (distinct.length <= n) return distinct;
  return Array.from({ length: n }, (_, i) => distinct[Math.floor((i * (distinct.length - 1)) / (n - 1 || 1))]);
}

export function describeApplicant(rules, a) {
  return rules.questions
    .filter((q) => q.id !== 'documents')
    .map((q) => optionLabel(q, a[q.id]))
    .join(' · ');
}

// Plain list of what differs between two rules files.
export function diffRules(before, after) {
  const out = [];
  for (const pa of after.programmes) {
    const pb = before.programmes.find((p) => p.id === pa.id);
    if (!pb) { out.push(`${pa.name}: new programme`); continue; }
    pa.conditions.forEach((c, i) => {
      const old = pb.conditions[i];
      if (!old || JSON.stringify(old) !== JSON.stringify(c)) {
        out.push(`${pa.name}: "${old ? describeCondition(before, old) : '(none)'}" → "${describeCondition(after, c)}"`);
      }
    });
    for (const k of ['amount', 'terms', 'route', 'notice', 'what']) {
      if ((pb[k] || '') !== (pa[k] || '')) out.push(`${pa.name}: ${k} changed`);
    }
  }
  for (const pb of before.programmes) if (!after.programmes.some((p) => p.id === pb.id)) out.push(`${pb.name}: removed`);
  return out;
}

// ---------- what people need ----------

const count = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n);
const sorted = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);

// Aggregates from case files and decision records. Both hold no names; this
// keeps counts only, never a single applicant's answers.
export function demandSignals(rules, cases, decisions = []) {
  const needs = new Map();
  const sectors = new Map();
  const reach = new Map(); // programme -> people it fits or might fit
  const shutOut = new Map(); // "programme|rule" -> people who missed on that rule alone
  const nothing = { count: 0 };
  for (const c of cases) {
    const a = c.answers || {};
    count(needs, optionLabel(rules.questions.find((q) => q.id === 'need'), a.need));
    count(sectors, optionLabel(rules.questions.find((q) => q.id === 'sector'), a.sector));
    const results = match(rules, a);
    const good = results.filter((m) => m.status !== NO);
    if (!good.length) nothing.count++;
    for (const m of good) count(reach, m.programme.name);
    // A miss on a programme's purpose rule (a farming loan to a shop) is its
    // scope, not a barrier, so only misses on its other rules count here.
    for (const m of nearMisses(results, rules.nearMissFields)) {
      if (!m.failed[0].purpose) count(shutOut, `${m.programme.name}|${m.failed[0].whyNot || m.failed[0].why}`);
    }
  }
  const outcomes = new Map();
  const failing = new Map();
  const rejected = new Map();
  const overrides = new Map();
  for (const d of decisions) {
    count(outcomes, d.outcome);
    for (const c of d.conditions || []) {
      if (c.final === false) count(failing, `${d.programme?.name}|${c.rule}`);
      if (c.override) count(overrides, `${d.programme?.name}|${c.rule}`);
    }
    for (const doc of d.documents || []) if (doc.state === 'rejected') count(rejected, `${rules.documents[doc.docId]?.name || doc.docId}|${doc.reason || 'no reason'}`);
  }
  const split = (rows) => rows.map(([k, n]) => { const [a, b] = k.split('|'); return { programme: a, rule: b, count: n }; });
  return {
    cases: cases.length,
    decisions: decisions.length,
    nothingFits: nothing.count,
    needs: sorted(needs),
    sectors: sorted(sectors),
    reach: sorted(reach),
    shutOutByOneRule: split(sorted(shutOut)),
    outcomes: sorted(outcomes),
    failingRules: split(sorted(failing)),
    overriddenRules: split(sorted(overrides)),
    rejectedDocuments: sorted(rejected).map(([k, n]) => { const [doc, reason] = k.split('|'); return { doc, reason, count: n }; }),
  };
}

// A made-up set of applicants for the demo, from a seeded generator so it is the
// same every time. Always shown on screen as made-up, never as real people.
export function demoCases(rules, n = 400, seed = 7) {
  let x = seed;
  const rand = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  const pick = (arr, weights) => {
    const total = weights.reduce((s, w) => s + w, 0);
    let r = rand() * total;
    for (let i = 0; i < arr.length; i++) { r -= weights[i]; if (r < 0) return arr[i]; }
    return arr[arr.length - 1];
  };
  const q = (id) => rules.questions.find((x) => x.id === id).options.map((o) => o.value);
  const W = {
    need: [6, 3, 5, 3, 2, 3, 1, 2],
    hurricane: [4, 5, 1],
    sector: [3, 2, 3, 1, 1, 2, 5, 4],
    amount: [5, 6, 2, 1, 1, 3],
    years: [2, 3, 3, 5],
    revenue: [8, 2, 1, 0.3, 2],
  };
  const docs = q('documents');
  const out = [];
  for (let i = 0; i < n; i++) {
    const answers = {};
    for (const id of Object.keys(W)) answers[id] = pick(q(id), W[id]);
    answers.documents = docs.filter(() => rand() < 0.4);
    out.push({ kind: 'financing-finder-case', version: 1, caseCode: `DEMO-${i}`, answers, demo: true });
  }
  return out;
}
