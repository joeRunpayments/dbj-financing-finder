import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprint } from '../public/engine.js';
import {
  makeCase, readCase, newCaseCode, initialFacts, conditionRows, approvalBlockers,
  draftMessage, buildDecision, verifiedAnswers, VERIFIED, SEEN,
} from '../public/case.js';

const rulesText = readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8');
const rules = JSON.parse(rulesText);
const orbit = rules.programmes.find((p) => p.id === 'orbit');
const baker = { need: 'equipment', hurricane: 'no', sector: 'manufacturing', amount: 500000, years: 2, revenue: 0, documents: ['id', 'trn'] };

const verifyAll = (facts) => {
  for (const f of Object.values(facts)) { f.status = VERIFIED; f.document = 'checked'; }
  return facts;
};

test('the fingerprint is stable and changes with the rules text', async () => {
  const a = await fingerprint(rulesText);
  assert.equal(a, await fingerprint(rulesText));
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.notEqual(a, await fingerprint(rulesText + ' '));
});

test('a case carries the answers and rules version, and no personal data', async () => {
  const c = makeCase({ rules, rulesFingerprint: await fingerprint(rulesText), answers: baker });
  assert.equal(readCase(JSON.parse(JSON.stringify(c))).caseCode, c.caseCode);
  assert.match(c.caseCode, /^FF-[A-Z2-9]{6}$/);
  assert.deepEqual(Object.keys(c).sort(), ['answers', 'caseCode', 'createdAt', 'kind', 'rulesVersion', 'version']);
  assert.throws(() => readCase({ kind: 'something-else' }), /not a Financing Finder case/);
});

test('case codes avoid look-alike characters', () => {
  for (let i = 0; i < 50; i++) assert.doesNotMatch(newCaseCode(), /[01OI]/);
});

test('every fact starts as said, so approval rests on nothing verified and is blocked', () => {
  const rows = conditionRows(orbit, initialFacts(rules, baker));
  assert.ok(rows.every((r) => r.final === true && r.restsOnSaid));
  assert.equal(approvalBlockers(rows).length, orbit.conditions.length);
});

test('verified facts open approval', () => {
  const rows = conditionRows(orbit, verifyAll(initialFacts(rules, baker)));
  assert.deepEqual(approvalBlockers(rows), []);
});

test('"seen" is not "verified": the said value still decides and still blocks', () => {
  const facts = verifyAll(initialFacts(rules, baker));
  facts.sector.status = SEEN;
  facts.sector.verified = 'retail';
  const rows = conditionRows(orbit, facts);
  const sector = rows.find((r) => r.field === 'sector');
  assert.equal(sector.final, true);
  assert.equal(sector.restsOnSaid, true);
  assert.equal(approvalBlockers(rows).length, 1);
});

test('a verified fact that differs from what was said is flagged as changed', () => {
  const facts = verifyAll(initialFacts(rules, baker));
  facts.sector.verified = 'retail';
  const sector = conditionRows(orbit, facts).find((r) => r.field === 'sector');
  assert.equal(sector.saidResult, true);
  assert.equal(sector.verifiedResult, false);
  assert.equal(sector.changed, true);
  assert.equal(sector.final, false);
});

test('an override decides the row but keeps the rule result visible', () => {
  const facts = verifyAll(initialFacts(rules, baker));
  facts.sector.verified = 'retail';
  const i = orbit.conditions.findIndex((c) => c.field === 'sector');
  const rows = conditionRows(orbit, facts, { [i]: { result: true, reason: 'Evidence outside the rule', note: 'Bakery with shopfront, makes on site', evidence: 'site visit' } });
  assert.equal(rows[i].verifiedResult, false);
  assert.equal(rows[i].final, true);
  assert.deepEqual(approvalBlockers(rows), []);
});

test('a decline message gives reasons, what to do, other help, and a way to ask again', () => {
  const facts = verifyAll(initialFacts(rules, baker));
  facts.sector.verified = 'retail';
  const rows = conditionRows(orbit, facts);
  const msg = draftMessage({ rules, programme: orbit, outcome: 'decline', rows, facts });
  assert.match(msg, /ORBIT covers manufacturing/);
  assert.doesNotMatch(msg, /What you can do/, 'a verified sector has no fix to offer');
  assert.match(msg, /Other help that still fits/);
  assert.match(msg, /Small business investment loan/);
  assert.match(msg, /\(876\) 929-4000/);
  assert.match(msg, /look again/);
  assert.doesNotMatch(msg, /Equipment loan for makers \(ORBIT\)\n?$/m, 'does not offer the declined programme as other help');
});

test('each decision record names its rules version, officer and lender', async () => {
  const fp = await fingerprint(rulesText);
  const caseData = makeCase({ rules, rulesFingerprint: fp, answers: baker });
  const facts = verifyAll(initialFacts(rules, baker));
  const rows = conditionRows(orbit, facts);
  const rec = buildDecision({ caseData, rulesVersion: { asOf: rules.asOf, fingerprint: fp }, programme: orbit, facts, rows, outcome: 'approve', officer: 'A. Officer', lender: 'JN Bank', amount: 2000000, message: 'ok' });
  assert.equal(rec.rulesVersion.fingerprint, fp);
  assert.equal(rec.caseRulesVersion.fingerprint, fp);
  assert.equal(rec.decidedBy.lender, 'JN Bank');
  assert.equal(rec.amount, 2000000);
  assert.match(rec.recordId, /^DR-/);
  assert.throws(() => buildDecision({ caseData, rulesVersion: {}, programme: orbit, facts, rows, outcome: 'decline', officer: 'a', lender: 'b' }), /rules version/);
});

test('approval cannot be recorded while it is blocked', async () => {
  const fp = await fingerprint(rulesText);
  const caseData = makeCase({ rules, rulesFingerprint: fp, answers: baker });
  const facts = initialFacts(rules, baker);
  const rows = conditionRows(orbit, facts);
  assert.throws(() => buildDecision({ caseData, rulesVersion: { fingerprint: fp }, programme: orbit, facts, rows, outcome: 'approve', officer: 'a', lender: 'b' }), /Approval is blocked/);
});

test('verified answers use the verified value only for verified facts', () => {
  const facts = initialFacts(rules, baker);
  facts.amount.verified = 5000000;
  assert.equal(verifiedAnswers(facts).amount, 500000);
  facts.amount.status = VERIFIED;
  assert.equal(verifiedAnswers(facts).amount, 5000000);
});

test('a decline never tells the applicant to change an answer the officer verified', () => {
  const facts = verifyAll(initialFacts(rules, { ...baker, amount: 30000001 }));
  facts.sector.verified = 'retail';
  const rows = conditionRows(orbit, facts);
  const msg = draftMessage({ rules, programme: orbit, outcome: 'decline', rows, facts });
  assert.doesNotMatch(msg, /change this answer/i);
  assert.match(msg, /smaller first loan/);
});
