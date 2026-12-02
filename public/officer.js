import { match, fingerprint, isOpen, opensOnLabel, FIT, MAYBE, NO } from './engine.js';
import {
  makeCase, readCase, initialFacts, conditionRows, approvalBlockers, draftMessage, buildDecision,
  answerLabel, verifiedAnswers, checkAttachments, checklist, checkFact, uncheckFact, requestFact, cancelRequest, requestedNeeds, markReceived, factsDocumentCanConfirm, confirmFromDocument, approvalWaitsOn, makeAttachment, documentsStillNeeded, dataUrlBytes, REJECT_REASONS, SAID, SEEN, VERIFIED, OVERRIDE_REASONS,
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
  docFor: {}, // field -> document chosen for it
  docOther: {}, // field -> true when "Something else…" is chosen
  mismatch: null, // field whose "doesn't match" picker is open
  mismatchValue: null,
  rowError: null,
  reviews: {}, // attachment id -> { state: seen | accepted | rejected, reason }
  integrity: {}, // attachment id -> true when its fingerprint still matches
  error: '',
};

const SAMPLE = { need: 'equipment', hurricane: 'no', sector: 'manufacturing', amount: 500000, years: 2, revenue: 0, documents: ['id', 'trn'] };

const programme = () => state.rules.programmes.find((p) => p.id === state.programmeId);
const question = (field) => state.rules.questions.find((q) => q.id === field);
const resultText = (r) => (r === true ? 'Pass' : r === false ? 'Fail' : 'Not known');
const resultClass = (r) => (r === true ? 'pass' : r === false ? 'fail' : 'unknown');
const STATUS_LABEL = { [SAID]: 'Applicant said', [SEEN]: 'Document received', [VERIFIED]: 'Checked' };
const OUTCOME_LABEL = { approve: "Approved", notyet: "Not yet", decline: "Declined" };

async function loadCase(data) {
  state.caseData = readCase(data, state.rules);
  clearThumbs();
  state.reviews = {};
  state.integrity = await checkAttachments(state.caseData.attachments);
  state.facts = initialFacts(state.rules, state.caseData.answers);
  const best = match(state.rules, state.caseData.answers).find((m) => m.status !== NO);
  state.programmeId = (best || { programme: state.rules.programmes[0] }).programme.id;
  Object.assign(state, { docFor: {}, docOther: {}, mismatch: null, rowError: null, overrides: {}, editingOverride: null, outcome: null, amount: '', needs: '', message: '', messageEdited: false, records: [], error: '' });
  render();
}

function render(keepScroll = false) {
  const y = window.scrollY;
  root.replaceChildren();
  if (state.error) appendTo(root, h('p', { class: 'notice' }, state.error));
  if (!state.caseData) return renderLoader();
  const rows = conditionRows(programme(), state.facts, state.overrides);
  requestAnimationFrame(() => { if (keepScroll) window.scrollTo({ top: y }); });
  appendTo(root, caseHeader(), checklistSection(), documentsSection(), rulesSection(rows), decisionSection(rows), stickyBar(rows));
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
    await sampleDoc('bankStatements', 'Bank statement', ['Account: Sample Bakery', 'Deposits, last 12 months: J$9.8 million', 'Sample Bank']),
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
        h('label', {}, 'Officer', h('input', { type: 'text', id: 'officer-name', value: state.officer, placeholder: 'Your name', 'aria-invalid': fieldInvalid('officer'), oninput: (e) => { state.officer = e.target.value; if (e.target.value.trim()) clearRecordError('officer', e.target); } })),
        h('label', {}, 'Lender', h('input', { type: 'text', id: 'lender-name', value: state.lender, placeholder: 'e.g. JN Bank', 'aria-invalid': fieldInvalid('lender'), oninput: (e) => { state.lender = e.target.value; if (e.target.value.trim()) clearRecordError('lender', e.target); } })),
        h('label', {}, 'Programme to decide',
          h('select', { onchange: (e) => { state.programmeId = e.target.value; state.overrides = {}; state.editingOverride = null; state.messageEdited = false; render(); } },
            match(state.rules, verifiedAnswers(state.facts)).map((m) => h('option', { value: m.programme.id, selected: m.programme.id === state.programmeId },
              `${m.programme.name} — ${m.status === FIT ? 'fits' : m.status === MAYBE ? 'might fit' : 'does not fit'}${isOpen(m.programme) ? '' : ` (opens ${opensOnLabel(m.programme)})`}`)))))),
    !sameRules && h('p', { class: 'notice' },
      `This case was made under rules ${c.rulesVersion.fingerprint} (${c.rulesVersion.asOf}); you are checking it against ${state.rulesVersion.fingerprint} (${state.rulesVersion.asOf}). Results may differ from what the applicant saw.`));
}

