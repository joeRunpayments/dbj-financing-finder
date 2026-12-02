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
  assert.deepEqual(Object.keys(c).sort(), ['answers', 'attachments', 'caseCode', 'createdAt', 'kind', 'provenance', 'rulesVersion', 'version']);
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

// ---------- document photos ----------
import {
  makeAttachment, attachmentProblem, checkAttachments, documentsStillNeeded, dataUrlBytes, MAX_ATTACHMENT_BYTES,
} from '../public/case.js';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const jpeg = 'data:image/jpeg;base64,' + b64([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const png = 'data:image/png;base64,' + b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pdf = 'data:application/pdf;base64,' + b64([...Buffer.from('%PDF-1.7\n')]);

test('JPEG, PNG and PDF attach, each with a fingerprint and size', async () => {
  for (const [type, dataUrl] of [['image/jpeg', jpeg], ['image/png', png], ['application/pdf', pdf]]) {
    const a = await makeAttachment({ docId: 'tcc', type, dataUrl });
    assert.match(a.fingerprint, /^[0-9a-f]{12}$/);
    assert.equal(a.bytes, dataUrlBytes(dataUrl).length);
    assert.match(a.id, /^DOC-/);
  }
});

test('a disguised or unsupported file is refused', async () => {
  const svg = 'data:image/svg+xml;base64,' + b64([...Buffer.from('<svg onload="alert(1)"/>')]);
  assert.match(attachmentProblem({ docId: 'tcc', type: 'image/svg+xml', dataUrl: svg }), /only JPEG, PNG and PDF/);
  const fakeJpeg = 'data:image/jpeg;base64,' + b64([...Buffer.from('<html><script>')]);
  assert.match(attachmentProblem({ docId: 'tcc', type: 'image/jpeg', dataUrl: fakeJpeg }), /do not match its file type/);
  assert.match(attachmentProblem({ docId: 'tcc', type: 'image/png', dataUrl: jpeg }), /malformed/);
  assert.match(attachmentProblem({ docId: 'nope', type: 'image/jpeg', dataUrl: jpeg }, rules), /unknown document/);
  const big = 'data:image/jpeg;base64,' + b64(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(MAX_ATTACHMENT_BYTES)]));
  assert.match(attachmentProblem({ docId: 'tcc', type: 'image/jpeg', dataUrl: big }), /larger than 4 MB/);
  await assert.rejects(makeAttachment({ docId: 'tcc', type: 'image/svg+xml', dataUrl: svg }), /cannot be added/);
});

test('a case carries its attachments and readCase refuses a bad one', async () => {
  const a = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const c = makeCase({ rules, rulesFingerprint: 'x', answers: baker, attachments: [a] });
  assert.equal(readCase(JSON.parse(JSON.stringify(c)), rules).attachments.length, 1);
  const tampered = JSON.parse(JSON.stringify(c));
  tampered.attachments[0].type = 'text/html';
  assert.throws(() => readCase(tampered, rules), /Document 1 in this case cannot be opened/);
  const old = { ...c };
  delete old.attachments;
  assert.deepEqual(readCase(old, rules).attachments, [], 'a case saved before photos still opens');
});

