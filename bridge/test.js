import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { norm, textOf, toExportLines } from './format.js';
const require = createRequire(import.meta.url);
const wa = require('../lib/whatsapp.js');

test('group names match ignoring spacing/case/invisible marks', () => {
  assert.equal(norm('  Grade 9\u200e  Boys '), norm('grade 9 boys'));
});
test('text extraction', () => {
  assert.equal(textOf({ message: { conversation: ' hi there ' } }), 'hi there');
  assert.equal(textOf({ message: { extendedTextMessage: { text: 'abc def' } } }), 'abc def');
  assert.equal(textOf({ message: { imageMessage: { caption: 'cap text' } } }), 'cap text');
  assert.equal(textOf({}), '');
});
test('export lines round-trip through the app parser, sender hidden', () => {
  const ts = Math.floor(Date.now() / 1000) - 3600;
  const out = toExportLines([{ ts, text: 'واجب الفيزياء: حل مسائل الضغط للكتاب صفحة 40 للغد' }, { ts, text: 'سطر أول\nسطر ثاني' }]);
  assert.ok(!/\+?\d{8,}/.test(out));
  const r = wa.extractCandidates(out, { days: 7 });
  assert.equal(r.total, 2);
  assert.ok(r.candidates.length >= 1);
  assert.ok(r.candidates[0].title.includes('الفيزياء') || r.candidates[0].details.includes('الضغط'));
});
