// The AI helper's rules, shared by the page and the server. Pure functions.
//
// The person describes their business in their own words. An AI suggests an
// answer to each question it can, quoting the words it relied on. Nothing it
// says counts until the person keeps or changes each suggestion. Eligibility
// is still decided by the rules, never by the AI.
//
// The AI never sees or returns raw answer values. Each option is given a key
// ("o0", "o1", ...); the key it picks is mapped back here, and anything that is
// not a real option, or not backed by the person's own words, is dropped.

export const MAX_TEXT = 1200;
export const NOT_SAID = 'not_said';

export const optionKey = (i) => `o${i}`;

// What the page and the helper must agree on: the questions and their options,
// in order (option keys are positions). Wording elsewhere in the rules, such as
// examples or safety text, can change without redeploying the helper.
export const questionsSignature = (rules) => JSON.stringify(rules.questions.map((q) => ({ id: q.id, type: q.type, options: q.options.map((o) => o.value) })));

// The questions as the AI sees them: ids, plain text, and keyed options.
// "Not sure" options are left out: the AI either finds an answer or says not_said.
export function helperQuestions(rules) {
  return rules.questions.map((q) => ({
    id: q.id,
    type: q.type,
    text: q.text,
    options: q.options
      .map((o, i) => ({ key: optionKey(i), label: o.label, hint: o.hint || '', value: o.value }))
      .filter((o) => o.value !== 'unsure'),
  }));
}

const squash = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}$]+/gu, ' ').trim();

// True when the quote really is in the person's words (ignoring case and punctuation).
export function quoteIsGrounded(quote, text) {
  const q = squash(quote);
  return q.length >= 2 && squash(text).includes(q);
}

// Turns what the server returned into suggestions the page can show.
// raw: { answers: { [questionId]: { choice | choices, quote } } }
// Returns { [questionId]: { value, quote } } for accepted suggestions only.
export function acceptSuggestions(rules, raw, text) {
  const out = {};
  const answers = raw && typeof raw === 'object' ? raw.answers : null;
  if (!answers || typeof answers !== 'object') return out;
  for (const q of rules.questions) {
    const a = answers[q.id];
    if (!a || typeof a !== 'object') continue;
    if (!quoteIsGrounded(a.quote, text)) continue;
    const byKey = new Map(q.options.map((o, i) => [optionKey(i), o.value]));
    if (q.type === 'multi') {
      const keys = Array.isArray(a.choices) ? a.choices : [];
      const values = [...new Set(keys.filter((k) => byKey.has(k)).map((k) => byKey.get(k)))].filter((v) => v !== 'unsure');
      if (values.length) out[q.id] = { value: q.options.map((o) => o.value).filter((v) => values.includes(v)), quote: String(a.quote).slice(0, 200) };
    } else {
      if (a.choice === NOT_SAID || !byKey.has(a.choice)) continue;
      const value = byKey.get(a.choice);
      if (value === 'unsure') continue;
      out[q.id] = { value, quote: String(a.quote).slice(0, 200) };
    }
  }
  return out;
}

// What the person must still do before the suggestions count: every suggestion
// kept or changed. review: { [questionId]: 'kept' | 'changed' }
export function unreviewed(suggestions, review) {
  return Object.keys(suggestions).filter((id) => !review[id]);
}

// Cleans the text before it leaves the phone: trims, caps the length, and
// removes long digit runs that look like TRN, account or phone numbers.
export function prepareText(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return t.replace(/\d[\d\s-]{7,}\d/g, '[number removed]');
}
