import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the deploy stamps every script link, stylesheet and import, whatever the file name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ff-stamp-'));
  try {
    cpSync(new URL('../public/', import.meta.url), dir, { recursive: true });
    execFileSync('sh', [new URL('../scripts/stamp-version.sh', import.meta.url).pathname, dir, 'abc1234']);
    for (const f of readdirSync(dir).filter((x) => /\.(html|js)$/.test(x))) {
      const text = readFileSync(join(dir, f), 'utf8');
      const links = [...text.matchAll(/(?:src="|href="|from ')([^"']+\.(?:js|css))(\?v=[^"']*)?["']/g)]
        .filter((m) => !/^https?:/.test(m[1]));
      for (const m of links) assert.equal(m[2], '?v=abc1234', `${f}: ${m[1]} is not stamped`);
    }
    assert.match(readFileSync(join(dir, 'sw.js'), 'utf8'), /const VERSION = 'abc1234';/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
