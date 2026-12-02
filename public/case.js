// The case record that travels from applicant to loan officer, and the
// decision record the officer writes. Pure functions: no page, no network.
//
// Every fact starts as "said" (self-reported). An officer can mark it "seen"
// (a document is attached, not yet checked) or "verified" (checked against a
// named document). The rules run twice: once on what was said, once on what
// is verified. Nothing is approved on a said fact alone.

import { conditionResult, match, NO } from './engine.js';

export const SAID = 'said';
export const SEEN = 'seen';
export const VERIFIED = 'verified';

export const OVERRIDE_REASONS = [
  'Rule out of date',
  'Evidence outside the rule',
  'DBJ advised in writing',
  'Other',
];

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

// A short random case code. Carries no name, amount or ID, so a lost page leaks nothing.
export function newCaseCode(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  return 'FF-' + [...random(6)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function makeCase({ rules, rulesFingerprint, answers, attachments = [], provenance = {}, now = new Date(), code = newCaseCode() }) {
  return {
    kind: 'financing-finder-case',
    version: 1,
    caseCode: code,
    createdAt: now.toISOString(),
    rulesVersion: { asOf: rules.asOf, fingerprint: rulesFingerprint },
    answers: structuredClone(answers),
    // Which answers an AI suggested and the applicant then kept or changed.
    provenance: Object.fromEntries(Object.entries(provenance).filter(([k, v]) => answers[k] !== undefined && (v === 'ai-kept' || v === 'ai-changed'))),
    attachments: attachments.map(({ id, docId, type, bytes, fingerprint, addedAt, dataUrl }) => ({ id, docId, type, bytes, fingerprint, addedAt, dataUrl })),
  };
}

// A case file comes from outside the lender, so it is checked before anything
// in it is shown. Pass rules to check each attachment names a known document.
export function readCase(data, rules = null) {
  if (!data || data.kind !== 'financing-finder-case' || data.version !== 1) {
    throw new Error('This file is not a Financing Finder case.');
  }
  if (!data.caseCode || !data.answers || !data.rulesVersion) throw new Error('This case file is incomplete.');
  const attachments = data.attachments || [];
  if (!Array.isArray(attachments)) throw new Error('This case file has a broken document list.');
  attachments.forEach((a, i) => {
    const problem = attachmentProblem(a, rules);
    if (problem) throw new Error(`Document ${i + 1} in this case cannot be opened: ${problem}`);
  });
  const provenance = {};
  for (const [k, v] of Object.entries(data.provenance || {})) if (v === 'ai-kept' || v === 'ai-changed') provenance[k] = v;
  return { ...data, attachments, provenance };
}

// ---------- the officer's checklist ----------
//
// What the officer sees for each fact, in their words:
//   todo      not checked yet
//   received  a document that can confirm it is attached, not yet read
//   checked   checked against a document, and it matches what was said
//   differs   checked, and the document says something else
//   requested the officer asked the applicant for a document that confirms it

export const STATE_LABEL = { todo: 'Not checked yet', received: 'Document received', checked: 'Checked', differs: 'Differs from what was said', requested: 'Asked the applicant' };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const docName = (rules, id) => rules.documents[id]?.name || id;

// Attachments, not rejected, whose document can confirm this fact.
export function provingAttachments(rules, field, attachments = [], reviews = {}) {
  return attachments.filter((a) => reviews[a.id]?.state !== 'rejected' && (rules.documents[a.docId]?.proves || []).includes(field));
}

// A fact with a document attached that can confirm it is "received".
export function markReceived(rules, facts, attachments = [], reviews = {}) {
  for (const field of Object.keys(facts)) {
    if (facts[field].status === SAID && provingAttachments(rules, field, attachments, reviews).length) facts[field].status = SEEN;
  }
  return facts;
}

export function checkFact(facts, field, { value, document }) {
  const f = facts[field];
  delete f.requested;
  f.status = VERIFIED;
  f.verified = structuredClone(value === undefined ? f.said : value);
  f.document = document || f.document || '';
  return f;
}

export function uncheckFact(rules, facts, field, attachments = [], reviews = {}) {
  const f = facts[field];
  f.status = SAID;
  f.verified = structuredClone(f.said);
  f.document = '';
  return f;
}

// What the officer can check a fact against: documents in the case that can
// confirm it (best first), and documents that would confirm it but are not
// attached, which the officer may have seen at the branch. "Documents held"
// is a list no single document proves, so its suggestions are the documents
// the applicant said they hold.
export function suggestDocuments(rules, field, facts, attachments = [], reviews = {}) {
  const inCase = [...new Set(provingAttachments(rules, field, attachments, reviews).map((a) => docName(rules, a.docId)))];
  let ids = Object.entries(rules.documents).filter(([, d]) => (d.proves || []).includes(field)).map(([id]) => id);
  if (field === 'documents') ids = (facts.documents?.said || []).filter((id) => rules.documents[id]);
  const branch = ids.map((id) => docName(rules, id)).filter((n) => !inCase.includes(n));
  return { inCase, branch };
}

// The officer needs to see a document before deciding this fact.
export function requestFact(facts, field) {
  facts[field].requested = true;
}

export function cancelRequest(facts, field) {
  delete facts[field].requested;
}

// What to ask the applicant for in a "not yet", for each fact the officer requested.
export function requestedNeeds(rules, facts) {
  const out = [];
  for (const q of rules.questions) {
    const f = facts[q.id];
    if (!f?.requested || f.status === VERIFIED) continue;
    const { branch } = suggestDocuments(rules, q.id, facts);
    out.push(branch.length ? `${branch[0]} (to show ${(q.short || q.id).toLowerCase()})` : `something that shows ${(q.short || q.id).toLowerCase()}`);
  }
  return out;
}

// Facts an accepted document can confirm that are not checked yet.
export function factsDocumentCanConfirm(rules, facts, attachment) {
  return (rules.documents[attachment.docId]?.proves || []).filter((field) => facts[field] && facts[field].status !== VERIFIED);
}

// The officer accepted a document and chose to confirm what it shows: each
// fact is checked as matching what was said, against that document.
export function confirmFromDocument(rules, facts, attachment) {
  const fields = factsDocumentCanConfirm(rules, facts, attachment);
  for (const field of fields) checkFact(facts, field, { document: docName(rules, attachment.docId) });
  return fields;
}

export function factState(rules, f, field, attachments, reviews) {
  if (f.status === VERIFIED) return same(f.verified, f.said) ? 'checked' : 'differs';
  if (f.requested) return 'requested';
  if (f.status === SEEN || provingAttachments(rules, field, attachments, reviews).length) return 'received';
  return 'todo';
}

// The checklist, in the order an officer works it: what needs them first
// (differs, then received, then not checked), then what is done, then facts
// this programme does not use.
export function checklist(rules, programme, facts, attachments = [], reviews = {}) {
  const used = new Set(programme.conditions.map((c) => c.field));
  const order = { differs: 0, received: 1, todo: 2, requested: 3, checked: 4 };
  const rows = rules.questions.map((q, i) => {
    const f = facts[q.id];
    const state = factState(rules, f, q.id, attachments, reviews);
    return {
      field: q.id, index: i, short: q.short || q.text, question: q.text,
      said: f.said, verified: f.verified, document: f.document, state,
      label: STATE_LABEL[state], relevant: used.has(q.id),
      proving: provingAttachments(rules, q.id, attachments, reviews).map((a) => ({ id: a.id, name: docName(rules, a.docId) })),
      suggest: suggestDocuments(rules, q.id, facts, attachments, reviews),
    };
  });
  const byOrder = (a, b) => order[a.state] - order[b.state] || a.index - b.index;
  const needs = rows.filter((r) => r.relevant && r.state !== 'checked').sort(byOrder);
  const done = rows.filter((r) => r.state === 'checked');
  const notNeeded = rows.filter((r) => !r.relevant && r.state !== 'checked').sort(byOrder);
  const relevant = rows.filter((r) => r.relevant);
  return {
    needs, done, notNeeded,
    counts: {
      relevant: relevant.length,
      checked: relevant.filter((r) => r.state === 'checked').length,
      differs: relevant.filter((r) => r.state === 'differs').length,
      open: relevant.filter((r) => r.state === 'todo' || r.state === 'received').length,
      requested: relevant.filter((r) => r.state === 'requested').length,
    },
  };
}

// The short names of the facts approval is waiting on, in rule order.
export function approvalWaitsOn(rules, rows) {
  const names = [];
  for (const r of rows) {
    const blocked = r.final !== true || r.restsOnSaid;
    const name = rules.questions.find((q) => q.id === r.field)?.short || r.field;
    if (blocked && !names.includes(name)) names.push(name);
  }
  return names;
}

// ---------- document photos ----------
//
// Photos and PDFs travel inside the case file, so nothing is uploaded. Only
// JPEG, PNG and PDF are allowed, and the file's first bytes must match its
// declared type, so a disguised file (an SVG or HTML page, say) is refused.

export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
export const REJECT_REASONS = ['Blurred or hard to read', 'Cut off', 'Expired', 'Wrong document', 'Name or details do not match', 'Other'];

const MAGIC = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'application/pdf': [0x25, 0x50, 0x44, 0x46], // %PDF
};

export function dataUrlBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const bin = atob(dataUrl.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function bytesFingerprint(bytes) {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

// Why an attachment cannot be accepted, or null if it is fine.
export function attachmentProblem(a, rules = null) {
  if (!a || typeof a !== 'object') return 'it is not a document';
  if (!ATTACHMENT_TYPES.includes(a.type)) return 'only JPEG, PNG and PDF files are accepted';
  if (rules && !rules.documents[a.docId]) return `it is filed under an unknown document "${a.docId}"`;
  const prefix = `data:${a.type};base64,`;
  if (typeof a.dataUrl !== 'string' || !a.dataUrl.startsWith(prefix)) return 'its contents are missing or malformed';
  let bytes;
  try { bytes = dataUrlBytes(a.dataUrl); } catch { return 'its contents are not readable'; }
  if (bytes.length > MAX_ATTACHMENT_BYTES) return 'it is larger than 4 MB';
  const magic = MAGIC[a.type];
  if (!magic.every((b, i) => bytes[i] === b)) return 'its contents do not match its file type';
  return null;
}

export async function makeAttachment({ docId, type, dataUrl, now = new Date(), id = newCaseCode().replace('FF-', 'DOC-') }) {
  const a = { id, docId, type, dataUrl, addedAt: now.toISOString() };
  const problem = attachmentProblem(a);
  if (problem) throw new Error(`This file cannot be added: ${problem}.`);
  const bytes = dataUrlBytes(dataUrl);
  return { ...a, bytes: bytes.length, fingerprint: await bytesFingerprint(bytes) };
}

// Recomputes each attachment's fingerprint; true where it still matches.
export async function checkAttachments(attachments) {
  const out = {};
  for (const a of attachments) out[a.id] = (await bytesFingerprint(dataUrlBytes(a.dataUrl))) === a.fingerprint;
  return out;
}

// What the officer can ask for in a "not yet": rejected documents first, then missing ones.
export function documentsStillNeeded(rules, programme, attachments, reviews) {
  const needs = [];
  const byDoc = {};
  for (const a of attachments) (byDoc[a.docId] ||= []).push(a);
  for (const docId of programme.documents || []) {
    const name = rules.documents[docId]?.name || docId;
    const list = byDoc[docId] || [];
    if (!list.length) { needs.push(name); continue; }
    const states = list.map((a) => reviews[a.id] || { state: 'seen' });
    if (states.every((r) => r.state === 'rejected')) {
      needs.push(`a new ${name} (${states.map((r) => (r.reason || 'rejected').toLowerCase()).join('; ')})`);
    }
  }
  return needs;
}

// The plain label for an answer, as the applicant saw it.
export function answerLabel(rules, field, value) {
  const q = rules.questions.find((x) => x.id === field);
  if (!q) return String(value);
  if (Array.isArray(value)) {
    const labels = q.options.filter((o) => value.includes(o.value)).map((o) => o.label);
    return labels.length ? labels.join(', ') : 'None';
  }
  const o = q.options.find((x) => x.value === value);
  return o ? o.label : 'Not answered';
}

export function initialFacts(rules, answers) {
  const facts = {};
  for (const q of rules.questions) {
    const said = answers[q.id] ?? (q.type === 'multi' ? [] : undefined);
    facts[q.id] = { said, status: SAID, verified: structuredClone(said), document: '' };
  }
  return facts;
}

export const saidAnswers = (facts) => Object.fromEntries(Object.entries(facts).map(([k, f]) => [k, f.said]));
export const verifiedAnswers = (facts) => Object.fromEntries(
  Object.entries(facts).map(([k, f]) => [k, f.status === VERIFIED ? f.verified : f.said]));

// One row per condition of the programme: the result on what was said, on
// what is verified, any override, and the result the decision rests on.
export function conditionRows(programme, facts, overrides = {}) {
  const said = saidAnswers(facts);
  const verified = verifiedAnswers(facts);
  return programme.conditions.map((cond, i) => {
    const saidResult = conditionResult(cond, said);
    const verifiedResult = conditionResult(cond, verified);
    const override = overrides[i] || null;
    const basis = facts[cond.field]?.status ?? SAID;
    const final = override ? override.result : verifiedResult;
    return {
      index: i,
      field: cond.field,
      why: cond.why,
      whyNot: cond.whyNot || cond.why,
      saidResult,
      verifiedResult,
      changed: saidResult !== verifiedResult,
      basis,
      override,
      final,
      restsOnSaid: final === true && !override && basis !== VERIFIED,
    };
  });
}

// Why approval is not open yet; empty means the officer may approve.
export function approvalBlockers(rows) {
  const out = [];
  for (const r of rows) {
    if (r.final === false) out.push(`Fails: ${r.whyNot}`);
    else if (r.final === null) out.push(`Not known yet: ${r.why}`);
    else if (r.restsOnSaid) out.push(`Rests only on what the applicant said: ${r.why}`);
  }
  return out;
}

const jmd = (n) => 'J$' + Number(n).toLocaleString('en-US');
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// The message to the applicant, in plain words, built from the rules' own reasons.
export function draftMessage({ rules, programme, outcome, rows, facts, amount, needs }) {
  const name = `${programme.plainName} (${programme.name})`;
  if (outcome === 'approve') {
    return [
      `Good news: your application for ${name} is approved${amount ? ` for ${jmd(amount)}` : ''}.`,
      'Next: your loan officer will contact you to sign the agreement. Bring your ID.',
    ].join('\n');
  }
  if (outcome === 'notyet') {
    return [
      `Thank you for applying for ${name}. We are nearly there.`,
      `We still need: ${needs || '(the officer will say what)'}.`,
      'Bring what is listed to the branch or send it to your loan officer, and your application stays open.',
    ].join('\n');
  }
  // decline
  const failing = rows.filter((r) => r.final === false);
  const reasons = failing.map((r) => `- ${r.whyNot}.`);
  // Officer-facing decline: the facts are checked, so never "change your answer".
  const fixes = [...new Set(failing.map((r) => r.field))]
    .filter((f) => rules.declineFixes?.[f])
    .map((f) => `- ${rules.declineFixes[f]}`);
  const others = match(rules, verifiedAnswers(facts))
    .filter((m) => m.status !== NO && m.programme.id !== programme.id)
    .map((m) => `- ${m.programme.plainName} (${m.programme.name})`);
  const lines = [`Thank you for applying for ${name}. It is not open to you right now, because:`, ...reasons];
  if (fixes.length) lines.push('', 'What you can do:', ...fixes);
  if (others.length) lines.push('', 'Other help that still fits what you told us:', ...others);
  const dbj = rules.resources?.[0];
  if (dbj?.contact) lines.push('', `${dbj.name}: ${dbj.contact}`);
  lines.push('', 'If you think we got something wrong, ask your loan officer to look again. A person will review it.');
  return lines.join('\n');
}

// The record of one decision. Written once and never edited: a correction is a
// new record whose "corrects" names the old one.
export function buildDecision({ caseData, rulesVersion, programme, facts, rows, outcome, officer, lender, amount, needs, message, reviews = {}, now = new Date(), recordId = newCaseCode().replace('FF-', 'DR-'), corrects = null }) {
  if (!['approve', 'decline', 'notyet'].includes(outcome)) throw new Error(`Unknown outcome ${outcome}`);
  if (outcome === 'approve' && approvalBlockers(rows).length) throw new Error('Approval is blocked: ' + approvalBlockers(rows).join('; '));
  if (!officer || !lender) throw new Error('A decision names the officer and the lender.');
  if (!rulesVersion?.fingerprint) throw new Error('A decision names the rules version it was made under.');
  return {
    kind: 'financing-finder-decision',
    version: 1,
    recordId,
    corrects,
    caseCode: caseData.caseCode,
    decidedAt: now.toISOString(),
    decidedBy: { officer, lender },
    programme: { id: programme.id, name: programme.name },
    outcome,
    amount: outcome === 'approve' ? Number(amount) || null : null,
    needs: outcome === 'notyet' ? needs || '' : null,
    rulesVersion,
    caseRulesVersion: caseData.rulesVersion,
    facts: Object.entries(facts).map(([field, f]) => ({ field, source: caseData.provenance?.[field] || 'applicant', said: f.said, status: f.status, verified: f.status === VERIFIED ? f.verified : null, document: f.document || null, requested: !!f.requested && f.status !== VERIFIED })),
    conditions: rows.map((r) => ({ field: r.field, rule: r.why, said: r.saidResult, verified: r.verifiedResult, basis: r.basis, final: r.final, override: r.override })),
    // Fingerprints only: the record never carries the photos themselves.
    documents: (caseData.attachments || []).map((a) => ({ id: a.id, docId: a.docId, type: a.type, fingerprint: a.fingerprint, state: reviews[a.id]?.state || 'seen', reason: reviews[a.id]?.reason || null })),
    messageToApplicant: message,
  };
}
