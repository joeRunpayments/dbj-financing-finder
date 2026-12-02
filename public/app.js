import { match, lendersFor, documentChecklist, nearMisses, fingerprint, isOpen, opensOnLabel, FIT, NO } from './engine.js';
import { makeCase, newCaseCode, dataUrlBytes, MAX_ATTACHMENTS } from './case.js';
import { fileToAttachment, attachmentUrl, sizeLabel } from './photos.js';
import * as store from './store.js';
import * as speech from './speech.js';
import { ASSIST_URL } from './config.js';
import { acceptSuggestions, unreviewed, prepareText, questionsSignature, MAX_TEXT } from './assist.js';
import { h, appendTo, downloadJSON } from './dom.js';

const app = document.getElementById('app');
// step -1 is the welcome screen; steps 0..n-1 are questions; n is the results.
// editing: the person came from the results to change one answer, so they go straight back.
// step -2: describe in your own words; step -3: review the AI's suggestions.
const state = { ai: freshAi(), provenance: {}, rules: null, step: -1, answers: {}, editing: false, attachments: [], photoError: '', busy: false, lastCaseCode: null, sentSignature: null, sendNote: '', resume: null, saveOk: false, cleared: false };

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
  if (state.editing) return goTo(results());
  if (state.ai.used) {
    const next = state.rules.questions.findIndex((q, i) => i > state.step && state.answers[q.id] === undefined);
    return goTo(next === -1 ? results() : next);
  }
  goTo(state.step + 1);
}