// ---------- the checklist ----------

const STATE_ICON = { todo: '○', received: '◐', checked: '✓', differs: '!', requested: '?' };

function factValueControl(q, value, onChange) {
  if (q.type === 'multi') {
    const held = new Set(value || []);
    return h('div', { class: 'checks' }, q.options.map((o) => h('label', {},
      h('input', { type: 'checkbox', checked: held.has(o.value), onchange: (e) => {
        e.target.checked ? held.add(o.value) : held.delete(o.value);
        onChange(q.options.map((x) => x.value).filter((v) => held.has(v)));
      } }), ' ', o.label)));
  }
  return h('select', { 'aria-label': `What you found for ${q.text}`, onchange: (e) => onChange(q.options[Number(e.target.value)].value) },
    q.options.map((o, i) => h('option', { value: String(i), selected: o.value === value }, o.label)));
}

function factRow(row) {
  const q = state.rules.questions.find((x) => x.id === row.field);
  const p = programme();
  const said = answerLabel(state.rules, row.field, row.said);
  const found = answerLabel(state.rules, row.field, row.verified);
  const OTHER = '__other__';
  const clearError = () => {
    if (state.rowError?.field !== row.field) return;
    state.rowError = null;
    document.getElementById(`err-${row.field}`)?.remove();
    for (const el of document.querySelectorAll(`[data-doc-for="${row.field}"]`)) el.removeAttribute('aria-invalid');
  };
  const invalid = state.rowError?.field === row.field;
  const picked = () => state.docFor[row.field] ?? (row.suggest.inCase[0] || '');
  const docInput = () => {
    const other = state.docOther[row.field];
    const value = other ? OTHER : picked();
    return h('span', { class: 'doc-picker' },
      h('select', {
        'data-doc-for': row.field, 'aria-label': `Document you checked ${row.short} against`,
        'aria-invalid': invalid && !other ? 'true' : null, 'aria-describedby': invalid ? `err-${row.field}` : null,
        onchange: (e) => {
          if (e.target.value === OTHER) { state.docOther[row.field] = true; state.docFor[row.field] = ''; render(true); return; }
          state.docOther[row.field] = false;
          state.docFor[row.field] = e.target.value;
          clearError();
        },
      },
      h('option', { value: '', selected: value === '' }, 'Checked against…'),
      row.suggest.inCase.length > 0 && h('optgroup', { label: 'In this case' }, row.suggest.inCase.map((n) => h('option', { value: n, selected: value === n }, n))),
      row.suggest.branch.length > 0 && h('optgroup', { label: 'Seen at the branch' }, row.suggest.branch.map((n) => h('option', { value: n, selected: value === n }, n))),
      h('option', { value: OTHER, selected: other }, 'Something else…')),
      other && h('input', {
        type: 'text', 'data-doc-for': row.field, value: state.docFor[row.field] || '', placeholder: 'Site visit, phone call, letter…',
        'aria-label': `What you checked ${row.short} against`, 'aria-invalid': invalid ? 'true' : null,
        oninput: (e) => { state.docFor[row.field] = e.target.value; if (e.target.value.trim()) clearError(); },
      }));
  };
  const docChosen = () => (state.docOther[row.field] ? (state.docFor[row.field] || '') : picked()).trim();
  const check = (value) => {
    const document = docChosen();
    if (!document) { state.rowError = { field: row.field, text: 'Choose what you checked it against.' }; render(true); return; }
    checkFact(state.facts, row.field, { value, document });
    state.docOther[row.field] = false;
    Object.assign(state, { mismatch: null, rowError: null, messageEdited: false });
    render(true);
  };
  const open = row.state === 'todo' || row.state === 'received' || row.state === 'requested';
  const wouldConfirm = row.suggest.branch.slice(0, 2).join(' or ');
  return h('div', { class: `fact ${row.state}` },
    h('div', { class: 'fact-head' },
      h('p', { class: 'fact-title' },
        h('span', { class: `state-chip ${row.state}` }, h('span', { 'aria-hidden': 'true' }, STATE_ICON[row.state]), ' ', row.label),
        ' ', h('strong', {}, row.short)),
      h('span', { class: 'decides' }, row.relevant ? `Decides ${p.name}` : `Not needed for ${p.name}`)),
    h('div', { class: `compare ${row.state}` },
      h('div', { class: 'side said' },
        h('span', { class: 'side-label' }, 'Applicant said'),
        state.caseData.provenance?.[row.field] && h('span', { class: 'ai-tag small' },
          state.caseData.provenance[row.field] === 'ai-kept' ? 'AI suggested, applicant confirmed' : 'AI suggested, applicant changed'),
        h('span', { class: 'side-value' }, said)),
      h('span', { class: 'compare-mark', 'aria-hidden': 'true' }, row.state === 'differs' ? '≠' : row.state === 'checked' ? '=' : '→'),
      h('div', { class: 'side found' },
        h('span', { class: 'side-label' }, 'You found'),
        row.state === 'checked'
          ? [h('span', { class: 'side-value' }, '✓ Matches'), h('span', { class: 'side-doc' }, row.document)]
          : row.state === 'differs'
            ? [h('span', { class: 'side-value' }, found), h('span', { class: 'side-doc' }, row.document)]
            : h('span', { class: 'side-value empty' }, h('span', { 'aria-hidden': 'true' }, '—'), h('span', { class: 'visually-hidden' }, 'Not checked yet')))),
    row.state === 'received' && h('p', { class: 'fact-line' }, 'Attached: ', row.proving.map((d, i) => [i ? ', ' : '', d.name]), '. Open it under Documents below.'),
    row.state === 'todo' && !row.suggest.inCase.length && row.field !== 'documents' && h('p', { class: 'fact-line nothing' },
      'Nothing in this case confirms this yet.', wouldConfirm ? ` ${wouldConfirm} would.` : ''),
    row.state === 'requested' && h('p', { class: 'fact-line nothing' },
      'You asked the applicant for ', h('strong', {}, wouldConfirm || 'something that shows this'), '. It goes in the "Not yet" message. When it comes in, check it here.'),
    open && state.mismatch !== row.field && h('div', { class: 'fact-actions' },
      docInput(),
      h('button', { class: 'primary small', onclick: () => check(undefined) }, '✓ Checked, it matches'),
      h('button', { class: 'link', onclick: () => { state.mismatch = row.field; state.mismatchValue = structuredClone(row.said); render(true); } }, "Doesn't match?"),
      row.state === 'requested'
        ? h('button', { class: 'link', onclick: () => { cancelRequest(state.facts, row.field); state.messageEdited = false; render(true); } }, 'Cancel the request')
        : !row.suggest.inCase.length && h('button', { class: 'link', onclick: () => { requestFact(state.facts, row.field); state.rowError = null; state.messageEdited = false; render(true); } }, 'Ask the applicant for it')),
    open && state.mismatch === row.field && h('div', { class: 'fact-actions mismatch' },
      h('p', {}, h('strong', {}, 'What does the document say?')),
      factValueControl(q, state.mismatchValue, (v) => { state.mismatchValue = v; }),
      docInput(),
      h('button', { class: 'primary small', onclick: () => check(state.mismatchValue) }, 'Save what you found'),
      h('button', { class: 'link', onclick: () => { state.mismatch = null; render(true); } }, 'Cancel')),
    state.rowError?.field === row.field && h('p', { class: 'row-error', role: 'alert', id: `err-${row.field}` }, state.rowError.text),
    !open && h('div', { class: 'fact-actions' },
      row.state === 'differs' && h('a', { class: 'link', href: '#rules' }, 'See what it changes in the rules'),
      h('button', { class: 'link', onclick: () => { uncheckFact(state.rules, state.facts, row.field); state.messageEdited = false; render(true); } }, 'Undo')));
}

