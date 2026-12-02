import { match, lendersFor, documentChecklist, nearMisses, fingerprint, isOpen, opensOnLabel, FIT, NO } from './engine.js';
import { makeCase, newCaseCode, dataUrlBytes, MAX_ATTACHMENTS } from './case.js';
import { fileToAttachment, attachmentUrl, sizeLabel } from './photos.js';
import * as store from './store.js';
import * as speech from './speech.js';
import { h, appendTo, downloadJSON } from './dom.js';

const app = document.getElementById('app');
// step -1 is the welcome screen; steps 0..n-1 are questions; n is the results.
// editing: the person came from the results to change one answer, so they go straight back.
const state = { rules: null, step: -1, answers: {}, editing: false, attachments: [], photoError: '', busy: false, lastCaseCode: null, sentSignature: null, sendNote: '', resume: null, saveOk: false, cleared: false };

// Appends to the page, skipping the null, undefined and false left by optional parts.
const add = (...nodes) => appendTo(app, ...nodes);

const results = () => state.rules.questions.length;
const questionIndex = (field) => state.rules.questions.findIndex((q) => q.id === field);

function goTo(step, editing = false) {
  state.step = step;
  state.editing = editing;
  render();
}

// After an answer: back to the results when changing one answer, else the next question.
function advance() {
  goTo(state.editing ? results() : state.step + 1);
}

function render(keepScroll = false) {
  const y = window.scrollY;
  app.replaceChildren();
  if (state.step < 0) renderWelcome();
  else if (state.step < results()) renderQuestion(state.rules.questions[state.step]);
  else renderResults();
  if (!keepScroll) speech.stop();
  app.prepend(...topBar());
  if (!keepScroll) {
    const heading = app.querySelector('h2');
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  }
  window.scrollTo({ top: keepScroll ? y : 0 });
  saveSoon();
  renderSaveNote();
}

// ---------- read aloud, and the no-signal note ----------

function topBar() {
  const bits = [];
  if (!navigator.onLine) {
    bits.push(h('p', { class: 'offline', role: 'status' }, 'No signal right now. The finder still works, and your answers are saved on this phone.'));
  }
  if (speech.canSpeak()) {
    const label = speech.isSpeaking() ? 'Stop reading' : 'Read this to me';
    bits.push(h('div', { class: 'readbar noprint' },
      h('button', { class: 'secondary small', 'aria-pressed': String(speech.isSpeaking()), onclick: toggleRead }, label)));
  }
  return bits;
}

function toggleRead() {
  if (speech.isSpeaking()) { speech.stop(); render(true); return; }
  speech.speak(screenWords(), () => render(true));
  render(true);
}

// What the current screen says, in reading order.
function screenWords() {
  if (state.step < 0) {
    const w = state.rules.welcome;
    return state.resume ? [app.querySelector('h2')?.textContent, app.querySelector('p')?.textContent] : [w.title, ...w.lines];
  }
  if (state.step < results()) {
    const q = state.rules.questions[state.step];
    return [q.text, q.help, ...q.options.map((o, i) => `Choice ${i + 1}: ${o.label}.${o.hint ? ' ' + o.hint + '.' : ''}`)];
  }
  const words = [];
  for (const el of app.querySelectorAll(':scope > h2, :scope > p.muted, :scope > article.card')) {
    if (el.matches('article')) {
      if (el.querySelector('h3')?.textContent === 'Check your answers') continue;
      for (const part of el.querySelectorAll('.tag, h3, .notice, :scope > p:not(.source):not(.muted), .reasons li, .resources strong')) words.push(part.textContent);
    } else words.push(el.textContent);
  }
  return words;
}

// ---------- saved on this phone only (ruled 2026-12-02) ----------

let saveTimer = null;
function saveSoon() {
  if (!state.saveOk) return;
  clearTimeout(saveTimer);
  const empty = !Object.keys(state.answers).length && !state.attachments.length;
  saveTimer = setTimeout(() => { empty ? store.clear() : store.save(store.snapshot(state)); }, 300);
}

