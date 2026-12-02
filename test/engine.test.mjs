import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, match, documentChecklist, validateRules, FIT, MAYBE, NO } from '../public/engine.js';

const rules = JSON.parse(readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8'));
const byId = (id) => rules.programmes.find((p) => p.id === id);
const statusOf = (answers, id) => match(rules, answers).find((m) => m.programme.id === id).status;

// The baker from the slide: needs an oven, J$2M, trading 3 years, small sales, not hit by the hurricane.
const baker = { need: 'equipment', hurricane: 'no', sector: 'manufacturing', amount: 500000, years: 2, revenue: 0, documents: ['id', 'trn'] };

test('rules.json is internally consistent', () => {
  assert.deepEqual(validateRules(rules), []);
});

test('every question option the rules test against exists', () => {
  const values = Object.fromEntries(rules.questions.map((q) => [q.id, new Set(q.options.map((o) => o.value))]));
  for (const p of rules.programmes) {
    for (const c of p.conditions) {
      assert.ok(values[c.field], `${p.id} tests unknown question ${c.field}`);
      if (['in', 'notIn'].includes(c.op)) for (const v of c.value) assert.ok(values[c.field].has(v), `${p.id}: ${c.field} has no option ${v}`);
      if (['eq', 'has'].includes(c.op)) assert.ok(values[c.field].has(c.value), `${p.id}: ${c.field} has no option ${c.value}`);
    }
  }
});

test('the baker gets ORBIT, the SME loan, the general loan and the guarantee', () => {
  assert.equal(statusOf(baker, 'orbit'), FIT);
  assert.equal(statusOf(baker, 'sme-loan'), FIT);
  assert.equal(statusOf(baker, 'msme-loan'), FIT);
  assert.equal(statusOf(baker, 'cef'), FIT);
});

test('the baker does not get hurricane, farm or energy programmes', () => {
  for (const id of ['m5-recovery', 'agribiz', 'energy-loan', 'energy-audit', 'vta', 'ignite']) {
    assert.equal(statusOf(baker, id), NO, id);
  }
});

test('a retailer needing equipment is not offered ORBIT, and is told why', () => {
  const r = evaluate(byId('orbit'), { ...baker, sector: 'retail' });
  assert.equal(r.status, NO);
  assert.match(r.failed[0].whyNot, /manufacturing, agro-processing, health and creative/);
});

test('amount bands respect caps exactly', () => {
  assert.equal(statusOf({ ...baker, amount: 30000001 }, 'orbit'), NO);
  assert.equal(statusOf({ ...baker, amount: 5000000 }, 'orbit'), FIT);
  assert.equal(statusOf({ ...baker, hurricane: 'yes', amount: 50000001 }, 'm5-recovery'), NO);
  assert.equal(statusOf({ ...baker, hurricane: 'yes', amount: 30000001 }, 'm5-recovery'), FIT);
  assert.equal(statusOf({ ...baker, need: 'tools', amount: 0 }, 'tool-loan'), FIT);
  assert.equal(statusOf({ ...baker, need: 'tools', amount: 500000 }, 'tool-loan'), NO);
});

test('"not sure" makes a programme a might-fit, never a fit or a no', () => {
  const r = evaluate(byId('orbit'), { ...baker, revenue: 'unsure', amount: 'unsure' });
  assert.equal(r.status, MAYBE);
  assert.equal(r.unknown.length, 2);
});

test('a start-up under 12 months does not get the guarantee', () => {
  assert.equal(statusOf({ ...baker, years: 0.5 }, 'cef'), NO);
});

test('a business over J$425M gets no MSME programme', () => {
  assert.equal(statusOf({ ...baker, revenue: 425000001 }, 'orbit'), NO);
  assert.equal(statusOf({ ...baker, revenue: 425000001 }, 'msme-loan'), NO);
});

test('the voucher needs COJ registration', () => {
  const adv = { ...baker, need: 'advice' };
  assert.equal(statusOf(adv, 'vta'), NO);
  assert.equal(statusOf({ ...adv, documents: ['registration'] }, 'vta'), FIT);
});

test('a farmer hit by the hurricane gets recovery and Agribiz', () => {
  const farmer = { need: 'farm', hurricane: 'yes', sector: 'agriculture', amount: 500000, years: 2, revenue: 0, documents: [] };
  assert.equal(statusOf(farmer, 'm5-recovery'), FIT);
  assert.equal(statusOf(farmer, 'agribiz'), FIT);
});

test('fits come before might-fits, and might-fits before no', () => {
  const order = { fits: 0, maybe: 1, no: 2 };
  const statuses = match(rules, { ...baker, revenue: 'unsure' }).map((m) => order[m.status]);
  assert.deepEqual(statuses, [...statuses].sort((a, b) => a - b));
});

test('the document checklist splits held from missing and skips non-matches', () => {
  const docs = documentChecklist(rules, match(rules, baker), baker.documents);
  const have = docs.have.map((d) => d.id);
  const missing = docs.missing.map((d) => d.id);
  assert.deepEqual(have.sort(), ['id', 'trn']);
  assert.ok(missing.includes('tcc'));
  assert.ok(!missing.includes('rada'), 'RADA belongs only to Agribiz, which does not fit');
  assert.ok(!missing.includes('damage'), 'hurricane proof belongs only to M5, which does not fit');
});

test('an unknown operator fails loudly rather than matching', () => {
  assert.throws(() => evaluate({ conditions: [{ field: 'need', op: 'like', value: 'x' }] }, baker), /Unknown operator/);
});