// Stays at the bottom of the screen: where the case stands, and a way to the decision.
function stickyBar(rows) {
  const c = checklist(state.rules, programme(), state.facts, state.caseData.attachments, state.reviews).counts;
  const waits = approvalWaitsOn(state.rules, rows);
  return h('div', { class: 'sticky-status noprint', role: 'status' },
    h('span', { class: 'sticky-progress' }, h('strong', {}, `${c.checked} of ${c.relevant} checked`),
      c.differs ? ` · ${c.differs} ${c.differs === 1 ? 'differs' : 'differ'}` : '', c.requested ? ` · ${c.requested} asked for` : ''),
    h('span', { class: 'sticky-waits' }, waits.length ? `Approve waits on: ${waits.join(', ')}` : 'Approval is open'),
    h('a', { class: 'button secondary small', href: '#decision' }, 'Go to decision'));
}

function checklistSection() {
  const atts = state.caseData.attachments;
  const c = checklist(state.rules, programme(), state.facts, atts, state.reviews);
  const n = c.counts;
  const seg = (count, cls) => count > 0 && h('span', { class: `seg ${cls}`, style: `flex:${count}` });
  return h('section', { class: 'card checklist' },
    h('div', { class: 'checklist-head' },
      h('h2', {}, 'Checklist'),
      h('p', { class: 'muted' }, `${n.checked} of ${n.relevant} checked for ${programme().name}`)),
    h('div', { class: 'segbar', role: 'img', 'aria-label': `${n.checked} checked, ${n.differs} differ, ${n.requested} asked for, ${n.open} still need you` },
      seg(n.checked, 'checked'), seg(n.differs, 'differs'), seg(n.requested, 'requested'), seg(n.open, 'open')),
    h('p', { class: 'checklist-counts' },
      h('span', {}, '✓ ', `${n.checked} checked`), h('span', {}, '! ', `${n.differs} ${n.differs === 1 ? 'differs' : 'differ'}`),
      n.requested > 0 && h('span', {}, '? ', `${n.requested} asked for`), h('span', {}, '○ ', `${n.open} still need you`)),
    c.needs.length
      ? [h('h3', { class: 'group' }, 'Needs you'), c.needs.map(factRow)]
      : h('p', { class: 'ok-line' }, `Every fact ${programme().name} depends on is checked.`),
    c.done.length > 0 && h('details', { class: 'group' }, h('summary', {}, `Done (${c.done.length})`), c.done.map(factRow)),
    c.notNeeded.length > 0 && h('details', { class: 'group' }, h('summary', {}, `Not needed for ${programme().name} (${c.notNeeded.length})`), c.notNeeded.map(factRow)));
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
      ? 'Photos the applicant added to the case. Open each one, then accept it or say why not. Accepting one can check the facts it shows, in the checklist above.'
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
        review.state === 'accepted' && (() => {
          const can = factsDocumentCanConfirm(state.rules, state.facts, a);
          if (!can.length) return null;
          const shorts = can.map((f) => state.rules.questions.find((q) => q.id === f)?.short || f);
          return h('div', { class: 'confirm-from-doc' },
            h('p', {}, `This document can confirm: ${shorts.join(', ')}.`),
            h('button', { class: 'secondary small', onclick: () => { confirmFromDocument(state.rules, state.facts, a); state.messageEdited = false; render(true); } }, 'Mark these checked'));
        })(),
        review.state === 'rejected' && h('label', { class: 'block' }, 'Why',
          h('select', { onchange: (e) => { state.reviews[a.id] = { state: 'rejected', reason: e.target.value }; state.messageEdited = false; render(); } },
            REJECT_REASONS.map((r) => h('option', { value: r, selected: review.reason === r }, r)))));
    })),
    missing.length > 0 && h('p', {}, h('strong', {}, `Not provided for ${programme().name}: `), missing.map(docName).join(', ')));
}