function renderSaveNote() {
  const el = document.getElementById('savenote');
  if (!el) return;
  const has = Object.keys(state.answers).length || state.attachments.length;
  el.replaceChildren(...(state.saveOk && has ? [
    'Your progress is saved on this phone only, for ', String(store.KEEP_DAYS), ' days. ',
    h('button', { class: 'link', onclick: clearPhone }, 'Clear it from this phone'), '.',
  ] : []));
}

async function clearPhone() {
  clearTimeout(saveTimer);
  await store.clear();
  state.answers = {};
  state.lastCaseCode = null;
  state.resume = null;
  clearAttachments();
  state.cleared = true;
  goTo(-1);
}

function renderWelcome() {
  const w = state.rules.welcome;
  const r = state.resume;
  if (r) {
    const answered = Object.keys(r.answers).length;
    add(
      h('h2', {}, 'Welcome back'),
      h('p', {}, `You started ${store.savedAgo(r.savedAt)}: ${answered} of ${results()} questions answered${r.attachments.length ? `, ${r.attachments.length} ${r.attachments.length === 1 ? 'photo' : 'photos'} added` : ''}. Pick up where you left off?`),
      h('div', { class: 'nav' },
        h('button', { class: 'secondary', onclick: clearPhone }, 'Start fresh'),
        h('button', { class: 'primary', onclick: () => {
          Object.assign(state, { answers: r.answers, attachments: r.attachments, lastCaseCode: r.lastCaseCode, sentSignature: r.sentSignature, resume: null });
          goTo(r.step);
        } }, 'Carry on')),
    );
    return;
  }
  add(
    state.cleared && h('p', { class: 'saved' }, 'Cleared. Nothing from this form is left on this phone.'),
    h('h2', {}, w.title),
    w.lines.map((l) => h('p', {}, l)),
    h('p', { class: 'safety-line' }, h('strong', {}, 'Stay safe: '), state.rules.safety.short),
    h('div', { class: 'nav' }, h('span'), h('button', { class: 'primary', onclick: () => { state.cleared = false; goTo(0); } }, w.start)),
  );
}

function answered(q) {
  const v = state.answers[q.id];
  if (q.type === 'multi') return true; // none ticked is a valid answer
  return v !== undefined && v !== '';
}

function answerLabel(q) {
  const v = state.answers[q.id];
  if (q.type === 'multi') {
    const labels = q.options.filter((o) => (v || []).includes(o.value)).map((o) => o.label);
    return labels.length ? labels.join(', ') : 'None yet';
  }
  const o = q.options.find((x) => x.value === v);
  return o ? o.label : 'Not answered';
}

function renderQuestion(q) {
  const n = results();
  const pct = Math.round((state.step / n) * 100);
  const last = state.step === n - 1;
  const next = h('button', { class: 'primary', disabled: !answered(q), onclick: advance },
    state.editing ? 'Update my results' : last ? 'Show me what fits' : 'Next');

  let input;
  if (q.type === 'single') {
    input = h('div', { class: 'options', role: 'group', 'aria-label': q.text },
      q.options.map((o) => h('button', {
        class: 'option', type: 'button', 'aria-pressed': String(state.answers[q.id] === o.value),
        onclick: (e) => {
          if (state.advancing) return;
          state.advancing = true;
          state.answers[q.id] = o.value;
          for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          e.currentTarget.classList.add('just-picked');
          const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280;
          setTimeout(() => { state.advancing = false; advance(); }, delay);
        },
      }, h('span', {}, o.label, o.hint && h('small', {}, o.hint)))));
  } else if (q.type === 'multi') {
    const held = new Set(state.answers[q.id] || []);
    state.answers[q.id] = [...held];
    input = h('div', { class: 'options' },
      q.options.map((o) => h('label', { class: 'option' },
        h('input', {
          type: 'checkbox', checked: held.has(o.value),
          onchange: (e) => {
            e.target.checked ? held.add(o.value) : held.delete(o.value);
            state.answers[q.id] = [...held];
          },
        }),
        h('span', {}, o.label, o.hint && h('small', {}, o.hint)))));
  }

  const back = state.editing
    ? h('button', { class: 'secondary', onclick: () => goTo(n) }, 'Back to my results')
    : h('button', { class: 'secondary', onclick: () => goTo(state.step - 1) }, 'Back');

  add(
    h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
      h('span', { style: `width:${pct}%` })),
    h('p', { class: 'muted' }, state.editing ? 'Changing one answer' : `Question ${state.step + 1} of ${n}`),
    h('h2', {}, q.text),
    q.help && h('p', { class: 'muted' }, q.help),
    input,
    h('div', { class: 'nav' }, back, q.type === 'single' ? null : next),
  );
}

