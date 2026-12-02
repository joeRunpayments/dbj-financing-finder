// A keyword stand-in for Claude, for testing the screens without an API key or
// spend. Never used on the deployed helper. It returns the same shape Claude
// does: a choice key and the exact words it relied on, per question.
import { helperQuestions, NOT_SAID } from '../public/assist.js';

const CUES = {
  need: [['equipment', /stove|oven|machine|equipment|freezer/i], ['tools', /tools?\b/i], ['working', /stock|supplies/i], ['energy', /solar|light bill/i], ['farm', /farm|crops?|goats?|chickens?/i]],
  hurricane: [['yes', /storm|hurricane|melissa|mash up/i]],
  sector: [['services', /cook ?shop|restaurant|salon|repair/i], ['manufacturing', /bak(e|ery)|make|sew/i], ['agriculture', /farm/i], ['tourism', /tour|guest ?house/i], ['retail', /\bshop\b|store/i]],
  amount: [[500000, /(one|two|three|four|1|2|3|4) ?million/i], [0, /hundred thousand/i]],
  years: [[2, /(three|four|five|3|4|5) years/i], [1, /(one|two|1|2) years?/i], [0, /just start|starting/i]],
};

export function mockClient(rules) {
  const qs = helperQuestions(rules);
  return { messages: { parse: async (params) => {
    const text = params.messages[0].content.split('<description>\n')[1]?.split('\n</description>')[0] || '';
    const answers = {};
    for (const q of qs) {
      if (q.type === 'multi') { answers[q.id] = { choices: [], quote: '' }; continue; }
      let found = null;
      for (const [value, re] of CUES[q.id] || []) {
        const m = text.match(re);
        const opt = q.options.find((o) => o.value === value);
        if (m && opt) { found = { choice: opt.key, quote: m[0] }; break; }
      }
      answers[q.id] = found || { choice: NOT_SAID, quote: '' };
    }
    return { stop_reason: 'end_turn', parsed_output: { answers } };
  } } };
}
