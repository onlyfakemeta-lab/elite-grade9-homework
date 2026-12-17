import http from 'node:http';
import pg from 'pg';
import pino from 'pino';
import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import { pgAuthState } from './auth-state.js';
import { norm, textOf, toExportLines } from './format.js';

const { DATABASE_URL, APP_URL, ADMIN_TOKEN } = process.env;
const PORT = process.env.PORT || 3001;
if (!DATABASE_URL || !APP_URL || !ADMIN_TOKEN) {
  console.error('Missing env: DATABASE_URL, APP_URL, ADMIN_TOKEN are required.');
  process.exit(1);
}
const log = pino({ level: process.env.LOG_LEVEL || 'warn' });
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2, ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL) ? false : { rejectUnauthorized: false } });

async function app(path, method = 'GET', body) {
  const r = await fetch(APP_URL.replace(/\/$/, '') + '/api/admin' + path, {
    method, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}
const report = s => app('/bridge/status', 'POST', s).catch(e => log.warn('status push failed: ' + e.message));

let sock = null, groupJid = null, groupName = '', buffer = [], status = 'starting', timer = null;
const seen = new Set();

async function resolveGroup() {
  const cfg = await app('/bridge/config').catch(() => null);
  if (!cfg) return;
  groupName = cfg.groupName || '';
  if (!groupName || !sock) { groupJid = null; return; }
  const groups = await sock.groupFetchAllParticipating();
  const hit = Object.values(groups).find(g => norm(g.subject) === norm(groupName));
  groupJid = hit ? hit.id : null;
  await report({ state: 'connected', group: groupName, groupFound: !!hit });
}

async function flush() {
  try { await resolveGroup(); } catch (e) { log.warn('resolve: ' + e.message); }
  if (!buffer.length) return;
  const batch = buffer.splice(0, buffer.length);
  try {
    await app('/import', 'POST', { text: toExportLines(batch), days: 7, fromBridge: true });
  } catch (e) { buffer.unshift(...batch); log.warn('flush failed: ' + e.message); }
}

const lastAsk = new Map();
async function answer(m) {
  const jid = m.key.remoteJid, text = textOf(m);
  if (!text || Date.now() - (lastAsk.get(jid) || 0) < 3000) return;
  lastAsk.set(jid, Date.now());
  if (lastAsk.size > 2000) lastAsk.delete(lastAsk.keys().next().value);
  const { reply } = await app('/bridge/ask', 'POST', { text });
  if (reply) await sock.sendMessage(jid, { text: reply }); // the number is used only to reply, never stored
}

async function start() {
  const { state, saveCreds, wipe } = await pgAuthState(pool);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({}));
  sock = makeWASocket({ version, auth: state, logger: log, printQRInTerminal: false, syncFullHistory: false, markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async u => {
    if (u.qr) { status = 'qr'; await report({ state: 'qr', qr: u.qr }); }
    if (u.connection === 'open') {
      status = 'connected';
      await resolveGroup().catch(e => log.warn(e.message));
      await report({ state: 'connected', group: groupName, groupFound: !!groupJid });
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        status = 'loggedout'; await wipe(); await report({ state: 'loggedout' });
      } else { status = 'reconnecting'; await report({ state: 'reconnecting' }); }
      setTimeout(() => start().catch(e => log.error(e)), code === DisconnectReason.loggedOut ? 1000 : 5000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages) {
      // Private chat from a student who scanned the app's QR: answer with the AI.
      if (m.key.remoteJid?.endsWith('@s.whatsapp.net') && !m.key.fromMe) { answer(m).catch(e => log.warn('answer: ' + e.message)); continue; }
      if (!groupJid || m.key.remoteJid !== groupJid) continue;
      const id = m.key.id; if (seen.has(id)) continue; seen.add(id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      const text = textOf(m);
      if (text.length < 5) continue;
      buffer.push({ ts: Number(m.messageTimestamp) || Math.floor(Date.now() / 1000), text });
    }
  });
}

const every = Math.max(5, Number(process.env.SYNC_MINUTES) || 30) * 60000;
timer = setInterval(() => flush().catch(() => {}), every);

http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, status, groupFound: !!groupJid, buffered: buffer.length }));
}).listen(PORT);

start().catch(e => { console.error(e); process.exit(1); });
