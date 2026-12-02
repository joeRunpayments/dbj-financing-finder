// Local runner for testing: http://localhost:4174/suggest
// Reads the Anthropic key from ANTHROPIC_API_KEY, or from the file named by
// ANTHROPIC_KEY_FILE (default ~/.config/dbj-finder/anthropic_key). Never prints it.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { handle } from './core.mjs';
import { mockClient } from './mock.mjs';

const keyFile = process.env.ANTHROPIC_KEY_FILE || join(homedir(), '.config', 'dbj-finder', 'anthropic_key');
const apiKey = process.env.ANTHROPIC_API_KEY || (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '');
const rulesText = readFileSync(new URL('../public/rules.json', import.meta.url), 'utf8');
const rules = JSON.parse(rulesText);
const mock = process.env.ASSIST_MOCK === '1';
const client = mock ? mockClient(rules) : apiKey ? new Anthropic({ apiKey }) : null;
const port = Number(process.env.PORT) || 4174;

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 64 * 1024) req.destroy(); });
  req.on('end', async () => {
    const out = await handle({ method: req.method, origin: req.headers.origin, caller: req.socket.remoteAddress, body },
      { rules, rulesText, client: client || undefined });
    res.writeHead(out.status, out.headers).end(out.body);
  });
}).listen(port, () => console.log(`AI helper on http://localhost:${port}/suggest (${mock ? 'MOCK: keyword stand-in, not Claude' : apiKey ? 'Claude, key found' : 'key MISSING'})`));
