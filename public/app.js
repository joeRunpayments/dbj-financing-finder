import { match, lendersFor, documentChecklist, FIT, MAYBE, NO } from './engine.js';

const app = document.getElementById('app');
const state = { rules: null, step: 0, answers: {} };

// Appends to the page, skipping the null, undefined and false left by optional parts.
const add = (...nodes) => app.append(...nodes.flat().filter((n) => n != null && n !== false));

// Builds an element from data without ever parsing data as HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function formatJMD(n) {
  return 'J$' + Number(n).toLocaleString('en-JM');
}

function render() {
  app.replaceChildren();
  const { questions } = state.rules;
  if (state.step < questions.length) renderQuestion(questions[state.step]);
  else renderResults();
  window.scrollTo({ top: 0 });
}

function answered(q) {
  const v = state.answers[q.id];
  if (q.type === 'multi') return true; // none ticked is a valid answer
  return v !== undefined && v !== '';
}

function renderQuestion(q) {
  const { questions } = state.rules;
  const pct = Math.round((state.step / questions.length) * 100);
  const next = h('button', { class: 'primary', disabled: !answered(q), onclick: () => { state.step++; render(); } },
    state.step === questions.length - 1 ? 'Show me what fits' : 'Next');

  let input;
  if (q.type === 'single') {
    input = h('div', { class: 'options', role: 'group', 'aria-label': q.text },
      q.options.map((o) => h('button', {
        class: 'option', type: 'button', 'aria-pressed': String(state.answers[q.id] === o.value),
        onclick: () => { state.answers[q.id] = o.value; state.step++; render(); },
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
  } else if (q.type === 'select') {
    input = h('select', {
      'aria-label': q.text,
      onchange: (e) => { state.answers[q.id] = e.target.value; next.disabled = !e.target.value; },
    }, h('option', { value: '' }, 'Choose…'),
    q.options.map((o) => h('option', { value: o.value, selected: state.answers[q.id] === o.value }, o.label)));
  }

  add(
    h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
      h('span', { style: `width:${pct}%` })),
    h('p', { class: 'muted' }, `Question ${state.step + 1} of ${questions.length}`),
    h('h2', {}, q.text),
    q.help && h('p', { class: 'muted' }, q.help),
    input,
    h('div', { class: 'nav' },
      state.step > 0 ? h('button', { class: 'secondary', onclick: () => { state.step--; render(); } }, 'Back') : h('span'),
      q.type === 'single' ? null : next),
  );
}

function programmeCard(m) {
  const p = m.programme;
  const lenders = lendersFor(state.rules, p.id);
  return h('article', { class: 'card' },
    h('span', { class: `tag ${m.status}` }, m.status === FIT ? 'Fits what you told us' : 'Might fit — check these'),
    h('h3', {}, p.plainName),
    h('p', { class: 'muted' }, p.name),
    p.notice && h('p', { class: 'notice' }, p.notice),
    h('p', {}, p.what),
    h('ul', { class: 'reasons' },
      m.met.map((c) => h('li', { class: 'ok' }, c.why)),
      m.unknown.map((c) => h('li', { class: 'check' }, `Check: ${c.why}`))),
    h('dl', { class: 'facts' },
      p.amount && [h('dt', {}, 'How much'), h('dd', {}, p.amount)],
      p.terms && [h('dt', {}, 'Terms'), h('dd', {}, p.terms)],
      h('dt', {}, 'Where to go'), h('dd', {}, p.route)),
    lenders.length > 0 && h('div', {},
      h('p', { class: 'muted' }, 'Lenders DBJ names for it:'),
      h('ul', { class: 'lenders' }, lenders.map((l) => h('li', {}, l.name)))),
    h('p', { class: 'source' }, p.confirmed === false ? 'Details not fully confirmed. ' : '',
      'Source: ', h('a', { href: p.source, target: '_blank', rel: 'noopener' }, new URL(p.source).hostname)),
  );
}

function shareText(good, docs) {
  const lines = ['My Financing Finder results:'];
  for (const m of good) lines.push(`- ${m.programme.plainName} (${m.programme.name})`);
  if (docs.missing.length) {
    lines.push('', 'Documents I still need:');
    for (const d of docs.missing) lines.push(`- ${d.name}`);
  }
  lines.push('', location.origin);
  return lines.join('\n');
}

function renderResults() {
  const { rules, answers } = state;
  const results = match(rules, answers);
  const good = results.filter((m) => m.status !== NO);
  const notFit = results.filter((m) => m.status === NO);
  const docs = documentChecklist(rules, good, answers.documents || []);

  add(
    h('div', { class: 'progress' }, h('span', { style: 'width:100%' })),
    h('p', { class: 'eyebrow' }, 'Your readiness pack'),
    h('h2', {}, good.length ? `${good.length} ${good.length === 1 ? 'option' : 'options'} for you` : 'Nothing fits yet — here is why'),
    h('p', { class: 'muted' }, 'Take this page to the lender. It shows what may fit, why, and what documents to bring.'),
  );

  for (const m of good) add(programmeCard(m));

  if (good.length) {
    add(h('article', { class: 'card' },
      h('h3', {}, 'Your documents'),
      docs.have.length > 0 && h('ul', { class: 'reasons' }, docs.have.map((d) => h('li', { class: 'ok' }, `${d.name} — you have this`))),
      docs.missing.length > 0 && [
        h('p', { class: 'muted' }, 'Still to get:'),
        h('ul', { class: 'reasons' }, docs.missing.map((d) => h('li', { class: 'missing' },
          h('strong', {}, d.name), ` — ${d.plain} `, d.how, ' ',
          d.url && h('a', { href: d.url, target: '_blank', rel: 'noopener' }, 'How to get it')))),
      ],
      docs.missing.length === 0 && h('p', {}, 'You have every document these programmes ask for.'),
    ));
  }

  if (notFit.length) {
    add(h('details', { class: 'notfit' },
      h('summary', {}, `Why ${notFit.length} other ${notFit.length === 1 ? 'programme does' : 'programmes do'} not fit right now`),
      notFit.map((m) => h('div', { class: 'card' },
        h('h3', {}, m.programme.plainName),
        h('ul', { class: 'reasons' }, m.failed.map((c) => h('li', { class: 'missing' }, c.whyNot || c.why)))))));
  }

  const text = shareText(good, docs);
  add(h('div', { class: 'nav noprint' },
    h('button', { class: 'secondary', onclick: () => { state.step = 0; state.answers = {}; render(); } }, 'Start again'),
    h('span', {},
      h('a', { class: 'button secondary', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, 'Send to WhatsApp'),
      ' ',
      h('button', { class: 'primary', onclick: () => window.print() }, 'Print or save'))));
}

async function start() {
  try {
    const res = await fetch('rules.json', { cache: 'no-store' });
    state.rules = await res.json();
    document.getElementById('asof').textContent = state.rules.asOf;
    render();
  } catch (err) {
    app.replaceChildren(h('p', {}, 'The programme list could not load. Please refresh the page.'));
    console.error(err);
  }
}

start();
