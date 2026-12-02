import { match, fingerprint, isOpen, opensOnLabel, FIT, MAYBE, NO } from './engine.js';
import {
  makeCase, readCase, initialFacts, conditionRows, approvalBlockers, draftMessage, buildDecision,
  answerLabel, verifiedAnswers, checkAttachments, makeAttachment, documentsStillNeeded, dataUrlBytes, REJECT_REASONS, SAID, SEEN, VERIFIED, OVERRIDE_REASONS,
} from './case.js';
import { h, appendTo, downloadJSON } from './dom.js';
import { attachmentUrl, sizeLabel } from './photos.js';

const root = document.getElementById('officer');
const state = {
  rules: null,
  rulesVersion: null,
  caseData: null,
  facts: null,
  programmeId: null,
  overrides: {}, // condition index -> { result, reason, note, evidence }
  editingOverride: null,
  officer: '',
  lender: '',
  outcome: null,
  amount: '',
  needs: '',
  message: '',
  messageEdited: false,
  records: [], // decisions recorded this session, newest last
  reviews: {}, // attachment id -> { state: seen | accepted | rejected, reason }
  integrity: {}, // attachment id -> true when its fingerprint still matches
  error: '',
};

const SAMPLE = { need: 'equipment', hurricane: 'no', sector: 'manufacturing', amount: 500000, years: 2, revenue: 0, documents: ['id', 'trn'] };

const programme = () => state.rules.programmes.find((p) => p.id === state.programmeId);
const question = (field) => state.rules.questions.find((q) => q.id === field);
const resultText = (r) => (r === true ? 'Pass' : r === false ? 'Fail' : 'Not known');
const resultClass = (r) => (r === true ? 'pass' : r === false ? 'fail' : 'unknown');
const STATUS_LABEL = { [SAID]: 'Said', [SEEN]: 'Seen', [VERIFIED]: 'Verified' };
const OUTCOME_LABEL = { approve: "Approved", notyet: "Not yet", decline: "Declined" };

async function loadCase(data) {
  state.caseData = readCase(data, state.rules);
  clearThumbs();
  state.reviews = {};
  state.integrity = await checkAttachments(state.caseData.attachments);
  state.facts = initialFacts(state.rules, state.caseData.answers);
  const best = match(state.rules, state.caseData.answers).find((m) => m.status !== NO);
  state.programmeId = (best || { programme: state.rules.programmes[0] }).programme.id;
  Object.assign(state, { overrides: {}, editingOverride: null, outcome: null, amount: '', needs: '', message: '', messageEdited: false, records: [], error: '' });
  render();
}

function render() {
  root.replaceChildren();
  if (state.error) appendTo(root, h('p', { class: 'notice' }, state.error));
  if (!state.caseData) return renderLoader();
  const rows = conditionRows(programme(), state.facts, state.overrides);
  appendTo(root, caseHeader(), factsSection(), documentsSection(), rulesSection(rows), decisionSection(rows));
}

// ---------- loading ----------

function renderLoader() {
  const input = h('input', {
    type: 'file', accept: 'application/json,.json', id: 'casefile',
    onchange: async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try { await loadCase(JSON.parse(await file.text())); }
      catch (err) { state.error = err.message || 'That file could not be read.'; render(); }
    },
  });
  appendTo(root,
    h('div', { class: 'card' },
      h('h2', {}, 'Open a case'),
      h('p', {}, 'The applicant sends a case file from their results ("Send to my loan officer"), usually by WhatsApp or email. Open it here to check their answers against documents and decide.'),
      h('label', { class: 'file', for: 'casefile' }, 'Choose case file'), input,
      h('p', { class: 'muted' }, 'No file to hand?'),
      h('button', { class: 'secondary', onclick: openSample }, 'Open a sample case (a baker who needs an oven)')));
}

// The sample carries two drawn stand-in documents, clearly marked as samples.
async function sampleDoc(docId, title, lines) {
  const c = document.createElement('canvas');
  c.width = 900; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, 900, 600);
  g.strokeStyle = '#8a1c1c'; g.lineWidth = 6; g.strokeRect(20, 20, 860, 560);
  g.fillStyle = '#1d1b18'; g.font = 'bold 44px Georgia'; g.fillText(title, 60, 110);
  g.font = '28px system-ui'; lines.forEach((l, i) => g.fillText(l, 60, 190 + i * 50));
  g.fillStyle = '#8a1c1c'; g.font = 'bold 30px system-ui'; g.fillText('SAMPLE — NOT A REAL DOCUMENT', 60, 540);
  return makeAttachment({ docId, type: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8) });
}

