const test = require('node:test');
const assert = require('node:assert');
const { extractCandidates, maskPrivate } = require('../lib/whatsapp');

const today = new Date('2026-12-17T10:00:00Z');
const sample = `17/12/2026, 3:45 PM - Mr Ali: ‎<Media omitted>
17/12/2026, 3:50 PM - Mr Ali: واجب الفيزياء: كويز عن الضغط يوم 24/12
حل الصفحة ٤٥ وكلّمني على 0933123456
17/12/2026, 4:10 PM - Ahmad: مين عنده شارجر؟
[17/12/2026, 16:15:02] Ms Sara: English homework: prepare the last 100 words of Spelling Bee
18/12/2026, 08:00 - Messages and calls are end-to-end encrypted.
01/10/2026, 9:00 AM - Mr Ali: واجب قديم جداً حل ورقة
`;

test('extracts homework, hides senders, masks phones', () => {
  const r = extractCandidates(sample, { today });
  assert.equal(r.candidates.length, 2);
  const phys = r.candidates.find(c => c.subject === 'فيزياء');
  assert.ok(phys);
  assert.equal(phys.due_date, '2026-12-24');
  assert.ok(!/0933123456/.test(phys.details));
  assert.ok(!JSON.stringify(r).includes('Mr Ali'));
  assert.equal(r.candidates.find(c => c.subject === 'إنجليزي').msg_date, '2026-12-17');
});

test('same file twice yields same hashes (dedupe key)', () => {
  const a = extractCandidates(sample, { today }).candidates.map(c => c.src_hash).sort();
  const b = extractCandidates(sample, { today }).candidates.map(c => c.src_hash).sort();
  assert.deepEqual(a, b);
});

test('mask', () => { assert.equal(maskPrivate('call +963 933 123 456 now'), 'call •••• now'); });