// ---------- rules ----------

function overrideField(draft, key, label, placeholder, message) {
  const bad = !!draft.errors?.[key];
  const id = `override-${key}-err`;
  return h('label', {}, label,
    h('input', {
      type: 'text', value: draft[key], placeholder, 'data-field': key,
      'aria-invalid': bad ? 'true' : null, 'aria-describedby': bad ? id : null,
      oninput: (e) => {
        draft[key] = e.target.value;
        if (draft.errors?.[key] && e.target.value.trim()) {
          draft.errors[key] = false;
          e.target.removeAttribute('aria-invalid');
          document.getElementById(id)?.remove();
        }
      },
    }),
    bad && h('span', { class: 'row-error', id, role: 'alert' }, message));
}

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
    overrideField(draft, 'note', 'Why, in your words', 'What makes the rule wrong for this case', 'Write why you are overriding this rule.'),
    overrideField(draft, 'evidence', 'Evidence', 'Document, site visit, DBJ email…', 'Name the evidence you are relying on.'),
    h('div', { class: 'row' },
      h('button', { class: 'primary small', onclick: () => {
        draft.errors = {
          note: !draft.note.trim(),
          evidence: !draft.evidence.trim(),
        };
        if (draft.errors.note || draft.errors.evidence) {
          render(true);
          document.querySelector(`.override-form [data-field="${draft.errors.note ? 'note' : 'evidence'}"]`)?.focus();
          return;
        }
        state.overrides[r.index] = { result: draft.result, reason: draft.reason, note: draft.note.trim(), evidence: draft.evidence.trim() };
        state.editingOverride = null; state.error = ''; state.messageEdited = false; render();
      } }, 'Save override'),
      ' ',
      h('button', { class: 'secondary small', onclick: () => { state.editingOverride = null; render(); } }, 'Cancel')));
}