async function openSample() {
  const attachments = [
    await sampleDoc('trn', 'Taxpayer Registration Number', ['Name: Sample Baker', 'TRN: 000-000-000', 'Issued by TAJ']),
    await sampleDoc('tcc', 'Tax Compliance Certificate', ['Business: Sample Bakery', 'Valid until: 1 January 2026', 'Issued by TAJ']),
  ];
  await loadCase(makeCase({ rules: state.rules, rulesFingerprint: state.rulesVersion.fingerprint, answers: SAMPLE, attachments }));
}

// ---------- header ----------

function caseHeader() {
  const c = state.caseData;
  const sameRules = c.rulesVersion.fingerprint === state.rulesVersion.fingerprint;
  return h('section', { class: 'card' },
    h('div', { class: 'headrow' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Case'),
        h('h2', { class: 'code' }, c.caseCode),
        h('p', { class: 'muted' }, `Received ${new Date(c.createdAt).toLocaleString()}`)),
      h('div', { class: 'fields' },
        h('label', {}, 'Officer', h('input', { type: 'text', value: state.officer, placeholder: 'Your name', oninput: (e) => { state.officer = e.target.value; } , onchange: render })),
        h('label', {}, 'Lender', h('input', { type: 'text', value: state.lender, placeholder: 'e.g. JN Bank', oninput: (e) => { state.lender = e.target.value; }, onchange: render })),
        h('label', {}, 'Programme to decide',
          h('select', { onchange: (e) => { state.programmeId = e.target.value; state.overrides = {}; state.editingOverride = null; state.messageEdited = false; render(); } },
            match(state.rules, verifiedAnswers(state.facts)).map((m) => h('option', { value: m.programme.id, selected: m.programme.id === state.programmeId },
              `${m.programme.name} — ${m.status === FIT ? 'fits' : m.status === MAYBE ? 'might fit' : 'does not fit'}${isOpen(m.programme) ? '' : ` (opens ${opensOnLabel(m.programme)})`}`)))))),
    !sameRules && h('p', { class: 'notice' },
      `This case was made under rules ${c.rulesVersion.fingerprint} (${c.rulesVersion.asOf}); you are checking it against ${state.rulesVersion.fingerprint} (${state.rulesVersion.asOf}). Results may differ from what the applicant saw.`));
}

// ---------- facts ----------

function valueControl(q, fact) {
  const disabled = fact.status === SAID;
  if (q.type === 'multi') {
    const held = new Set(fact.verified || []);
    return h('div', { class: 'checks' }, q.options.map((o) => h('label', {},
      h('input', { type: 'checkbox', checked: held.has(o.value), disabled, onchange: (e) => {
        e.target.checked ? held.add(o.value) : held.delete(o.value);
        fact.verified = q.options.map((x) => x.value).filter((v) => held.has(v));
        state.messageEdited = false;
        render();
      } }), ' ', o.label)));
  }
  return h('select', { disabled, 'aria-label': `Verified value for ${q.text}`, onchange: (e) => {
    const opt = q.options[Number(e.target.value)];
    fact.verified = opt.value;
    state.messageEdited = false;
    render();
  } }, q.options.map((o, i) => h('option', { value: String(i), selected: o.value === fact.verified }, o.label)));
}

