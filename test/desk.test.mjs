import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeCondition, allApplicants, impact, diffRules, demandSignals, demoCases, describeApplicant } from '../public/desk.js';

const rules = JSON.parse(readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8'));
const clone = (x) => structuredClone(x);
const orbitOf = (r) => r.programmes.find((p) => p.id === 'orbit');

test('every rule reads as a plain sentence', () => {
  const o = orbitOf(rules);
  assert.equal(describeCondition(rules, o.conditions.find((c) => c.field === 'amount')), 'Roughly how much would make the difference: up to J$30,000,000');
  assert.match(describeCondition(rules, o.conditions.find((c) => c.field === 'sector')), /What does your business do: one of Making things; Agro-processing; Health; Creative/);
  for (const p of rules.programmes) for (const c of p.conditions) assert.doesNotMatch(describeCondition(rules, c), /undefined|\[object/);
});

test('every possible applicant is counted, and documents vary only where a rule tests them', () => {
  const all = allApplicants(rules);
  const singles = rules.questions.filter((q) => q.type === 'single').reduce((n, q) => n * q.options.length, 1);
  assert.equal(all.length, singles * 2); // only "registration" is tested
  assert.ok(all.every((a) => Array.isArray(a.documents)));
});

test('no change, no impact', () => {
  const r = impact(rules, clone(rules), 'orbit');
  assert.equal(r.opened, 0);
  assert.equal(r.closed, 0);
  assert.equal(r.before, r.after);
});

test('raising ORBIT\'s cap to J$50M opens it to exactly the J$30M-50M band', () => {
  const after = clone(rules);
  orbitOf(after).conditions.find((c) => c.field === 'amount').value = 50000000;
  const r = impact(rules, after, 'orbit');
  assert.ok(r.opened > 0);
  assert.equal(r.closed, 0);
  assert.ok(r.openedExamples.every((a) => a.amount === 30000001));
  assert.match(describeApplicant(after, r.openedExamples[0]), /J\$30 million to J\$50 million/);
});

test('dropping Health from ORBIT closes it to health businesses only', () => {
  const after = clone(rules);
  const sector = orbitOf(after).conditions.find((c) => c.field === 'sector');
  sector.value = sector.value.filter((v) => v !== 'health');
  const r = impact(rules, after, 'orbit');
  assert.equal(r.opened, 0);
  assert.ok(r.closed > 0);
  assert.ok(r.closedExamples.every((a) => a.sector === 'health'));
});

test('the diff names what changed in plain words', () => {
  const after = clone(rules);
  orbitOf(after).conditions.find((c) => c.field === 'amount').value = 50000000;
  orbitOf(after).notice = 'Extended';
  const d = diffRules(rules, after);
  assert.equal(d.length, 2);
  assert.match(d[0], /ORBIT: ".*up to J\$30,000,000" → ".*up to J\$50,000,000"/);
  assert.match(d[1], /ORBIT: notice changed/);
});

test('demand signals count needs, reach and the rule that shuts people out, never individuals', () => {
  const s = demandSignals(rules, [
    { answers: { need: 'equipment', hurricane: 'no', sector: 'retail', amount: 500000, years: 2, revenue: 0, documents: [] } },
    { answers: { need: 'equipment', hurricane: 'no', sector: 'retail', amount: 500000, years: 2, revenue: 0, documents: [] } },
    { answers: { need: 'advice', hurricane: 'no', sector: 'services', amount: 'unsure', years: 0, revenue: 425000001, documents: [] } },
  ], [
    { outcome: 'decline', programme: { name: 'ORBIT' }, conditions: [{ rule: 'sector rule', final: false }], documents: [{ docId: 'tcc', state: 'rejected', reason: 'Expired' }] },
  ]);
  assert.equal(s.cases, 3);
  assert.deepEqual(s.needs[0], ['Buy machines or equipment', 2]);
  const orbitSector = s.shutOutByOneRule.find((r) => r.programme === 'ORBIT');
  assert.equal(orbitSector.count, 2);
  assert.match(orbitSector.rule, /manufacturing, agro-processing, health and creative/);
  assert.equal(s.nothingFits, 1);
  assert.deepEqual(s.rejectedDocuments, [{ doc: 'Tax Compliance Certificate (TCC)', reason: 'Expired', count: 1 }]);
  assert.doesNotMatch(JSON.stringify(s), /caseCode|"answers"/);
});

test('the demo set is the same every time and marked as made-up', () => {
  const a = demoCases(rules, 50);
  assert.deepEqual(a, demoCases(rules, 50));
  assert.ok(a.every((c) => c.demo === true && c.caseCode.startsWith('DEMO-')));
});

test('examples are distinct on what people see, and spread across the range', () => {
  const after = structuredClone(rules);
  after.programmes.find((p) => p.id === 'orbit').conditions.find((c) => c.field === 'revenue').value = 50000000;
  const r = impact(rules, after, 'orbit');
  const seen = r.closedExamples.map((a) => describeApplicant(after, a));
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(new Set(r.closedExamples.map((a) => a.hurricane)).size > 1 || new Set(r.closedExamples.map((a) => a.years)).size > 1);
});

test('every programme marks the one rule that says what it is for', () => {
  for (const p of rules.programmes) assert.equal(p.conditions.filter((c) => c.purpose).length, 1, p.id);
});

test('a programme\'s own purpose is never reported as shutting people out', () => {
  const shop = { answers: { need: 'equipment', hurricane: 'no', sector: 'retail', amount: 500000, years: 2, revenue: 0, documents: [] } };
  const s = demandSignals(rules, [shop, shop]);
  assert.ok(!s.shutOutByOneRule.some((r) => /farming and agro-processing/.test(r.rule)), 'a shop missing a farming loan is scope, not a barrier');
  assert.ok(s.shutOutByOneRule.some((r) => r.programme === 'ORBIT'), 'ORBIT\'s sector list is a policy gate and is reported');
});