function rulesSection(rows) {
  const p = programme();
  return h('section', { class: 'card' },
    h('h2', { id: 'rules' }, `Rules: ${p.name}`),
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
      if (value === 'notyet' && !state.needs.trim()) {
        // Requested documents first; a missing document already asked for is not listed twice.
        const asked = requestedNeeds(state.rules, state.facts);
        const missing = documentsStillNeeded(state.rules, programme(), state.caseData.attachments, state.reviews)
          .filter((m) => !asked.some((r) => r.startsWith(m)));
        state.needs = [...asked, ...missing].join(', ');
      }
      state.messageEdited = false;
      render();
    },
  }, label);

  const last = state.records[state.records.length - 1];
  return h('section', { class: 'card' },
    h('h2', { id: 'decision' }, 'Decision'),
    blockers.length
      ? h('div', {},
        h('p', { class: 'waits-on' }, h('strong', {}, 'Approve waits on: '), approvalWaitsOn(state.rules, rows).join(', ')),
        h('details', {}, h('summary', {}, 'Why, rule by rule'),
          h('ul', { class: 'reasons' }, blockers.map((b) => h('li', { class: 'missing' }, b
            .replace('Rests only on what the applicant said: ', 'Not checked yet: '))))))
      : h('p', { class: 'ok-line' }, 'Every rule passes on checked facts or a recorded override. Approval is open.'),
    h('div', { class: 'outcomes' },
      outcomeButton('approve', 'Approve', blockers.length > 0),
      outcomeButton('notyet', 'Not yet: needs something'),
      outcomeButton('decline', 'Decline')),
    state.outcome === 'approve' && h('label', { class: 'block' }, 'Approved amount (J$)',
      h('input', { type: 'number', min: '1', step: '1000', value: state.amount, 'aria-invalid': fieldInvalid('amount'), oninput: (e) => { state.amount = e.target.value; if (Number(e.target.value) > 0) clearRecordError('amount', e.target); }, onchange: () => { state.messageEdited = false; render(true); } })),
    state.outcome === 'notyet' && h('label', { class: 'block' }, 'What is still needed',
      h('input', { type: 'text', value: state.needs, placeholder: 'e.g. a clear photo of your TCC', oninput: (e) => { state.needs = e.target.value; }, onchange: () => { state.messageEdited = false; render(); } })),
    state.outcome && [
      h('label', { class: 'block' }, 'Message to the applicant (drafted from the rules; edit if you need to)',
        h('textarea', { rows: '10', oninput: (e) => { state.message = e.target.value; state.messageEdited = true; } }, state.message)),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => record(rows) }, last ? 'Record a correcting decision' : 'Record decision'),
        state.recordError && h('div', { class: 'record-error', id: 'record-error', role: 'alert' },
          h('p', { class: 'row-error' }, state.recordError.text),
          state.recordError.fields.some((f) => f === 'officer' || f === 'lender') && h('button', { class: 'link', onclick: () => {
            const el = document.getElementById(state.recordError.fields.includes('officer') ? 'officer-name' : 'lender-name');
            el?.scrollIntoView({ block: 'center' }); el?.focus();
          } }, 'Go to the officer and lender boxes')),
        state.messageEdited && [' ', h('button', { class: 'secondary small', onclick: () => { state.messageEdited = false; render(); } }, 'Redraft message')]),
    ],
    last && h('div', { class: 'recorded' },
      h('p', {}, h('strong', {}, `Recorded ${last.recordId}`), ` — ${OUTCOME_LABEL[last.outcome]} for ${last.programme.name}, by ${last.decidedBy.officer} (${last.decidedBy.lender}), under rules ${last.rulesVersion.fingerprint}.`,
        last.corrects && ` Corrects ${last.corrects}.`),
      h('p', { class: 'muted' }, 'Saved as a file. A record is never edited: a change is a new record that names the one it corrects.')));
}

