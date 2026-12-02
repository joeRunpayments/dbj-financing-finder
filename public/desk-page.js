import { fingerprint, validateRules } from './engine.js';
import { readCase } from './case.js';
import { describeCondition, allApplicants, impact, diffRules, demandSignals, demoCases, describeApplicant } from './desk.js';
import { h, appendTo, downloadJSON } from './dom.js';

const root = document.getElementById('desk');
const state = {
  tab: 'rules',
  original: null, // rules.json as published
  draft: null, // the desk's working copy
  programmeId: null,
  applicants: null, // every possible combination of answers
  cases: [],
  decisions: [],
  demo: false,
  loadNote: '',
};

const programmeOf = (rules, id) => rules.programmes.find((p) => p.id === id);
const changedIds = () => state.draft.programmes
  .filter((p) => JSON.stringify(p) !== JSON.stringify(programmeOf(state.original, p.id)))
  .map((p) => p.id);
const num = (n) => Number(n).toLocaleString('en-US');
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '0%');

function render() {
  root.replaceChildren();
  appendTo(root,
    h('div', { class: 'tabs', role: 'tablist' },
      [['rules', 'Rules'], ['signals', 'What people need']].map(([id, label]) => h('button', {
        role: 'tab', 'aria-selected': String(state.tab === id), class: `tab ${state.tab === id ? 'on' : ''}`,
        onclick: () => { state.tab = id; render(); },
      }, label))),
    state.tab === 'rules' ? rulesTab() : signalsTab());
}

// ---------- rules ----------

function editor(p, cond, i) {
  const q = state.draft.questions.find((x) => x.id === cond.field);
  const changed = () => render();
  if (cond.op === 'lte' || cond.op === 'gte') {
    return h('label', { class: 'inline' }, cond.op === 'lte' ? 'Up to ' : 'At least ',
      h('input', { type: 'number', value: String(cond.value), min: '0', step: cond.field === 'years' ? '0.5' : '100000', 'aria-label': `Limit for ${q?.text || cond.field}`,
        onchange: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { cond.value = v; } changed(); } }),
      cond.field === 'years' ? ' years' : ' J$');
  }
  if (cond.op === 'in' || cond.op === 'notIn') {
    return h('div', { class: 'checks' }, q.options.map((o) => h('label', {},
      h('input', { type: 'checkbox', checked: cond.value.includes(o.value), onchange: (e) => {
        cond.value = e.target.checked ? [...cond.value, o.value] : cond.value.filter((v) => v !== o.value);
        cond.value.sort((a, b) => q.options.findIndex((x) => x.value === a) - q.options.findIndex((x) => x.value === b));
        changed();
      } }), ' ', o.label)));
  }
  if (cond.op === 'eq' || cond.op === 'has') {
    return h('select', { 'aria-label': `Value for ${q?.text || cond.field}`, onchange: (e) => { cond.value = q.options[Number(e.target.value)].value; changed(); } },
      q.options.map((o, k) => h('option', { value: String(k), selected: o.value === cond.value }, o.label)));
  }
  return null;
}

function impactPanel(id) {
  const r = impact(state.original, state.draft, id, state.applicants);
  const p = programmeOf(state.draft, id);
  const line = (a) => h('li', {}, describeApplicant(state.draft, a));
  return h('div', { class: 'impact' },
    h('h3', {}, `${p.name}: who this change reaches`),
    h('p', { class: 'big' },
      `Reaches ${num(r.after)} of ${num(r.total)} possible applicants (was ${num(r.before)}). `,
      r.opened ? h('b', { class: 'pass' }, `Opens to ${num(r.opened)} more. `) : null,
      r.closed ? h('b', { class: 'fail' }, `Shuts out ${num(r.closed)}. `) : null,
      !r.opened && !r.closed ? 'No one gains or loses access.' : null),
    r.openedExamples.length > 0 && [h('p', { class: 'muted' }, 'For example, newly reached:'), h('ul', { class: 'examples' }, r.openedExamples.map(line))],
    r.closedExamples.length > 0 && [h('p', { class: 'muted' }, 'For example, now shut out:'), h('ul', { class: 'examples' }, r.closedExamples.map(line))],
    h('p', { class: 'source' }, '"Possible applicants" means every combination of answers the seven questions allow, not real people. It shows exactly whom a rule can reach.'));
}