function factsSection() {
  return h('section', { class: 'card' },
    h('h2', {}, 'Facts'),
    h('p', { class: 'muted' }, 'Every answer starts as Said: the applicant told us. Mark it Seen when a document is attached, and Verified once you have checked it against a named document. Only Verified facts change the result, and nothing is approved on a Said fact alone.'),
    h('div', { class: 'table' },
      h('div', { class: 'tr th' }, h('span', {}, 'Question'), h('span', {}, 'Applicant said'), h('span', {}, 'Status'), h('span', {}, 'Verified value'), h('span', {}, 'Checked against')),
      state.rules.questions.map((q) => {
        const f = state.facts[q.id];
        const differs = f.status === VERIFIED && JSON.stringify(f.verified) !== JSON.stringify(f.said);
        return h('div', { class: `tr ${differs ? 'differs' : ''}` },
          h('span', { class: 'q' }, q.text),
          h('span', {}, answerLabel(state.rules, q.id, f.said)),
          h('span', {},
            h('select', { class: `status ${f.status}`, 'aria-label': `Status for ${q.text}`, onchange: (e) => { f.status = e.target.value; state.messageEdited = false; render(); } },
              [SAID, SEEN, VERIFIED].map((s) => h('option', { value: s, selected: f.status === s }, STATUS_LABEL[s])))),
          h('span', {}, valueControl(q, f), differs && h('small', { class: 'differs-note' }, 'Differs from what was said')),
          h('span', {}, h('input', { type: 'text', value: f.document, disabled: f.status === SAID, placeholder: f.status === SAID ? '—' : 'e.g. COJ certificate', list: 'accepted-docs', 'aria-label': `Document for ${q.text}`, oninput: (e) => { f.document = e.target.value; } })));
      })));
}

// ---------- documents ----------

const thumbs = new Map();
function docUrl(a) {
  if (!thumbs.has(a.id)) thumbs.set(a.id, attachmentUrl(a, dataUrlBytes));
  return thumbs.get(a.id);
}
function clearThumbs() {
  for (const url of thumbs.values()) URL.revokeObjectURL(url);
  thumbs.clear();
}

function documentsSection() {
  const atts = state.caseData.attachments;
  const docName = (id) => state.rules.documents[id]?.name || id;
  const asked = programme().documents || [];
  const missing = asked.filter((id) => !atts.some((a) => a.docId === id));
  const accepted = [...new Set(atts.filter((a) => state.reviews[a.id]?.state === 'accepted').map((a) => docName(a.docId)))];
  return h('section', { class: 'card' },
    h('h2', {}, 'Documents'),
    h('p', { class: 'muted' }, atts.length
      ? 'Photos the applicant added to the case. Open each one, then accept it or say why not. Accepted documents appear as suggestions under "Checked against" above.'
      : 'The applicant added no photos to this case. Ask for the documents below at the branch.'),
    h('datalist', { id: 'accepted-docs' }, accepted.map((n) => h('option', { value: n }))),
    atts.length > 0 && h('div', { class: 'doc-grid' }, atts.map((a) => {
      const review = state.reviews[a.id] || { state: 'seen', reason: '' };
      const intact = state.integrity[a.id];
      return h('article', { class: `doc ${review.state}` },
        h('a', { href: docUrl(a), target: '_blank', rel: 'noopener', class: 'doc-view', 'aria-label': `Open ${docName(a.docId)}` },
          a.type === 'application/pdf' ? h('div', { class: 'pdf-thumb' }, 'PDF · open') : h('img', { src: docUrl(a), alt: docName(a.docId) })),
        h('h3', {}, docName(a.docId)),
        h('p', { class: 'source' }, `${sizeLabel(a.bytes)} · added ${new Date(a.addedAt).toLocaleString()} · fingerprint ${a.fingerprint}`),
        intact
          ? h('p', { class: 'ok-line small' }, 'Unchanged since the applicant added it')
          : h('p', { class: 'notice' }, 'This file has changed since it was added. Do not rely on it; ask for it again.'),
        h('label', { class: 'block' }, 'Your review',
          h('select', { 'aria-label': `Review of ${docName(a.docId)}`, onchange: (e) => {
            const next = e.target.value;
            state.reviews[a.id] = { state: next, reason: next === 'rejected' ? REJECT_REASONS[0] : '' };
            state.messageEdited = false;
            render();
          } },
          [['seen', 'Seen, not yet checked'], ['accepted', 'Accepted'], ['rejected', 'Rejected']].map(([v, l]) => h('option', { value: v, selected: review.state === v }, l)))),
        review.state === 'rejected' && h('label', { class: 'block' }, 'Why',
          h('select', { onchange: (e) => { state.reviews[a.id] = { state: 'rejected', reason: e.target.value }; state.messageEdited = false; render(); } },
            REJECT_REASONS.map((r) => h('option', { value: r, selected: review.reason === r }, r)))));
    })),
    missing.length > 0 && h('p', {}, h('strong', {}, `Not provided for ${programme().name}: `), missing.map(docName).join(', ')));
}

