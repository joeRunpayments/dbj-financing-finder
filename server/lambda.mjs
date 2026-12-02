// AWS Lambda entry (function URL). The package carries public/rules.json from
// the same commit as the site, so the page and the server agree on options.
import { readFileSync } from 'node:fs';
import { handle } from './core.mjs';

const rulesText = readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8');
const rules = JSON.parse(rulesText);

export async function handler(event) {
  const headers = event.headers || {};
  const res = await handle({
    method: event.requestContext?.http?.method,
    origin: headers.origin,
    caller: event.requestContext?.http?.sourceIp,
    body: event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body,
  }, { rules, rulesText });
  return { statusCode: res.status, headers: res.headers, body: res.body };
}