function rulesTab() {
  const p = programmeOf(state.draft, state.programmeId);
  const changed = changedIds();
  const diffs = diffRules(state.original, state.draft);
  const problems = validateRules(state.draft);
  return h('section', {},
    h('div', { class: 'card' },
      h('p', {}, 'Every eligibility rule the finder uses, in plain words. Change one and see, before anything goes live, exactly whom it opens to or shuts out. Saving gives you a new rules file to publish; the live finder does not change until it is published.'),
      h('label', { class: 'block' }, 'Programme',
        h('select', { onchange: (e) => { state.programmeId = e.target.value; render(); } },
          state.draft.programmes.map((x) => h('option', { value: x.id, selected: x.id === state.programmeId }, `${x.name}${changed.includes(x.id) ? ' (changed)' : ''}`))))),
    h('div', { class: 'card' },
      h('h2', {}, p.name),
      h('p', { class: 'muted' }, `Shown to applicants as "${p.plainName}". `, p.confirmed === false ? 'Some details not yet confirmed. ' : '',
        'Source: ', h('a', { href: p.source, target: '_blank', rel: 'noopener' }, p.source)),
      h('ol', { class: 'rules-list' }, p.conditions.map((c, i) => h('li', {},
        h('p', {}, h('strong', {}, describeCondition(state.draft, c)), c.purpose ? h('span', { class: 'purpose' }, ' What this programme is for') : null),
        h('p', { class: 'muted' }, `Applicants see: "${c.why}" / "${c.whyNot || c.why}"`),
        editor(p, c, i)))),
      h('label', { class: 'block' }, 'Notice shown on the card (for example "applications closed until…")',
        h('input', { type: 'text', value: p.notice || '', onchange: (e) => { if (e.target.value.trim()) p.notice = e.target.value.trim(); else delete p.notice; render(); } }))),
    changed.includes(p.id) && h('div', { class: 'card' }, impactPanel(p.id)),
    h('div', { class: 'card' },
      h('h2', {}, 'Your changes'),
      diffs.length ? h('ul', { class: 'reasons' }, diffs.map((d) => h('li', { class: 'check' }, d))) : h('p', { class: 'muted' }, 'None yet.'),
      problems.length > 0 && h('div', { class: 'notice' }, h('strong', {}, 'Cannot save yet: '), problems.join('; ')),
      h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: !diffs.length || problems.length > 0, onclick: saveRules }, 'Download the new rules file'),
        ' ',
        h('button', { class: 'secondary', disabled: !diffs.length, onclick: () => { state.draft = structuredClone(state.original); render(); } }, 'Discard changes')),
      h('p', { class: 'source' }, 'To publish, replace public/rules.json with the downloaded file. Every case and decision names the rules fingerprint it was made under, so a change never silently rewrites an old decision.')));
}

function saveRules() {
  downloadJSON('rules.json', state.draft);
}

// ---------- what people need ----------

function bars(title, rows, total, note) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return h('div', { class: 'card' },
    h('h3', {}, title),
    note && h('p', { class: 'muted' }, note),
    rows.length === 0 ? h('p', { class: 'muted' }, 'Nothing yet.') :
      h('table', { class: 'bars' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'What'), h('th', { scope: 'col' }, 'People'), h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, 'Share')))),
        h('tbody', {}, rows.map(([label, n]) => h('tr', { title: `${label}: ${num(n)} (${pct(n, total)})` },
          h('th', { scope: 'row' }, label),
          h('td', { class: 'n' }, `${num(n)} · ${pct(n, total)}`),
          h('td', { class: 'barcell', 'aria-hidden': 'true' }, h('span', { class: 'bar', style: `width:${Math.max(2, (n / max) * 100)}%` })))))));
}

