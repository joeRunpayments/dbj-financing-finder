import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { speakable } from '../public/speech.js';

test('every page, script and the rules are in the offline copy', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const shell = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  const files = readdirSync(new URL('../public/', import.meta.url)).filter((f) => /\.(js|html|css|json)$/.test(f) && f !== 'sw.js');
  for (const f of files) assert.ok(shell.includes(f), `${f} is missing from the offline copy in sw.js`);
});

test('the offline copy never holds personal data', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /origin !== self\.location\.origin\) return/, 'only this site is cached');
  assert.match(sw, /req\.method !== 'GET'/, 'only GETs are cached');
  const code = sw.replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /indexedDB|importScripts/, 'the worker never opens saved answers or photos');
});

test('money and marks are read in words', () => {
  assert.equal(speakable('Up to J$30 million'), 'Up to Jamaican dollars 30 million');
  assert.equal(speakable('Up to J$5M (start-ups)'), 'Up to Jamaican dollars 5 million (start-ups)');
  assert.equal(speakable('Up to US$10M'), 'Up to US dollars 10 million');
});