// ---------- rules ----------

function overrideForm(r) {
  const draft = state.editingOverride;
  return h('div', { class: 'override-form' },
    h('p', {}, h('strong', {}, 'Override this rule.'), ' The rule result stays on the record beside yours.'),
    h('label', {}, 'Your result ',
      h('select', { onchange: (e) => { draft.result = e.target.value === 'pass'; } },
        h('option', { value: 'pass', selected: draft.result === true }, 'Pass'),
        h('option', { value: 'fail', selected: draft.result === false }, 'Fail'))),
    h('label', {}, 'Reason ',
      h('select', { onchange: (e) => { draft.reason = e.target.value; } },
        OVERRIDE_REASONS.map((x) => h('option', { value: x, selected: draft.reason === x }, x)))),
    h('label', {}, 'Why, in your words', h('input', { type: 'text', value: draft.note, oninput: (e) => { draft.note = e.target.value; } })),
    h('label', {}, 'Evidence', h('input', { type: 'text', value: draft.evidence, placeholder: 'Document, site visit, DBJ email…', oninput: (e) => { draft.evidence = e.target.value; } })),
    h('div', { class: 'row' },
      h('button', { class: 'primary small', onclick: () => {
        if (!draft.note.trim() || !draft.evidence.trim()) { state.error = 'An override needs your reason in words and the evidence.'; render(); return; }
        state.overrides[r.index] = { result: draft.result, reason: draft.reason, note: draft.note.trim(), evidence: draft.evidence.trim() };
        state.editingOverride = null; state.error = ''; state.messageEdited = false; render();
      } }, 'Save override'),
      ' ',
      h('button', { class: 'secondary small', onclick: () => { state.editingOverride = null; render(); } }, 'Cancel')));
}

function rulesSection(rows) {
  const p = programme();
  return h('section', { class: 'card' },
    h('h2', {}, `Rules: ${p.name}`),
    h('p', { class: 'muted' }, 'Each rule runs twice: on what the applicant said, and on what you have verified. A changed result is highlighted. A pass drawn with a dashed border rests only on what was said.'),
    h('p', { class: 'source' }, p.confirmed === false ? 'Some details of this programme are not yet confirmed. ' : '',
      'Rule source: ', h('a', { href: p.source, target: '_blank', rel: 'noopener' }, p.source)),
    rows.map((r) => h('div', { class: `rule ${r.changed ? 'changed' : ''} ${r.restsOnSaid ? 'on-said' : ''}` },
      h('div', { class: 'rule-head' },
        h('strong', {}, r.final === false ? r.whyNot : r.why),
        h('span', { class: 'muted' }, ` · ${question(r.field)?.text || r.field}`)),
      h('div', { class: 'rule-results' },
        h('span', {}, 'On what was said: ', h('b', { class: resultClass(r.saidResult) }, resultText(r.saidResult))),
        h('span', {}, 'On what is verified: ', h('b', { class: resultClass(r.verifiedResult) }, resultText(r.verifiedResult))),
        h('span', {}, 'Based on: ', h('b', {}, STATUS_LABEL[r.basis])),
        r.changed && h('span', { class: 'tag-changed' }, 'Changed after checking')),
      r.override
        ? h('div', { class: 'override-note' },
          h('b', {}, `Overridden to ${resultText(r.override.result)}`), ` (rule says ${resultText(r.verifiedResult)}). ${r.override.reason}: ${r.override.note}. Evidence: ${r.override.evidence}. `,
          h('button', { class: 'link', onclick: () => { delete state.overrides[r.index]; state.messageEdited = false; render(); } }, 'Remove override'))
        : state.editingOverride?.index === r.index
          ? overrideForm(r)
          : h('button', { class: 'link', onclick: () => { state.editingOverride = { index: r.index, result: r.verifiedResult !== true, reason: OVERRIDE_REASONS[0], note: '', evidence: '' }; render(); } }, 'Override'))));
}

// ---------- decision ----------