function signalsTab() {
  const s = demandSignals(state.original, state.cases, state.decisions);
  const top = s.shutOutByOneRule[0];
  const input = h('input', { type: 'file', id: 'signalfiles', accept: 'application/json,.json', multiple: true, class: 'visually-hidden', onchange: (e) => loadFiles(e.target) });
  return h('section', {},
    h('div', { class: 'card' },
      h('p', {}, 'What people ask for, and where the rules shut them out, counted from case files and loan officers\' decision records. Those files hold no names, and this page keeps only counts.'),
      h('div', { class: 'row' },
        h('label', { class: 'button primary', for: 'signalfiles' }, 'Add case files and decision records'), input, ' ',
        h('button', { class: 'secondary', onclick: () => { state.cases = demoCases(state.original); state.decisions = []; state.demo = true; state.loadNote = ''; render(); } }, 'Show made-up demo data'),
        (state.cases.length || state.decisions.length) ? [' ', h('button', { class: 'link', onclick: () => { state.cases = []; state.decisions = []; state.demo = false; state.loadNote = ''; render(); } }, 'Clear')] : null),
      state.loadNote && h('p', { class: 'muted' }, state.loadNote),
      state.demo && h('p', { class: 'notice' }, `Made-up demo data: ${num(s.cases)} randomly generated applicants, not real people. Use it to see how this page reads, never to make a decision.`)),
    s.cases > 0 && h('div', { class: 'card headline' },
      h('p', { class: 'big' }, `${num(s.cases)} applicants. ${num(s.cases - s.nothingFits)} found at least one programme that fits; ${num(s.nothingFits)} found none (${pct(s.nothingFits, s.cases)}).`),
      top && h('p', {}, h('strong', {}, 'The rule that shuts out the most people on its own: '), `${top.programme}, "${top.rule}". ${num(top.count)} people missed it on that rule alone. If that is not the policy intent, change it on the Rules tab and see whom it would reach.`)),
    s.cases > 0 && [
      bars('What people need', s.needs, s.cases),
      bars('Who each programme reaches', s.reach, s.cases, 'Applicants each programme fits or might fit.'),
      bars('Shut out by one rule alone', s.shutOutByOneRule.slice(0, 8).map((r) => [`${r.programme}: ${r.rule}`, r.count]), s.cases, 'People who match what a programme is for but miss on one other rule. Each is a question about the rule, not about the person.'),
      bars('Kind of business', s.sectors, s.cases),
    ],
    s.decisions > 0 && [
      bars('Decisions', s.outcomes.map(([k, n]) => [{ approve: 'Approved', decline: 'Declined', notyet: 'Not yet' }[k] || k, n]), s.decisions),
      bars('Rules that decided a decline or "not yet"', s.failingRules.map((r) => [`${r.programme}: ${r.rule}`, r.count]), s.decisions),
      bars('Rules officers overrode', s.overriddenRules.map((r) => [`${r.programme}: ${r.rule}`, r.count]), s.decisions, 'A rule overridden often may be out of date.'),
      bars('Documents rejected, and why', s.rejectedDocuments.map((r) => [`${r.doc}: ${r.reason}`, r.count]), s.decisions),
    ]);
}

async function loadFiles(input) {
  const files = [...input.files];
  input.value = '';
  let cases = 0, decisions = 0, skipped = 0;
  if (state.demo) { state.cases = []; state.demo = false; }
  for (const f of files) {
    try {
      const data = JSON.parse(await f.text());
      if (data.kind === 'financing-finder-case') { const c = readCase(data, state.original); state.cases.push({ answers: c.answers }); cases++; }
      else if (data.kind === 'financing-finder-decision') { state.decisions.push(data); decisions++; }
      else skipped++;
    } catch { skipped++; }
  }
  state.loadNote = `Added ${cases} case ${cases === 1 ? 'file' : 'files'} and ${decisions} decision ${decisions === 1 ? 'record' : 'records'}${skipped ? `; ${skipped} ${skipped === 1 ? 'file was' : 'files were'} not a case or decision and were skipped` : ''}. Only the answers and decision outcomes are kept, as counts.`;
  render();
}

async function start() {
  try {
    const text = await (await fetch('rules.json', { cache: 'no-store' })).text();
    state.original = JSON.parse(text);
    state.draft = structuredClone(state.original);
    state.programmeId = state.original.programmes[0].id;
    state.applicants = allApplicants(state.original);
    document.getElementById('asof').textContent = state.original.asOf;
    document.getElementById('fp').textContent = await fingerprint(text);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    render();
  } catch (err) {
    root.replaceChildren(h('p', {}, 'The rules could not load. Please refresh the page.'));
    console.error(err);
  }
}

start();