function render(keepScroll = false) {
  const y = window.scrollY;
  app.replaceChildren();
  if (state.step === -2) renderDescribe();
  else if (state.step === -3) renderReview();
  else if (state.step < 0) renderWelcome();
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
  state.provenance = {};
  state.ai = freshAi();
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
          Object.assign(state, { answers: r.answers, attachments: r.attachments, provenance: r.provenance || {}, lastCaseCode: r.lastCaseCode, sentSignature: r.sentSignature, resume: null });
          goTo(r.step);
        } }, 'Carry on')),
    );
    return;
  }
  const ai = state.rules.aiHelper;
  const begin = () => { state.cleared = false; goTo(0); };
  const describe = (text = '') => { state.cleared = false; if (text) { state.ai.text = text; state.ai.error = ''; } goTo(-2); };
  add(
    state.cleared && h('p', { class: 'saved' }, 'Cleared. Nothing from this form is left on this phone.'),
    h('h2', {}, w.title),
    h('p', {}, w.lines[1]),
    h('p', { class: 'safety-line' }, h('strong', {}, 'Stay safe: '), state.rules.safety.short),
    ASSIST_URL
      ? [
        h('h3', { class: 'ways-title' }, 'Two ways to begin'),
        h('div', { class: 'ways' },
          h('section', { class: 'card way' },
            h('p', { class: 'way-num' }, '1'),
            h('h3', {}, 'Answer seven quick questions'),
            h('p', { class: 'muted' }, w.lines[0]),
            h('button', { class: 'primary', onclick: begin }, w.start)),
          h('section', { class: 'card way way-ai' },
            h('p', { class: 'way-num' }, '2'),
            h('h3', {}, 'Tell us in your own words'),
            h('p', { class: 'muted' }, 'Describe your business, in English or Patois. An AI suggests your answers, and you check every one.'),
            h('button', { class: 'primary', onclick: () => describe() }, 'Describe it in my own words'),
            exampleList((text) => describe(text)))),
      ]
      : [h('p', {}, w.lines[0]), h('div', { class: 'nav' }, h('span'), h('button', { class: 'primary', onclick: begin }, w.start))],
    h('p', { class: 'muted' }, w.lines[2]),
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
          delete state.provenance[q.id];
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
            delete state.provenance[q.id];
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

// ---------- the AI helper ----------

function freshAi() {
  return { text: '', consent: false, busy: false, error: '', suggestions: {}, review: {}, changing: null, used: false };
}

// The example descriptions, shown on the landing page and the describe screen.
// Picking one only fills the box: nothing is sent until consent and "Suggest".
function exampleList(onPick) {
  const examples = state.rules.aiHelper.examples || [];
  if (!examples.length) return null;
  return [
    h('p', { class: 'examples-title' }, 'Or start from an example:'),
    h('ul', { class: 'examples-list' }, examples.map((ex) => h('li', {},
      h('button', { class: 'example', type: 'button', onclick: () => onPick(ex.text), 'aria-label': `Use the example: ${ex.label}` },
        h('strong', {}, ex.label), h('span', {}, `“${ex.text}”`))))),
  ];
}

function renderDescribe() {
  const a = state.rules.aiHelper;
  const ai = state.ai;
  const offline = !navigator.onLine;
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' }, `${ai.text.length} of ${MAX_TEXT} characters`);
  add(
    h('h2', {}, a.title),
    h('div', { class: 'card ai-disclosure' },
      h('p', { class: 'eyebrow' }, 'Before you write'),
      h('ul', { class: 'reasons' }, a.disclosure.map((l) => h('li', { class: 'check' }, l))),
      h('p', { class: 'source' }, h('a', { href: 'privacy.html#ai' }, 'More about privacy and the AI helper'))),
    h('label', { class: 'block', for: 'ai-text' }, 'Your business, in your words'),
    h('textarea', {
      id: 'ai-text', rows: '6', maxlength: String(MAX_TEXT), placeholder: a.placeholder,
      oninput: (e) => { ai.text = e.target.value; count.textContent = `${ai.text.length} of ${MAX_TEXT} characters`; if (ai.error) { ai.error = ''; document.getElementById('ai-error')?.remove(); } },
    }, ai.text),
    count,
    h('div', { class: 'describe-examples' }, exampleList((text) => {
      ai.text = text; ai.error = '';
      render(true);
      document.getElementById('ai-text')?.scrollIntoView({ block: 'center' });
    })),
    h('label', { class: 'consent' },
      h('input', { type: 'checkbox', checked: ai.consent, onchange: (e) => { ai.consent = e.target.checked; if (ai.error) { ai.error = ''; document.getElementById('ai-error')?.remove(); } } }),
      ' ', a.consent),
    offline && h('p', { class: 'notice' }, 'The AI helper needs a signal. You can answer the questions instead; they work without one.'),
    ai.error && h('p', { class: 'row-error', id: 'ai-error', role: 'alert' }, ai.error),
    ai.busy && h('p', { class: 'muted', role: 'status' }, 'Reading your words…'),
    h('div', { class: 'nav' },
      h('button', { class: 'secondary', onclick: () => goTo(0) }, 'Answer the questions instead'),
      h('button', { class: 'primary', disabled: ai.busy || offline, onclick: askHelper }, 'Suggest my answers')),
  );
}

async function askHelper() {
  const ai = state.ai;
  if (ai.text.trim().length < 10) { ai.error = 'Tell us a little more about your business first.'; return render(true); }
  if (!ai.consent) { ai.error = 'Tick the box to say you understand your words go to an AI service.'; return render(true); }
  ai.busy = true; ai.error = ''; render(true);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    const res = await fetch(ASSIST_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctrl.signal,
      body: JSON.stringify({ text: prepareText(ai.text), questionsFingerprint: await fingerprint(questionsSignature(state.rules)) }),
    });
    clearTimeout(timer);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'The helper could not answer just now. You can answer the questions instead.');
    const suggestions = acceptSuggestions(state.rules, body, body.text || prepareText(ai.text));
    if (!Object.keys(suggestions).length) throw new Error('We could not pick out any answers from that. Add a little more detail, or answer the questions instead.');
    Object.assign(ai, { suggestions, review: {}, changing: null, busy: false });
    goTo(-3);
  } catch (err) {
    ai.busy = false;
    ai.error = err.name === 'AbortError' ? 'The helper took too long. Try again, or answer the questions instead.' : err.message;
    render(true);
  }
}

