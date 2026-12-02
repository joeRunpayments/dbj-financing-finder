import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isExpired, snapshot, restore, savedAgo, KEEP_DAYS } from '../public/store.js';
import { makeAttachment } from '../public/case.js';

const rules = JSON.parse(readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-02T12:00:00Z');
const daysAgo = (d) => new Date(now.getTime() - d * 86400000).toISOString();
const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64');

test('progress is kept for 30 days, then dropped', () => {
  assert.equal(KEEP_DAYS, 30);
  assert.equal(isExpired(daysAgo(29), now), false);
  assert.equal(isExpired(daysAgo(31), now), true);
  assert.equal(isExpired('not a date', now), true);
  const saved = { ...snapshot({ step: 2, answers: { need: 'equipment' }, attachments: [] }, new Date(daysAgo(31))) };
  assert.equal(restore(saved, rules, now), null);
});

test('a half-filled form comes back where it was left', async () => {
  const a = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const saved = snapshot({ step: 3, answers: { need: 'equipment', hurricane: 'no', sector: 'manufacturing' }, attachments: [a], lastCaseCode: null }, new Date(daysAgo(2)));
  const back = restore(JSON.parse(JSON.stringify(saved)), rules, now);
  assert.equal(back.step, 3);
  assert.deepEqual(back.answers, { need: 'equipment', hurricane: 'no', sector: 'manufacturing' });
  assert.equal(back.attachments.length, 1);
  assert.equal(savedAgo(back.savedAt, now), '2 days ago');
});

test('anything odd in storage is dropped on the way back in', async () => {
  const good = await makeAttachment({ docId: 'tcc', type: 'image/jpeg', dataUrl: jpeg });
  const bad = { ...good, id: 'DOC-BAD', dataUrl: 'data:image/jpeg;base64,' + Buffer.from('<svg/>').toString('base64') };
  const back = restore({
    v: 1, savedAt: daysAgo(1), step: 999,
    answers: { need: 'equipment', sector: 'not-a-sector', made_up: 'x', documents: ['tcc', 'not-a-doc'] },
    attachments: [good, bad],
  }, rules, now);
  assert.deepEqual(back.answers, { need: 'equipment', documents: ['tcc'] });
  assert.deepEqual(back.attachments.map((x) => x.id), [good.id]);
  assert.equal(back.step, rules.questions.length);
});

test('an empty or foreign record resumes nothing', () => {
  assert.equal(restore(null, rules, now), null);
  assert.equal(restore({ v: 2, savedAt: daysAgo(1), answers: { need: 'equipment' } }, rules, now), null);
  assert.equal(restore(snapshot({ step: 0, answers: {}, attachments: [] }, now), rules, now), null);
});

test('the case code and what was sent come back, and a malformed code does not', () => {
  const saved = snapshot({ step: 7, answers: { need: 'equipment' }, attachments: [], lastCaseCode: 'FF-ABC234', sentSignature: '{"a":1}' }, new Date(daysAgo(1)));
  const back = restore(JSON.parse(JSON.stringify(saved)), rules, now);
  assert.equal(back.lastCaseCode, 'FF-ABC234');
  assert.equal(back.sentSignature, '{"a":1}');
  const bad = restore({ ...saved, lastCaseCode: '<img onerror=x>' }, rules, now);
  assert.equal(bad.lastCaseCode, null);
  assert.equal(bad.sentSignature, null);
});

test('saved progress keeps which answers came from the AI, never the words typed', () => {
  const saved = snapshot({ step: 3, answers: { need: 'equipment', hurricane: 'no' }, attachments: [], provenance: { need: 'ai-kept', hurricane: 'weird', sector: 'ai-kept' }, ai: { text: 'secret words' } }, new Date(daysAgo(1)));
  assert.doesNotMatch(JSON.stringify(saved), /secret words/);
  assert.deepEqual(restore(JSON.parse(JSON.stringify(saved)), rules, now).provenance, { need: 'ai-kept' });
});
