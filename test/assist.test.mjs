import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { helperQuestions, acceptSuggestions, quoteIsGrounded, unreviewed, prepareText, MAX_TEXT, NOT_SAID, optionKey } from '../public/assist.js';

const rules = JSON.parse(readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8'));
const key = (id, value) => optionKey(rules.questions.find((q) => q.id === id).options.findIndex((o) => o.value === value));
const text = 'Mi have a likkle cook shop in Mandeville, three years now. The storm mash up mi roof. Need a new stove, about two million.';

test('the AI sees every question, with keyed options and no "not sure"', () => {
  const qs = helperQuestions(rules);
  assert.equal(qs.length, rules.questions.length);
  for (const q of qs) for (const o of q.options) { assert.match(o.key, /^o\d+$/); assert.notEqual(o.value, 'unsure'); }
});

test('grounded suggestions become answers, mapped back to real values', () => {
  const s = acceptSuggestions(rules, { answers: {
    need: { choice: key('need', 'equipment'), quote: 'Need a new stove' },
    hurricane: { choice: key('hurricane', 'yes'), quote: 'the storm mash up mi roof' },
    years: { choice: key('years', 2), quote: 'three years now' },
    amount: { choice: key('amount', 500000), quote: 'about two million' },
  } }, text);
  assert.deepEqual(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.value])), { need: 'equipment', hurricane: 'yes', amount: 500000, years: 2 });
});

test('a suggestion without the person\'s own words behind it is dropped', () => {
  const s = acceptSuggestions(rules, { answers: {
    sector: { choice: key('sector', 'manufacturing'), quote: 'I run a bakery' },
    revenue: { choice: key('revenue', 0), quote: '' },
  } }, text);
  assert.deepEqual(s, {});
});

test('made-up options, "not said" and "not sure" are dropped', () => {
  const s = acceptSuggestions(rules, { answers: {
    need: { choice: 'o99', quote: 'Need a new stove' },
    hurricane: { choice: NOT_SAID, quote: 'storm' },
    amount: { choice: key('amount', 'unsure'), quote: 'about two million' },
    made_up: { choice: 'o0', quote: 'cook shop' },
  } }, text);
  assert.deepEqual(s, {});
});

test('documents held come back as a list of real documents', () => {
  const s = acceptSuggestions(rules, { answers: {
    documents: { choices: [key('documents', 'trn'), 'o99', key('documents', 'id')], quote: 'cook shop' },
  } }, text);
  assert.deepEqual(s.documents.value, ['id', 'trn'], 'in question order');
});

test('junk from the server never throws', () => {
  for (const raw of [null, 'oops', { answers: 'x' }, { answers: { need: 'o1' } }, { answers: { need: { choice: 1 } } }]) {
    assert.deepEqual(acceptSuggestions(rules, raw, text), {});
  }
});

test('quotes match ignoring case and punctuation, and must be real', () => {
  assert.ok(quoteIsGrounded('THE STORM, mash up', text));
  assert.ok(!quoteIsGrounded('the hurricane destroyed', text));
  assert.ok(!quoteIsGrounded('a', text));
});

test('nothing counts until every suggestion is kept or changed', () => {
  const sug = { need: {}, hurricane: {}, amount: {} };
  assert.deepEqual(unreviewed(sug, { need: 'kept' }), ['hurricane', 'amount']);
  assert.deepEqual(unreviewed(sug, { need: 'kept', hurricane: 'changed', amount: 'kept' }), []);
});

test('text is capped, and long numbers are removed before it leaves the phone', () => {
  assert.equal(prepareText('a'.repeat(5000)).length, MAX_TEXT);
  assert.equal(prepareText('My TRN is 123-456-789 and call 876 555 1234'), 'My TRN is [number removed] and call [number removed]');
  assert.equal(prepareText('Need about 2 million, 3 years'), 'Need about 2 million, 3 years', 'short numbers stay');
});