function suggestionEditor(q) {
  const ai = state.ai;
  const sug = ai.suggestions[q.id];
  if (q.type === 'multi') {
    const held = new Set(sug.value);
    return h('div', { class: 'options' },
      q.options.map((o) => h('label', { class: 'option' },
        h('input', { type: 'checkbox', checked: held.has(o.value), onchange: (e) => { e.target.checked ? held.add(o.value) : held.delete(o.value); } }),
        h('span', {}, o.label))),
      h('button', { class: 'primary small', onclick: () => {
        sug.value = q.options.map((o) => o.value).filter((v) => held.has(v));
        ai.review[q.id] = 'changed'; ai.changing = null; render(true);
      } }, 'Use these'));
  }
  return h('div', { class: 'options' }, q.options.map((o) => h('button', {
    class: 'option', type: 'button', 'aria-pressed': String(o.value === sug.value),
    onclick: () => { sug.value = o.value; ai.review[q.id] = o.value === ai.suggestions[q.id].original ? 'kept' : 'changed'; ai.changing = null; render(true); },
  }, h('span', {}, o.label, o.hint && h('small', {}, o.hint)))));
}

function renderReview() {
  const a = state.rules.aiHelper;
  const ai = state.ai;
  const ids = Object.keys(ai.suggestions);
  for (const id of ids) ai.suggestions[id].original ??= structuredClone(ai.suggestions[id].value);
  const left = unreviewed(ai.suggestions, ai.review);
  const qLabel = (q, v) => (q.type === 'multi'
    ? q.options.filter((o) => v.includes(o.value)).map((o) => o.label).join(', ') || 'None'
    : q.options.find((o) => o.value === v)?.label);
  add(
    h('h2', {}, a.reviewTitle),
    h('p', { class: 'muted' }, a.reviewIntro),
    h('p', { class: 'review-count' }, `${ids.length - left.length} of ${ids.length} checked`),
    state.rules.questions.map((q) => {
      const sug = ai.suggestions[q.id];
      if (!sug) return h('div', { class: 'ai-row none' }, h('p', { class: 'muted' }, h('strong', {}, q.text), h('br'), 'Not in your description. We will ask you next.'));
      const verdict = ai.review[q.id];
      return h('div', { class: `ai-row ${verdict || 'pending'}` },
        h('p', { class: 'ai-q' }, q.text),
        h('div', { class: 'ai-answer' },
          h('span', { class: 'ai-tag' }, verdict === 'kept' ? '✓ You kept this' : verdict === 'changed' ? '✎ You changed this' : 'AI suggestion'),
          h('span', { class: 'ai-value' }, qLabel(q, sug.value))),
        h('p', { class: 'ai-quote' }, 'From your words: “', sug.quote, '”'),
        ai.changing === q.id
          ? suggestionEditor(q)
          : h('div', { class: 'row' },
            h('button', { class: verdict === 'kept' ? 'primary small' : 'secondary small', 'aria-pressed': String(verdict === 'kept'),
              onclick: () => { sug.value = structuredClone(sug.original); ai.review[q.id] = 'kept'; render(true); } }, verdict === 'kept' ? '✓ Kept' : 'Keep'),
            ' ',
            h('button', { class: 'secondary small', onclick: () => { ai.changing = q.id; render(true); } }, 'Change')));
    }),
    ai.error && h('p', { class: 'row-error', role: 'alert' }, ai.error),
    h('div', { class: 'nav' },
      h('button', { class: 'secondary', onclick: () => goTo(-2) }, 'Back to my words'),
      h('button', { class: 'primary', onclick: () => {
        const still = unreviewed(ai.suggestions, ai.review);
        if (still.length) { ai.error = `Keep or change each suggestion first (${still.length} left).`; return render(true); }
        ai.error = '';
        for (const id of Object.keys(ai.suggestions)) {
          state.answers[id] = structuredClone(ai.suggestions[id].value);
          state.provenance[id] = ai.review[id] === 'kept' ? 'ai-kept' : 'ai-changed';
        }
        ai.used = true;
        const next = state.rules.questions.findIndex((q) => state.answers[q.id] === undefined);
        goTo(next === -1 ? results() : next);
      } }, 'These are right, continue')),
  );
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
      h('dd', {}, answerLabel(q), ' ',
        state.provenance[q.id] && h('span', { class: 'ai-tag' }, state.provenance[q.id] === 'ai-kept' ? 'AI suggested, you confirmed' : 'You changed the AI suggestion'),
        ' ', h('button', { class: 'link', onclick: () => goTo(i, true) }, 'Change')),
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
  const data = makeCase({ rules: state.rules, rulesFingerprint: state.rulesFingerprint, answers: state.answers, attachments: state.attachments, provenance: state.provenance, code });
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
