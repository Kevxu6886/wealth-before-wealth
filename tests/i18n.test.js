// Every string the page asks for exists in both languages (BUG-40), and
// every placeholder a Chinese string uses is in its English twin.
// Run with: node --test tests/i18n.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { STRINGS } = require('../js/i18n.js');

const root = path.join(__dirname, '..');
const src = ['js/app.js', 'js/scenes.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('every literal t() key and data-i18n key exists in zh and en', () => {
  const keys = new Set();
  for (const m of src.matchAll(/\bt\('([A-Za-z0-9_.]+)'/g)) keys.add(m[1]);
  for (const m of html.matchAll(/data-i18n(?:-html|-list|-aria|-placeholder)?="([A-Za-z0-9_.]+)"/g)) keys.add(m[1]);
  const missing = [];
  for (const k of keys) {
    if (k.endsWith('.')) continue;          // a prefix completed at run time
    for (const lang of ['zh', 'en']) if (!(k in STRINGS[lang])) missing.push(`${lang}:${k}`);
  }
  assert.deepEqual(missing, []);
});

test('zh and en have the same keys and placeholders', () => {
  const zh = Object.keys(STRINGS.zh).filter((k) => !k.endsWith('.one'));
  const en = new Set(Object.keys(STRINGS.en));
  assert.deepEqual(zh.filter((k) => !en.has(k)), []);
  const bad = [];
  for (const k of zh) {
    const a = STRINGS.zh[k], b = STRINGS.en[k];
    if (typeof a !== 'string' || typeof b !== 'string') continue;
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    if (vars(a) !== vars(b)) bad.push(`${k}: zh {${vars(a)}} en {${vars(b)}}`);
  }
  assert.deepEqual(bad, []);
});
