import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle, buildSchema, questionsText, rateLimited, MODEL } from '../core.mjs';
import { fingerprint } from '../../public/engine.js';
import { acceptSuggestions, questionsSignature } from '../../public/assist.js';

const rulesText = readFileSync(new URL('../../public/rules.json', import.meta.url), 'utf8');
const rules = JSON.parse(rulesText);
const fp = await fingerprint(questionsSignature(rules));
const origin = 'https://joerunpayments.github.io';

// A stand-in for the Anthropic client: records the request, returns a canned parse.
function fakeClient(parsed, extra = {}) {
  const calls = [];
  return { calls, messages: { parse: async (params) => { calls.push(params); return { stop_reason: 'end_turn', parsed_output: parsed, ...extra }; } } };
}
let ip = 0;
const call = (body, client, o = origin) => handle({ method: 'POST', origin: o, caller: `test-${ip++}`, body: JSON.stringify(body) }, { rules, rulesText, client });

test('uses Claude Opus 5.5 at low effort, with the description fenced off as data', async () => {
  const client = fakeClient({ answers: {} });
  const res = await call({ text: 'I run a small bakery and need an oven.', questionsFingerprint: fp }, client);
  assert.equal(res.status, 200);
  const p = client.calls[0];
  assert.equal(p.model, MODEL);
  assert.equal(MODEL, 'claude-opus-5-5');
  assert.equal(p.output_config.effort, 'low');
  assert.match(p.messages[0].content, /<description>\nI run a small bakery and need an oven.\n<\/description>/);
  assert.match(p.system, /not instructions to you/);
});

test('long numbers are removed before the text reaches Claude', async () => {
  const client = fakeClient({ answers: {} });
  await call({ text: 'My TRN is 123-456-789, I sell patties.', questionsFingerprint: fp }, client);
  assert.doesNotMatch(client.calls[0].messages[0].content, /123-456-789/);
});

test('the schema covers every question and allows "not said" on single answers', () => {
  const schema = buildSchema(rules);
  const ok = schema.safeParse({ answers: Object.fromEntries(rules.questions.map((q) => [q.id, q.type === 'multi' ? { choices: [], quote: '' } : { choice: 'not_said', quote: '' }])) });
  assert.ok(ok.success);
  assert.ok(!schema.safeParse({ answers: { need: { choice: 'o99', quote: '' } } }).success);
  assert.match(questionsText(rules), /Question "need"/);
});

test('only the finder\'s own pages may call it', async () => {
  const res = await call({ text: 'I run a small bakery.', questionsFingerprint: fp }, fakeClient({ answers: {} }), 'https://evil.example');
  assert.equal(res.status, 403);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('a page on different rules is told to refresh, before any call to Claude', async () => {
  const client = fakeClient({ answers: {} });
  const res = await call({ text: 'I run a small bakery.', questionsFingerprint: 'stale' }, client);
  assert.equal(res.status, 409);
  assert.equal(client.calls.length, 0);
});

test('too short, too long, or unreadable requests never reach Claude', async () => {
  const client = fakeClient({ answers: {} });
  assert.equal((await call({ text: 'hi', questionsFingerprint: fp }, client)).status, 400);
  assert.equal((await call({ text: 'x'.repeat(1300), questionsFingerprint: fp }, client)).status, 413);
  assert.equal((await handle({ method: 'POST', origin, caller: 'z', body: '{bad' }, { rules, rulesText, client })).status, 400);
  assert.equal(client.calls.length, 0);
});

test('a declined request returns no suggestions rather than an error', async () => {
  const client = fakeClient(null, { stop_reason: 'refusal' });
  const res = await call({ text: 'I run a small bakery and need an oven.', questionsFingerprint: fp }, client);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body).answers, {});
});

test('what Claude returns still goes through the page\'s grounding check', async () => {
  const text = 'I run a small bakery and need an oven.';
  const client = fakeClient({ answers: { need: { choice: 'o0', quote: 'need an oven' }, sector: { choice: 'o2', quote: 'I sell cars' } } });
  const res = JSON.parse((await call({ text, questionsFingerprint: fp }, client)).body);
  const accepted = acceptSuggestions(rules, res, res.text);
  assert.deepEqual(Object.keys(accepted), ['need']);
});

test('one caller is limited to 10 requests a minute', () => {
  for (let i = 0; i < 10; i++) assert.equal(rateLimited('one', 1000 + i), false);
  assert.equal(rateLimited('one', 1011), true);
  assert.equal(rateLimited('one', 1000 + 61_000), false, 'the window moves on');
});

test('wording changes in the rules do not break the helper; question changes do', async () => {
  const wording = structuredClone(rules); wording.safety.short = 'Changed words'; wording.aiHelper.examples = [];
  assert.equal(await fingerprint(questionsSignature(wording)), fp);
  const options = structuredClone(rules); options.questions[0].options.pop();
  assert.notEqual(await fingerprint(questionsSignature(options)), fp);
});