function changeButton(field, label = 'Change my answer') {
  const i = questionIndex(field);
  if (i < 0) return null;
  return h('button', { class: 'secondary small', onclick: () => goTo(i, true) }, label);
}

function programmeCard(m) {
  const p = m.programme;
  const lenders = lendersFor(state.rules, p.id);
  return h('article', { class: 'card' },
    isOpen(p)
      ? h('span', { class: `tag ${m.status}` }, m.status === FIT ? 'Fits what you told us' : 'Might fit — worth asking')
      : h('span', { class: 'tag later' }, `Opens ${opensOnLabel(p)}`),
    h('h3', {}, p.plainName),
    h('p', { class: 'muted' }, p.name),
    p.notice && h('p', { class: 'notice' }, p.notice),
    !isOpen(p) && h('p', { class: 'notice' }, `Applications open on ${opensOnLabel(p)}. It fits what you told us, so you can get your documents ready now.`),
    h('p', {}, p.what),
    h('ul', { class: 'reasons' },
      m.met.map((c) => h('li', { class: 'ok' }, c.why)),
      m.unknown.map((c) => h('li', { class: 'check' }, `To check with the lender: ${c.why.charAt(0).toLowerCase()}${c.why.slice(1)}`))),
    h('dl', { class: 'facts' },
      p.amount && [h('dt', {}, 'How much'), h('dd', {}, p.amount)],
      p.terms && [h('dt', {}, 'Terms'), h('dd', {}, p.terms)],
      h('dt', {}, 'Where to go'), h('dd', {}, p.route)),
    lenders.length > 0 && h('div', {},
      h('p', { class: 'muted' }, 'Lenders DBJ names for it:'),
      h('ul', { class: 'lenders' }, lenders.map((l) => h('li', {}, l.name)))),
    h('p', { class: 'source' }, p.confirmed === false ? 'Some details not yet confirmed. ' : '',
      'Source: ', h('a', { href: p.source, target: '_blank', rel: 'noopener' }, new URL(p.source).hostname)),
  );
}

function nearMissCard(m) {
  const c = m.failed[0];
  const fix = state.rules.fixes[c.field];
  return h('article', { class: 'card near' },
    h('span', { class: 'tag near' }, 'One step away'),
    h('h3', {}, m.programme.plainName),
    h('p', { class: 'muted' }, m.programme.name),
    h('p', {}, c.whyNot || c.why, '.'),
    fix && h('p', {}, fix),
    h('div', { class: 'row noprint' }, changeButton(c.field)),
  );
}

