// Financing finder rules engine.
//
// Eligibility is decided here, by rules held as data in rules.json, never by a
// model. Each programme lists conditions; each condition tests one answer.
// A condition whose answer is "not sure" (or missing) is neither met nor
// failed: it makes the programme a "might fit" and says what to check.

export const FIT = 'fits';
export const MAYBE = 'maybe';
export const NO = 'no';

const UNKNOWN = new Set([undefined, null, '', 'unsure']);

// One condition against the answers: true (met), false (failed) or null (not known).
export function conditionResult(cond, answers) {
  const value = answers[cond.field];
  if (UNKNOWN.has(value)) return null;
  switch (cond.op) {
    case 'in':
      return Array.isArray(value)
        ? value.some((v) => cond.value.includes(v))
        : cond.value.includes(value);
    case 'notIn':
      return !cond.value.includes(value);
    case 'eq':
      return value === cond.value;
    case 'gte':
      return Number(value) >= cond.value;
    case 'lte':
      return Number(value) <= cond.value;
    case 'has':
      return Array.isArray(value) && value.includes(cond.value);
    default:
      throw new Error(`Unknown operator ${cond.op} in rule for ${cond.field}`);
  }
}

// Returns { status, met, failed, unknown } for one programme.
export function evaluate(programme, answers) {
  const met = [];
  const failed = [];
  const unknown = [];
  for (const cond of programme.conditions || []) {
    const result = conditionResult(cond, answers);
    if (result === true) met.push(cond);
    else if (result === false) failed.push(cond);
    else unknown.push(cond);
  }
  let status = FIT;
  if (failed.length) status = NO;
  else if (unknown.length) status = MAYBE;
  return { status, met, failed, unknown };
}

const ORDER = { [FIT]: 0, [MAYBE]: 1, [NO]: 2 };

// Whether a programme takes applications on a given day. A programme with
// "opensOn" (YYYY-MM-DD) is closed before that date and open from it, so a
// window that reopens needs no one to change the rules on the day.
export function isOpen(programme, now = new Date()) {
  if (!programme.opensOn) return true;
  // The date in Jamaica, not UTC: otherwise a window opens at 7 pm the evening before.
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/Jamaica' });
  return today >= programme.opensOn;
}

export function opensOnLabel(programme) {
  const [y, m, d] = programme.opensOn.split('-').map(Number);
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1];
  return `${d} ${month} ${y}`;
}

// Every programme with its result, best matches first, data order kept within a status.
export function match(rules, answers) {
  return rules.programmes
    .map((programme, i) => ({ programme, i, ...evaluate(programme, answers) }))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.i - b.i);
}

// Programmes that miss on exactly one answer: the person is one step away, or
// may have picked the wrong answer. Each carries the question to revisit.
// fields limits it to answers that can be close; a different need is not a near miss.
export function nearMisses(results, fields) {
  return results
    .filter((m) => m.status === NO && m.failed.length === 1 && (!fields || fields.includes(m.failed[0].field)))
    .map((m) => ({ ...m, field: m.failed[0].field }));
}

// Lenders that deliver a programme, those in the person's parish first.
export function lendersFor(rules, programmeId, parish) {
  return rules.lenders
    .filter((l) => (l.programmes || []).includes(programmeId))
    .map((l) => ({ ...l, local: (l.parishes || []).includes(parish) || (l.parishes || []).includes('islandwide') }))
    .sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

// The documents the matched programmes ask for, split into held and still needed.
export function documentChecklist(rules, matches, held = []) {
  const needed = new Set();
  for (const m of matches) {
    if (m.status === NO) continue;
    for (const d of m.programme.documents || []) needed.add(d);
  }
  const have = [];
  const missing = [];
  for (const id of needed) {
    const doc = rules.documents[id];
    if (!doc) throw new Error(`Programme names unknown document ${id}`);
    (held.includes(id) ? have : missing).push({ id, ...doc });
  }
  return { have, missing };
}

// Checks rules.json for the mistakes that would silently mis-match people.
export function validateRules(rules) {
  const problems = [];
  const docIds = new Set(Object.keys(rules.documents || {}));
  const progIds = new Set();
  for (const p of rules.programmes || []) {
    if (progIds.has(p.id)) problems.push(`duplicate programme id ${p.id}`);
    progIds.add(p.id);
    if (!p.source) problems.push(`programme ${p.id} has no source`);
    if (p.opensOn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.opensOn)) problems.push(`programme ${p.id} has an opensOn that is not YYYY-MM-DD`);
    for (const d of p.documents || []) if (!docIds.has(d)) problems.push(`programme ${p.id} names unknown document ${d}`);
    for (const c of p.conditions || []) {
      if (!['in', 'notIn', 'eq', 'gte', 'lte', 'has'].includes(c.op)) problems.push(`programme ${p.id} uses unknown operator ${c.op}`);
      if (!c.why) problems.push(`programme ${p.id} condition on ${c.field} has no plain-language why`);
    }
  }
  for (const l of rules.lenders || []) {
    for (const id of l.programmes || []) if (!progIds.has(id)) problems.push(`lender ${l.name} names unknown programme ${id}`);
  }
  return problems;
}

// A short, stable fingerprint of the rules file's exact text (SHA-256, first
// 12 hex characters), so a decision can name the rules it was made under.
export async function fingerprint(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}