function record(rows) {
  // Say what is missing next to the button, not at the top of the page.
  const missing = [];
  if (!state.officer.trim()) missing.push('officer');
  if (!state.lender.trim()) missing.push('lender');
  if (state.outcome === 'approve' && !(Number(state.amount) > 0)) missing.push('amount');
  if (missing.length) {
    state.recordError = { fields: missing, text: missingText(missing) };
    render(true);
    return;
  }
  state.recordError = null;
  try {
    const last = state.records[state.records.length - 1];
    const facts = markReceived(state.rules, structuredClone(state.facts), state.caseData.attachments, state.reviews);
    const rec = buildDecision({
      caseData: state.caseData, rulesVersion: state.rulesVersion, programme: programme(), facts, rows,
      outcome: state.outcome, officer: state.officer.trim(), lender: state.lender.trim(), amount: state.amount, needs: state.needs.trim(),
      message: state.message, corrects: last ? last.recordId : null, reviews: state.reviews,
    });
    if (rec.outcome === 'approve' && !rec.amount) throw new Error('Enter the approved amount.');
    downloadJSON(`${rec.caseCode}-${rec.recordId}.json`, rec);
    state.records.push(rec);
    state.error = '';
  } catch (err) {
    state.recordError = { fields: [], text: err.message };
  }
  render(true);
}

function missingText(missing) {
  const words = { officer: 'your name (Officer)', lender: 'your lender', amount: 'the approved amount' };
  const list = missing.map((m) => words[m]);
  return `Before recording, add ${list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0]}.`;
}

const fieldInvalid = (name) => (state.recordError?.fields || []).includes(name) ? 'true' : null;
function clearRecordError(name, input) {
  if (!state.recordError) return;
  state.recordError.fields = state.recordError.fields.filter((f) => f !== name);
  input.removeAttribute('aria-invalid');
  if (!state.recordError.fields.length) { state.recordError = null; document.getElementById('record-error')?.remove(); return; }
  // Keep the message true as each box is filled.
  state.recordError.text = missingText(state.recordError.fields);
  const p = document.querySelector('#record-error .row-error');
  if (p) p.textContent = state.recordError.text;
  if (!state.recordError.fields.some((f) => f === 'officer' || f === 'lender')) document.querySelector('#record-error .link')?.remove();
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