test('a photo changed after it was added no longer matches its fingerprint', async () => {
  const a = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const b = { ...(await makeAttachment({ docId: 'id', type: 'image/png', dataUrl: png })) };
  b.dataUrl = 'data:image/png;base64,' + b64([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);
  assert.deepEqual(await checkAttachments([a, b]), { [a.id]: true, [b.id]: false });
});

test('"not yet" asks for rejected documents with the reason, then missing ones', async () => {
  const tcc = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const id = await makeAttachment({ docId: 'id', type: 'image/jpeg', dataUrl: jpeg });
  const needs = documentsStillNeeded(rules, orbit, [tcc, id], { [tcc.id]: { state: 'rejected', reason: 'Blurred or hard to read' }, [id.id]: { state: 'accepted' } });
  assert.equal(needs[0], 'TRN');
  assert.ok(needs.includes('a new Tax Compliance Certificate (TCC) (blurred or hard to read)'));
  assert.ok(!needs.some((n) => n.startsWith('Government photo ID')), 'an accepted document is not asked for again');
});

test('the decision record keeps document fingerprints and states, never the photos', async () => {
  const fp = await fingerprint(rulesText);
  const a = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const caseData = makeCase({ rules, rulesFingerprint: fp, answers: baker, attachments: [a] });
  const facts = verifyAll(initialFacts(rules, baker));
  const rec = buildDecision({ caseData, rulesVersion: { fingerprint: fp }, programme: orbit, facts, rows: conditionRows(orbit, facts), outcome: 'notyet', officer: 'o', lender: 'l', needs: 'x', message: 'm', reviews: { [a.id]: { state: 'rejected', reason: 'Expired' } } });
  assert.deepEqual(rec.documents, [{ id: a.id, docId: 'tcc', type: 'image/jpeg', fingerprint: a.fingerprint, state: 'rejected', reason: 'Expired' }]);
  assert.doesNotMatch(JSON.stringify(rec), /base64/);
});

// ---------- the officer's checklist ----------
import { checklist, markReceived, checkFact, uncheckFact, confirmFromDocument, factsDocumentCanConfirm, approvalWaitsOn } from '../public/case.js';

test('a fresh case: every fact ORBIT uses needs the officer, nothing is done', () => {
  const facts = initialFacts(rules, baker);
  const c = checklist(rules, orbit, facts);
  assert.deepEqual(c.needs.map((r) => r.field), ['need', 'sector', 'amount', 'revenue']);
  assert.ok(c.needs.every((r) => r.state === 'todo' && r.label === 'Not checked yet'));
  assert.deepEqual(c.notNeeded.map((r) => r.field), ['hurricane', 'years', 'documents']);
  assert.deepEqual(c.counts, { relevant: 4, checked: 0, differs: 0, open: 4, requested: 0 });
});

test('a document that can confirm a fact marks it received, and rejecting it undoes that', async () => {
  const stmt = await makeAttachment({ docId: 'bankStatements', type: 'image/jpeg', dataUrl: jpeg });
  const facts = markReceived(rules, initialFacts(rules, baker), [stmt]);
  let c = checklist(rules, orbit, facts, [stmt]);
  const revenue = c.needs.find((r) => r.field === 'revenue');
  assert.equal(revenue.state, 'received');
  assert.deepEqual(revenue.proving.map((p) => p.name), ['Bank statements']);
  assert.equal(c.needs[0].field, 'revenue', 'received comes before not checked');
  c = checklist(rules, orbit, initialFacts(rules, baker), [stmt], { [stmt.id]: { state: 'rejected' } });
  assert.equal(c.needs.find((r) => r.field === 'revenue').state, 'todo');
});

test('checking a fact moves it to done; a different value shows as differs, first', () => {
  const facts = initialFacts(rules, baker);
  checkFact(facts, 'amount', { document: 'Quotation' });
  checkFact(facts, 'sector', { value: 'retail', document: 'COJ certificate' });
  const c = checklist(rules, orbit, facts);
  assert.deepEqual(c.done.map((r) => r.field), ['amount']);
  assert.equal(c.needs[0].field, 'sector');
  assert.equal(c.needs[0].label, 'Differs from what was said');
  assert.deepEqual(c.counts, { relevant: 4, checked: 1, differs: 1, open: 2, requested: 0 });
  uncheckFact(rules, facts, 'sector');
  assert.equal(checklist(rules, orbit, facts).needs.find((r) => r.field === 'sector').state, 'todo');
});

test('accepting a document can confirm the facts it shows, and only those', async () => {
  const fin = await makeAttachment({ docId: 'financials', type: 'image/jpeg', dataUrl: jpeg });
  const facts = initialFacts(rules, baker);
  assert.deepEqual(factsDocumentCanConfirm(rules, facts, fin), ['revenue', 'years']);
  assert.deepEqual(confirmFromDocument(rules, facts, fin), ['revenue', 'years']);
  assert.equal(facts.revenue.status, VERIFIED);
  assert.equal(facts.revenue.document, 'Proof of income');
  assert.deepEqual(facts.revenue.verified, facts.revenue.said);
  assert.deepEqual(factsDocumentCanConfirm(rules, facts, fin), [], 'nothing left to confirm');
});

test('no document claims to confirm the whole "documents held" list', () => {
  for (const [id, d] of Object.entries(rules.documents)) assert.ok(!d.proves.includes('documents'), id);
  for (const d of Object.values(rules.documents)) for (const f of d.proves) assert.ok(rules.questions.some((q) => q.id === f), f);
});

test('approval says in short words what it waits on', () => {
  const facts = initialFacts(rules, baker);
  checkFact(facts, 'need', { document: 'Plan' });
  checkFact(facts, 'sector', { value: 'retail', document: 'COJ' });
  const waits = approvalWaitsOn(rules, conditionRows(orbit, facts));
  assert.deepEqual(waits, ['What the business does', 'Yearly sales', 'How much']);
});

import { suggestDocuments, requestFact, cancelRequest, requestedNeeds } from '../public/case.js';

test('with nothing attached, the officer still gets what would confirm a fact', () => {
  const facts = initialFacts(rules, { ...baker, hurricane: 'yes' });
  assert.deepEqual(suggestDocuments(rules, 'hurricane', facts), { inCase: [], branch: ['Proof of hurricane damage'] });
  assert.deepEqual(suggestDocuments(rules, 'revenue', facts).branch, ['Proof of income', 'Bank statements']);
  assert.deepEqual(suggestDocuments(rules, 'documents', facts).branch, ['Government photo ID', 'TRN'], 'documents held: what they said they hold');
  for (const q of rules.questions) {
    const sug = suggestDocuments(rules, q.id, initialFacts(rules, { ...baker, documents: ['id'] }));
    assert.ok(sug.inCase.length + sug.branch.length > 0, `${q.id} has a suggestion`);
  }
});

test('an attached document is suggested first, and not repeated under "seen at the branch"', async () => {
  const stmt = await makeAttachment({ docId: 'bankStatements', type: 'image/jpeg', dataUrl: jpeg });
  assert.deepEqual(suggestDocuments(rules, 'revenue', initialFacts(rules, baker), [stmt]), { inCase: ['Bank statements'], branch: ['Proof of income'] });
});

test('asking the applicant marks a fact requested, puts it in "not yet", and checking it clears that', () => {
  const m5 = rules.programmes.find((p) => p.id === 'm5-recovery');
  const facts = initialFacts(rules, { ...baker, hurricane: 'yes' });
  requestFact(facts, 'hurricane');
  const c = checklist(rules, m5, facts);
  const row = c.needs.find((r) => r.field === 'hurricane');
  assert.equal(row.state, 'requested');
  assert.equal(row.label, 'Asked the applicant');
  assert.equal(c.counts.requested, 1);
  assert.equal(c.needs[c.needs.length - 1].field, 'hurricane', 'requested sorts after what still needs action now');
  assert.deepEqual(requestedNeeds(rules, facts), ['Proof of hurricane damage (to show hurricane damage)']);
  assert.ok(approvalBlockers(conditionRows(m5, facts)).length > 0, 'a requested fact still blocks approval');
  checkFact(facts, 'hurricane', { document: 'Proof of hurricane damage' });
  assert.equal(facts.hurricane.requested, undefined);
  assert.deepEqual(requestedNeeds(rules, facts), []);
  requestFact(facts, 'amount'); cancelRequest(facts, 'amount');
  assert.equal(checklist(rules, m5, facts).needs.find((r) => r.field === 'amount').state, 'todo');
});

test('a case says which answers an AI suggested, and the decision record keeps it', async () => {
  const fp = await fingerprint(rulesText);
  const c = makeCase({ rules, rulesFingerprint: fp, answers: baker, provenance: { need: 'ai-kept', sector: 'ai-changed', amount: 'bogus', nope: 'ai-kept' } });
  assert.deepEqual(c.provenance, { need: 'ai-kept', sector: 'ai-changed' }, 'only real values for real answers');
  const back = readCase(JSON.parse(JSON.stringify({ ...c, provenance: { ...c.provenance, years: '<b>x</b>' } })), rules);
  assert.deepEqual(back.provenance, { need: 'ai-kept', sector: 'ai-changed' });
  const old = { ...c }; delete old.provenance;
  assert.deepEqual(readCase(old, rules).provenance, {}, 'cases made before the helper still open');
  const facts = verifyAll(initialFacts(rules, baker));
  const rec = buildDecision({ caseData: back, rulesVersion: { fingerprint: fp }, programme: orbit, facts, rows: conditionRows(orbit, facts), outcome: 'approve', officer: 'o', lender: 'l', amount: 1, message: 'm' });
  assert.equal(rec.facts.find((f) => f.field === 'need').source, 'ai-kept');
  assert.equal(rec.facts.find((f) => f.field === 'years').source, 'applicant');
});