function decisionSection(rows) {
  const p = programme();
  const blockers = approvalBlockers(rows);
  if (state.outcome === 'approve' && blockers.length) state.outcome = null;
  if (state.outcome && !state.messageEdited) {
    state.message = draftMessage({ rules: state.rules, programme: p, outcome: state.outcome, rows, facts: state.facts, amount: state.amount, needs: state.needs });
  }
  const outcomeButton = (value, label, disabled = false) => h('button', {
    class: `option outcome ${state.outcome === value ? 'on' : ''}`, 'aria-pressed': String(state.outcome === value), disabled,
    onclick: () => {
      state.outcome = value;
      if (value === 'notyet' && !state.needs.trim()) state.needs = documentsStillNeeded(state.rules, programme(), state.caseData.attachments, state.reviews).join(', ');
      state.messageEdited = false;
      render();
    },
  }, label);

  const last = state.records[state.records.length - 1];
  return h('section', { class: 'card' },
    h('h2', {}, 'Decision'),
    blockers.length
      ? h('div', {}, h('p', {}, h('strong', {}, 'Approval is not open yet:')),
        h('ul', { class: 'reasons' }, blockers.map((b) => h('li', { class: 'missing' }, b))))
      : h('p', { class: 'ok-line' }, 'Every rule passes on verified facts or a recorded override. Approval is open.'),
    h('div', { class: 'outcomes' },
      outcomeButton('approve', 'Approve', blockers.length > 0),
      outcomeButton('notyet', 'Not yet: needs something'),
      outcomeButton('decline', 'Decline')),
    state.outcome === 'approve' && h('label', { class: 'block' }, 'Approved amount (J$)',
      h('input', { type: 'number', min: '1', step: '1000', value: state.amount, oninput: (e) => { state.amount = e.target.value; }, onchange: () => { state.messageEdited = false; render(); } })),
    state.outcome === 'notyet' && h('label', { class: 'block' }, 'What is still needed',
      h('input', { type: 'text', value: state.needs, placeholder: 'e.g. a clear photo of your TCC', oninput: (e) => { state.needs = e.target.value; }, onchange: () => { state.messageEdited = false; render(); } })),
    state.outcome && [
      h('label', { class: 'block' }, 'Message to the applicant (drafted from the rules; edit if you need to)',
        h('textarea', { rows: '10', oninput: (e) => { state.message = e.target.value; state.messageEdited = true; } }, state.message)),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => record(rows) }, last ? 'Record a correcting decision' : 'Record decision'),
        state.messageEdited && [' ', h('button', { class: 'secondary small', onclick: () => { state.messageEdited = false; render(); } }, 'Redraft message')]),
    ],
    last && h('div', { class: 'recorded' },
      h('p', {}, h('strong', {}, `Recorded ${last.recordId}`), ` — ${OUTCOME_LABEL[last.outcome]} for ${last.programme.name}, by ${last.decidedBy.officer} (${last.decidedBy.lender}), under rules ${last.rulesVersion.fingerprint}.`,
        last.corrects && ` Corrects ${last.corrects}.`),
      h('p', { class: 'muted' }, 'Saved as a file. A record is never edited: a change is a new record that names the one it corrects.')));
}

function record(rows) {
  try {
    const last = state.records[state.records.length - 1];
    const rec = buildDecision({
      caseData: state.caseData, rulesVersion: state.rulesVersion, programme: programme(), facts: state.facts, rows,
      outcome: state.outcome, officer: state.officer.trim(), lender: state.lender.trim(), amount: state.amount, needs: state.needs.trim(),
      message: state.message, corrects: last ? last.recordId : null, reviews: state.reviews,
    });
    if (rec.outcome === 'approve' && !rec.amount) throw new Error('Enter the approved amount.');
    downloadJSON(`${rec.caseCode}-${rec.recordId}.json`, rec);
    state.records.push(rec);
    state.error = '';
  } catch (err) {
    state.error = err.message;
  }
  render();
}

async function start() {
  try {
    const text = await (await fetch('rules.json', { cache: 'no-store' })).text();
    state.rules = JSON.parse(text);
    state.rulesVersion = { asOf: state.rules.asOf, fingerprint: await fingerprint(text) };
    document.getElementById('asof').textContent = state.rules.asOf;
    document.getElementById('fp').textContent = state.rulesVersion.fingerprint;
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    render();
  } catch (err) {
    root.replaceChildren(h('p', {}, 'The rules could not load. Please refresh the page.'));
    console.error(err);
  }
}

start();
