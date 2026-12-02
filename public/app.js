import { match, lendersFor, documentChecklist, nearMisses, fingerprint, FIT, NO } from './engine.js';
import { makeCase } from './case.js';

const app = document.getElementById('app');
// step -1 is the welcome screen; steps 0..n-1 are questions; n is the results.
// editing: the person came from the results to change one answer, so they go straight back.
const state = { rules: null, step: -1, answers: {}, editing: false };

// Appends to the page, skipping the null, undefined and false left by optional parts.
const add = (...nodes) => app.append(...nodes.flat(Infinity).filter((n) => n != null && n !== false));

// Builds an element from data without ever parsing data as HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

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

function render() {
  app.replaceChildren();
  if (state.step < 0) renderWelcome();
  else if (state.step < results()) renderQuestion(state.rules.questions[state.step]);
  else renderResults();
  window.scrollTo({ top: 0 });
}

function renderWelcome() {
  const w = state.rules.welcome;
  add(
    h('h2', {}, w.title),
    w.lines.map((l) => h('p', {}, l)),
    h('div', { class: 'nav' }, h('span'), h('button', { class: 'primary', onclick: () => goTo(0) }, w.start)),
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
        onclick: () => { state.answers[q.id] = o.value; advance(); },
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
    h('span', { class: `tag ${m.status}` }, m.status === FIT ? 'Fits what you told us' : 'Might fit — worth asking'),
    h('h3', {}, p.plainName),
    h('p', { class: 'muted' }, p.name),
    p.notice && h('p', { class: 'notice' }, p.notice),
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
  return h('article', { class: 'card' },
    h('h3', {}, 'More places to get help'),
    h('p', { class: 'muted' }, 'Whatever your results, these people can help you take the next step.'),
    h('ul', { class: 'resources' }, state.rules.resources.map((r) => h('li', {},
      h('strong', {}, r.name), h('br'), r.what,
      r.contact && [h('br'), r.contact],
      ' ', h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Learn more')))));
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
  const near = nearMisses(all, rules.nearMissFields);
  const nearIds = new Set(near.map((m) => m.programme.id));
  const rest = all.filter((m) => m.status === NO && !nearIds.has(m.programme.id));
  const docs = documentChecklist(rules, good, answers.documents || []);

  add(
    h('div', { class: 'progress' }, h('span', { style: 'width:100%' })),
    h('p', { class: 'eyebrow' }, 'Your readiness pack'),
    good.length
      ? h('h2', {}, `Good news: ${good.length} ${good.length === 1 ? 'option' : 'options'} to explore`)
      : h('h2', {}, "Not yet — but here's your way in"),
    h('p', { class: 'muted' }, good.length
      ? 'Take this page to the lender. It shows what may fit, why, and what documents to bring.'
      : "Nothing matched your answers exactly. That's common, and it is not the end of the road: below is what's close, and who can help."),
  );

  good.forEach((m) => add(programmeCard(m)));

  if (near.length) {
    add(
      h('h2', { class: 'section' }, good.length ? 'Also within reach' : 'Close to a yes'),
      h('p', { class: 'muted' }, 'Each of these missed on one answer only. If you picked the wrong answer, change it. If not, here is how to get there.'),
      near.map(nearMissCard),
    );
  }

  if (good.length) {
    add(h('article', { class: 'card' },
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

  add(resourcesCard(), answersCard());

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
    h('button', { class: 'secondary', onclick: () => { state.answers = {}; goTo(-1); } }, 'Start again'),
    h('span', {},
      h('a', { class: 'button secondary', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, 'Send to WhatsApp'),
      ' ',
      h('button', { class: 'primary', onclick: () => window.print() }, 'Print or save'))),
    h('article', { class: 'card noprint' },
      h('h3', {}, 'Ready to apply?'),
      h('p', { class: 'muted' }, 'Save your answers as a case file for the loan officer, so they start from what you told us. It holds no name or ID, just your answers and a case code.'),
      h('button', { class: 'secondary', onclick: exportCase }, 'Save for the lender'),
      state.lastCaseCode && h('p', { class: 'saved' }, `Saved as case ${state.lastCaseCode}. Give this file to your loan officer.`)));
}

function exportCase() {
  const data = makeCase({ rules: state.rules, rulesFingerprint: state.rulesFingerprint, answers: state.answers });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${data.caseCode}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  state.lastCaseCode = data.caseCode;
  render();
}

async function start() {
  try {
    const res = await fetch('rules.json', { cache: 'no-store' });
    const text = await res.text();
    state.rules = JSON.parse(text);
    state.rulesFingerprint = await fingerprint(text);
    document.getElementById('asof').textContent = state.rules.asOf;
    render();
  } catch (err) {
    app.replaceChildren(h('p', {}, 'The programme list could not load. Please refresh the page.'));
    console.error(err);
  }
}

start();