function resourcesCard() {
  return h('article', { class: 'card', id: 'help' },
    h('h3', {}, 'More places to get help'),
    h('p', { class: 'muted' }, 'Whatever your results, these people can help you take the next step.'),
    h('ul', { class: 'resources' }, state.rules.resources.map((r) => h('li', {},
      h('strong', {}, r.name), h('br'), r.what,
      r.contact && [h('br'), r.contact],
      ' ', h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Learn more')))));
}

// The first thing on the results: the one best next step, what to bring,
// and links to the rest of the page.
function nextStepCard(openGood, near, docs) {
  const best = openGood.find((m) => m.status === FIT) || openGood[0];
  const jump = (id, label) => h('a', { class: 'jump', href: `#${id}` }, label);
  if (!best) {
    return h('article', { class: 'card next-step' },
      h('h3', {}, 'Your next step'),
      h('p', {}, near.length
        ? 'You are one answer away from some programmes. Check those first, then talk to someone who can help you get ready.'
        : 'Talk to someone who can help you get ready: DBJ or the Jamaica Business Development Corporation (JBDC).'),
      h('nav', { class: 'jumps', 'aria-label': 'On this page' }, near.length > 0 && jump('options', 'Close to a yes'), jump('help', 'Who can help')));
  }
  const p = best.programme;
  const lenders = lendersFor(state.rules, p.id).map((l) => l.name);
  const where = lenders.length
    ? `Go to ${lenders.length > 1 ? lenders.slice(0, -1).join(', ') + ' or ' + lenders[lenders.length - 1] : lenders[0]} and ask for ${p.name}.`
    : `${p.route} Ask for ${/^DBJ\b/.test(p.name) ? 'the' : "DBJ's"} ${p.name}.`;
  const dbj = state.rules.resources?.[0];
  return h('article', { class: 'card next-step' },
    h('h3', {}, 'Your next step'),
    h('p', { class: 'step-main' }, h('strong', {}, `${p.plainName}: `), where),
    !lenders.length && dbj?.contact && h('p', { class: 'muted' }, `Not sure which lender offers it near you? Ask DBJ: ${dbj.contact.split(' · ')[0]}.`),
    (docs.have.length > 0 || docs.missing.length > 0) && h('p', {},
      docs.have.length ? `Bring the ${docs.have.length} ${docs.have.length === 1 ? 'document' : 'documents'} you have` : 'Bring what documents you have',
      docs.missing.length ? `, and get ${docs.missing.length} more first if you can.` : '.'),
    state.lastCaseCode && h('p', { class: 'muted' }, 'Your case code: ', h('strong', { class: 'code' }, state.lastCaseCode)),
    h('nav', { class: 'jumps', 'aria-label': 'On this page' },
      jump('options', 'All options'), jump('documents', 'Documents'), jump('apply', 'Send to my loan officer'), jump('help', 'More help')));
}

function safetyCard() {
  const sf = state.rules.safety;
  return h('article', { class: 'card safety' },
    h('h3', {}, sf.title),
    h('ul', { class: 'reasons' }, sf.lines.map((l) => h('li', { class: 'check' }, l))));
}

function answersCard() {
  return h('article', { class: 'card noprint' },
    h('h3', {}, 'Check your answers'),
    h('p', { class: 'muted' }, 'If something here is not quite right, change it and your results update straight away.'),
    h('dl', { class: 'answers' }, state.rules.questions.map((q, i) => [
      h('dt', {}, q.text),
      h('dd', {}, answerLabel(q), ' ', h('button', { class: 'link', onclick: () => goTo(i, true) }, 'Change')),
    ])));
}

function shareText(good, docs) {
  const lines = ['My Financing Finder results:'];
  for (const m of good) lines.push(`- ${m.programme.plainName} (${m.programme.name})`);
  if (docs.missing.length) {
    lines.push('', 'Documents I still need:');
    for (const d of docs.missing) lines.push(`- ${d.name}`);
  }
  lines.push('', location.origin + location.pathname);
  return lines.join('\n');
}

function renderResults() {
  const { rules, answers } = state;
  const all = match(rules, answers);
  const good = all.filter((m) => m.status !== NO);
  const openGood = good.filter((m) => isOpen(m.programme));
  const later = good.filter((m) => !isOpen(m.programme));
  const near = nearMisses(all, rules.nearMissFields);
  const nearIds = new Set(near.map((m) => m.programme.id));
  const rest = all.filter((m) => m.status === NO && !nearIds.has(m.programme.id));
  const docs = documentChecklist(rules, good, answers.documents || []);
  state.lastCaseCode ||= newCaseCode();

  add(
    h('div', { class: 'progress' }, h('span', { style: 'width:100%' })),
    h('p', { class: 'eyebrow' }, 'Your readiness pack'),
    openGood.length
      ? h('h2', {}, `Good news: ${openGood.length} ${openGood.length === 1 ? 'option' : 'options'} open to you`)
      : h('h2', {}, "Not yet — but here's your way in"),
    nextStepCard(openGood, near, docs),
    h('p', { class: 'muted', id: 'options' }, openGood.length
      ? 'Everything that may fit, why, and where to go.'
      : "Nothing open matched your answers exactly. That's common, and it is not the end of the road: below is what's close, and who can help."),
  );

  [...openGood, ...later].forEach((m) => add(programmeCard(m)));

  if (near.length) {
    add(
      h('h2', { class: 'section' }, good.length ? 'Also within reach' : 'Close to a yes'),
      h('p', { class: 'muted' }, 'Each of these missed on one answer only. If you picked the wrong answer, change it. If not, here is how to get there.'),
      near.map(nearMissCard),
    );
  }

  if (good.length) {
    add(h('article', { class: 'card', id: 'documents' },
      h('h3', {}, 'Your documents'),
      docs.have.length > 0 && h('ul', { class: 'reasons' }, docs.have.map((d) => h('li', { class: 'ok' }, `${d.name} — you have this`))),
      docs.missing.length > 0 && [
        h('p', { class: 'muted' }, 'Still to get — most are free or quick:'),
        h('ul', { class: 'reasons' }, docs.missing.map((d) => h('li', { class: 'missing' },
          h('strong', {}, d.name), ` — ${d.plain} `, d.how, ' ',
          d.url && h('a', { href: d.url, target: '_blank', rel: 'noopener' }, 'How to get it')))),
      ],
      docs.missing.length === 0 && h('p', {}, 'You have every document these programmes ask for.'),
    ));
  }

  add(resourcesCard(), safetyCard(), answersCard());

  if (rest.length) {
    add(h('details', { class: 'notfit' },
      h('summary', {}, `Why ${rest.length} other ${rest.length === 1 ? 'programme does' : 'programmes do'} not fit right now`),
      rest.map((m) => h('div', { class: 'card' },
        h('h3', {}, m.programme.plainName),
        h('ul', { class: 'reasons' }, m.failed.map((c) => h('li', { class: 'missing' },
          c.whyNot || c.why, ' ', changeButton(c.field, 'Change'))))))));
  }

  const text = shareText(good, docs);
  add(h('div', { class: 'nav noprint' },
    h('button', { class: 'secondary', onclick: clearPhone }, 'Start again'),
    h('span', {},
      h('a', { class: 'button secondary', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, 'Send to WhatsApp'),
      ' ',
      h('button', { class: 'primary', onclick: () => window.print() }, 'Print or save'))),
    applyCard(good.length ? [...docs.have, ...docs.missing] : []));
}

// "Ready to apply?": add photos of documents, then save the case for the lender.
function applyCard(docList) {
  const total = state.attachments.reduce((n, a) => n + a.bytes, 0);
  const forDoc = (id) => state.attachments.filter((a) => a.docId === id);
  const changed = state.lastCaseCode && state.sentSignature && state.sentSignature !== signature();
  return h('article', { class: 'card noprint apply', id: 'apply' },
    h('h3', {}, 'Send to my loan officer'),
    h('p', { class: 'muted' }, 'This sends one file with your answers, a case code and any photos you add, by WhatsApp, email or however your phone shares. Your loan officer opens it on their screen and starts from what you told us. It holds no name or ID number.'),
    docList.length > 0 && [
      h('p', {}, h('strong', {}, 'Add photos of your documents'), ' (optional). Take a clear photo of each page, or choose a PDF. They stay on this phone until you save the file and hand it over; nothing is uploaded.'),
      h('ul', { class: 'doc-uploads' }, docList.map((d) => h('li', {},
        h('div', { class: 'doc-line' },
          h('span', {}, d.name),
          h('label', { class: 'button secondary small' }, forDoc(d.id).length ? 'Add another' : 'Add a photo',
            h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, class: 'visually-hidden', 'aria-label': `Add a photo of your ${d.name}`, onchange: (e) => addFiles(e.target, d.id) }))),
        forDoc(d.id).length > 0 && h('div', { class: 'thumbs' }, forDoc(d.id).map((a) => h('figure', {},
          a.type === 'application/pdf'
            ? h('div', { class: 'pdf-thumb' }, 'PDF')
            : h('img', { src: thumbUrl(a), alt: `Photo of your ${d.name}` }),
          h('figcaption', {}, sizeLabel(a.bytes), ' ', h('button', { class: 'link', 'aria-label': `Remove this photo of your ${d.name}`, onclick: () => removeAttachment(a.id) }, 'Remove')))))))),
      state.photoError && h('p', { class: 'notice' }, state.photoError),
      state.busy && h('p', { class: 'muted' }, 'Preparing your photo…'),
      state.attachments.length > 0 && h('p', { class: 'muted' }, `${state.attachments.length} ${state.attachments.length === 1 ? 'document' : 'documents'} added, ${sizeLabel(total)} in all.`),
    ],
    h('div', { class: 'row' },
      h('button', { class: 'primary', disabled: state.busy, onclick: () => sendCase(true) }, 'Send to my loan officer'),
      ' ',
      h('button', { class: 'secondary', disabled: state.busy, onclick: () => sendCase(false) }, 'Save a copy')),
    state.sendNote && !changed && h('p', { class: 'saved', role: 'status' }, state.sendNote),
    changed && h('p', { class: 'notice' }, `You changed something since case ${state.lastCaseCode} went out. Send it again so your loan officer has the latest.`));
}

const thumbs = new Map(); // attachment id -> object URL
function thumbUrl(a) {
  if (!thumbs.has(a.id)) thumbs.set(a.id, attachmentUrl(a, dataUrlBytes));
  return thumbs.get(a.id);
}

async function addFiles(input, docId) {
  const files = [...input.files];
  input.value = '';
  state.photoError = '';
  state.busy = true;
  render(true);
  try {
    for (const file of files) {
      if (state.attachments.length >= MAX_ATTACHMENTS) throw new Error(`You can add up to ${MAX_ATTACHMENTS} documents.`);
      state.attachments.push(await fileToAttachment(file, docId));
    }
    // A photo of a document means you have it: tick it in your answers too.
    const held = new Set(state.answers.documents || []);
    if (state.rules.questions.find((q) => q.id === 'documents')?.options.some((o) => o.value === docId)) held.add(docId);
    state.answers.documents = [...held];
  } catch (err) {
    state.photoError = err.message;
  }
  state.busy = false;
  render(true);
}

function removeAttachment(id) {
  state.attachments = state.attachments.filter((a) => a.id !== id);
  URL.revokeObjectURL(thumbs.get(id));
  thumbs.delete(id);
  render(true);
}

function clearAttachments() {
  for (const url of thumbs.values()) URL.revokeObjectURL(url);
  thumbs.clear();
  state.attachments = [];
}

// What the officer would see, to tell when a sent case is out of date.
const signature = () => JSON.stringify({ a: state.answers, d: state.attachments.map((x) => x.fingerprint) });

// One case code per application: sending again sends the same case, updated.
async function sendCase(share) {
  state.lastCaseCode ||= newCaseCode();
  const code = state.lastCaseCode;
  const data = makeCase({ rules: state.rules, rulesFingerprint: state.rulesFingerprint, answers: state.answers, attachments: state.attachments, code });
  const json = JSON.stringify(data, null, 2);
  const file = new File([json], `${code}.json`, { type: 'application/json' });
  const officerUrl = new URL('officer.html', location.href).href;
  if (share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Financing Finder case ${code}`, text: `My Financing Finder case ${code}. Open it at ${officerUrl}` });
      state.sendNote = `Sent as case ${code}. Your loan officer will see what you see here.`;
    } catch (err) {
      if (err?.name === 'AbortError') { render(true); return; } // they closed the share sheet
      downloadJSON(`${code}.json`, data);
      state.sendNote = `Your phone could not share it, so it was saved as ${code}.json. Send that file to your loan officer.`;
    }
  } else {
    downloadJSON(`${code}.json`, data);
    state.sendNote = share
      ? `Saved as ${code}.json on this device. Send that file to your loan officer by WhatsApp or email.`
      : `A copy was saved as ${code}.json.`;
  }
  state.sentSignature = signature();
  render(true);
}

async function start() {
  try {
    const res = await fetch('rules.json', { cache: 'no-store' });
    const text = await res.text();
    state.rules = JSON.parse(text);
    state.rulesFingerprint = await fingerprint(text);
    document.getElementById('asof').textContent = state.rules.asOf;
    const kept = await store.load();
    state.resume = store.restore(kept, state.rules);
    // Expired or unusable: delete it now rather than leave it on the phone.
    if (kept && !state.resume) await store.clear();
    // Saving needs IndexedDB. Where the phone blocks it, saving fails quietly and the page works as before.
    state.saveOk = typeof indexedDB !== 'undefined';
    window.addEventListener('online', () => render(true));
    window.addEventListener('offline', () => render(true));
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    render();
  } catch (err) {
    app.replaceChildren(h('p', {}, 'The programme list could not load. Please refresh the page.'));
    console.error(err);
  }
}

start();
