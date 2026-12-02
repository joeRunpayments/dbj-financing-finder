// AWS Lambda entry (function URL). Rules ship inside the package as rules.json,
// copied from public/ at deploy, so the page and the server agree on options.
import { readFileSync } from 'node:fs';
import { handle } from './core.mjs';

const rulesText = readFileSync(new URL('./rules.json', import.meta.url), 'utf8');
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
