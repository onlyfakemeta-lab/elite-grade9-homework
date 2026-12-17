// WhatsApp Cloud API bot: signature check, verification handshake, reply content (mock Graph server).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const APP_SECRET = 'testsecret';
const sent = [];

function startMock() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let b = ''; req.on('data', d => (b += d)); req.on('end', () => { sent.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) }); rsp.end('{}'); });
    }).listen(0, () => res(srv));
  });
}
const sign = body => 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex');

test('webhook', async t => {
  const mock = await startMock();
  const port = 3140 + Math.floor(Math.random() * 50);
  const child = spawn('node', ['server.js'], { env: { ...process.env, PORT: port, ADMIN_TOKEN: 'a', WA_APP_SECRET: APP_SECRET, WA_VERIFY_TOKEN: 'vt', WA_ACCESS_TOKEN: 'tok', WA_PHONE_NUMBER_ID: '555', WA_API_BASE: `http://127.0.0.1:${mock.address().port}`, DATABASE_URL: '' }, stdio: 'ignore' });
  t.after(() => { child.kill(); mock.close(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {} await new Promise(r => setTimeout(r, 250)); }

  // verification handshake
  assert.equal((await fetch(`${base}/api/wa/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=123`)).status, 200);
  assert.equal((await fetch(`${base}/api/wa/webhook?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=123`)).status, 403);

  const payload = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '963900000000', type: 'text', text: { body: 'السلام عليكم، بدي آخر الواجبات' } }] } }] }] });
  // bad signature rejected, nothing sent
  let r = await fetch(`${base}/api/wa/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' }, body: payload });
  assert.equal(r.status, 401); assert.equal(sent.length, 0);
  // good signature -> reply with approved homework
  r = await fetch(`${base}/api/wa/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(payload) }, body: payload });
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/555/messages');
  assert.equal(sent[0].auth, 'Bearer tok');
  assert.equal(sent[0].body.to, '963900000000');
  assert.match(sent[0].body.text.body, /Spelling Bee/);
  assert.match(sent[0].body.text.body, /فيزياء/);
});
