'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const db = require('./lib/db');
const auth = require('./lib/auth');
const ai = require('./lib/ai');
const email = require('./lib/email');
const wa = require('./lib/whatsapp');
const reminders = require('./lib/reminders');

const { q, one, getSetting, setSetting } = db;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb', verify: (req, res, buf) => { req.rawBody = buf; } })); // Vercel request bodies are capped at ~4.5MB

// Serverless (Vercel): initialise the DB lazily on the first request of each cold start.
const ON_VERCEL = !!process.env.VERCEL;
let ready = null;
if (ON_VERCEL) {
  app.use((req, res, next) => {
    ready = ready || db.init().then(() => {
      if (!process.env.ADMIN_TOKEN) console.warn('[warn] ADMIN_TOKEN not set');
    });
    ready.then(() => next(), err => { ready = null; next(err); });
  });
}

const PRICE = Number(process.env.PRICE_SYP || 1000);
const TRIAL_DAYS = 7;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const today = () => new Date().toISOString().slice(0, 10);

function publicUser(u) {
  const a = auth.accessInfo(u);
  return {
    id: u.id, name: u.name, email: u.email, gender: u.gender, streak: u.streak,
    lastSubject: u.last_subject, remindEnabled: !!u.remind_enabled, remindTime: u.remind_time,
    access: a, createdAt: u.created_at,
  };
}

// ---------- auth middleware ------------------------------------------------
const needUser = wrap(async (req, res, next) => {
  const u = await auth.userFromRequest(req);
  if (!u) return res.status(401).json({ error: 'unauthorized', message: 'سجّل دخولك أولاً.' });
  req.user = u;
  next();
});
const needAccess = (req, res, next) => {
  const a = auth.accessInfo(req.user);
  if (!a.allowed) return res.status(402).json({ error: 'trial_expired', message: 'انتهى الأسبوع التجريبي.', access: a });
  next();
};

// ---------- public ---------------------------------------------------------
app.get('/api/health', (req, res) => res.json({ ok: true, memoryDb: db.inMemory }));

app.get('/api/config', wrap(async (req, res) => {
  const num = await getSetting('wa_number', '');
  res.json({ price: PRICE, currency: 'ليرة', trialDays: TRIAL_DAYS, waEnabled: !!num, refreshMinutes: 10, aiEnabled: ai.aiEnabled(), geminiVoice: ai.voiceEnabled(), emailSignup: email.emailEnabled() });  // field kept as geminiVoice for the frontend; true for any voice-capable provider
}));

// ---------- register / login -------------------------------------------------
async function loginResponse(user, extra = {}) {
  const token = await auth.createSession(user.id);
  return { token, user: publicUser(user), ...extra };
}

app.post('/api/register', auth.rateLimit('reg', 20, 600000), wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const gender = req.body.gender === 'girl' ? 'girl' : req.body.gender === 'boy' ? 'boy' : '';
  if (name.length < 2 || name.length > 40) return res.status(400).json({ error: 'bad_name', message: 'اكتب اسمك (حرفين على الأقل).' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'bad_email', message: 'البريد الإلكتروني غير صحيح.' });
  if (password.length < 6 || password.length > 100) return res.status(400).json({ error: 'bad_password', message: 'كلمة المرور لازم تكون ٦ أحرف على الأقل.' });
  if (!gender) return res.status(400).json({ error: 'bad_gender', message: 'اختر: ولد أو بنت.' });

  const existing = await one('select * from users where email = $1', [email]);
  if (existing) {
    if (await auth.verifyPassword(password, existing.pass_hash, existing.pass_salt)) {
      return res.json(await loginResponse(existing, { existing: true }));
    }
    return res.status(409).json({
      error: 'email_exists',
      message: 'هاد البريد الإلكتروني مسجّل عنا من قبل، وكلمة المرور اللي كتبتها مختلفة عن كلمة مرور الحساب.',
    });
  }
  const { hash, salt } = await auth.hashPassword(password);
  const now = new Date();
  const trialEnds = new Date(now.getTime() + TRIAL_DAYS * 86400000).toISOString();
  await q(`insert into users (name,email,pass_hash,pass_salt,gender,created_at,trial_ends) values ($1,$2,$3,$4,$5,$6,$7)`,
    [name, email, hash, salt, gender, now.toISOString(), trialEnds]);
  const user = await one('select * from users where email = $1', [email]);
  res.json(await loginResponse(user, { existing: false }));
}));

// ---------- email-verified signup -------------------------------------------
app.post('/api/signup/code', auth.rateLimit('signupcode', 10, 600000), wrap(async (req, res) => {
  if (!email.emailEnabled()) return res.status(501).json({ error: 'email_unavailable', message: 'إرسال الإيميلات غير مفعّل على الخادم.' });
  const to = String(req.body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(to)) return res.status(400).json({ error: 'bad_email', message: 'البريد الإلكتروني غير صحيح.' });

  const existing = await one('select id from users where email = $1', [to]);
  if (existing) return res.status(409).json({ error: 'email_exists', message: 'هاد البريد الإلكتروني مسجّل عنا من قبل. سجّل دخولك بدل ما تنشئ حساب جديد.' });

  const prev = await one('select created_at from signup_codes where email = $1', [to]);
  if (prev && Date.now() - new Date(prev.created_at).getTime() < 45000) {
    return res.status(429).json({ error: 'too_soon', message: 'انتظر قليلاً قبل ما تطلب كود جديد.' });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60000).toISOString();
  await q('delete from signup_codes where email = $1', [to]);
  await q('insert into signup_codes (email, code, attempts, created_at, expires_at) values ($1,$2,0,$3,$4)',
    [to, code, now.toISOString(), expiresAt]);

  const sent = await email.sendCode(to, code);
  if (!sent) return res.status(502).json({ error: 'send_failed', message: 'تعذّر إرسال الإيميل، جرّب مرة ثانية بعد قليل.' });
  res.json({ ok: true });
}));

app.post('/api/signup/verify', auth.rateLimit('signupverify', 30, 600000), wrap(async (req, res) => {
  const email_ = String(req.body.email || '').trim().toLowerCase();
  const code = String(req.body.code || '').trim();
  const name = String(req.body.name || '').trim();
  const password = String(req.body.password || '');
  const gender = req.body.gender === 'girl' ? 'girl' : req.body.gender === 'boy' ? 'boy' : '';
  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: 'bad_name', message: 'اكتب اسمك الكامل (حرفين على الأقل).' });
  if (password.length < 6 || password.length > 100) return res.status(400).json({ error: 'bad_password', message: 'كلمة المرور لازم تكون ٦ أحرف على الأقل.' });
  if (!gender) return res.status(400).json({ error: 'bad_gender', message: 'اختر: ولد أو بنت.' });

  const row = await one('select * from signup_codes where email = $1', [email_]);
  if (!row) return res.status(400).json({ error: 'no_code', message: 'اطلب كوداً جديداً أولاً.' });
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await q('delete from signup_codes where email = $1', [email_]);
    return res.status(400).json({ error: 'code_expired', message: 'انتهت صلاحية الكود، اطلب كوداً جديداً.' });
  }
  if (row.attempts >= 6) return res.status(429).json({ error: 'too_many_attempts', message: 'حاولت كثيراً، اطلب كوداً جديداً.' });
  if (row.code !== code) {
    await q('update signup_codes set attempts = attempts + 1 where email = $1', [email_]);
    return res.status(400).json({ error: 'bad_code', message: 'الكود غير صحيح.' });
  }
  await q('delete from signup_codes where email = $1', [email_]);

  const existing = await one('select * from users where email = $1', [email_]);
  if (existing) return res.status(409).json({ error: 'email_exists', message: 'هاد البريد الإلكتروني مسجّل عنا من قبل.' });

  const { hash, salt } = await auth.hashPassword(password);
  const now = new Date();
  const trialEnds = new Date(now.getTime() + TRIAL_DAYS * 86400000).toISOString();
  await q(`insert into users (name,email,pass_hash,pass_salt,gender,created_at,trial_ends) values ($1,$2,$3,$4,$5,$6,$7)`,
    [name, email_, hash, salt, gender, now.toISOString(), trialEnds]);
  const user = await one('select * from users where email = $1', [email_]);
  res.json(await loginResponse(user, { existing: false }));
}));

app.post('/api/login', auth.rateLimit('login', 30, 600000), wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = await one('select * from users where email = $1', [email]);
  const ok = user && await auth.verifyPassword(password, user.pass_hash, user.pass_salt);
  if (!ok) return res.status(401).json({ error: 'bad_credentials', message: 'البريد أو كلمة المرور غير صحيحة.' });
  res.json(await loginResponse(user));
}));

app.post('/api/logout', needUser, wrap(async (req, res) => {
  await q('delete from sessions where token = $1', [auth.bearer(req)]);
  res.json({ ok: true });
}));

app.get('/api/me', needUser, (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/me/reminders', needUser, wrap(async (req, res) => {
  const enabled = !!req.body.enabled;
  const time = /^\d{2}:\d{2}$/.test(req.body.time || '') ? req.body.time : req.user.remind_time;
  await q('update users set remind_enabled = $2, remind_time = $3 where id = $1', [req.user.id, enabled, time]);
  res.json({ ok: true, enabled, time });
}));

// ---------- homework (student) ----------------------------------------------
async function homeworkFor(userId) {
  const rows = await q(`select * from homework where status = 'approved' order by due_date, id`);
  const done = await q('select hw_id from done where user_id = $1', [userId]);
  const set = new Set(done.map(d => d.hw_id));
  return rows.map(h => ({
    id: h.id, subject: h.subject, title: h.title, details: h.details, due: h.due_date, done: set.has(h.id),
  }));
}

app.get('/api/homework', needUser, needAccess, wrap(async (req, res) => {
  res.json({ homework: await homeworkFor(req.user.id), user: publicUser(await one('select * from users where id=$1', [req.user.id])) });
}));

app.post('/api/homework/:id/done', needUser, needAccess, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const hw = await one(`select * from homework where id = $1 and status = 'approved'`, [id]);
  if (!hw) return res.status(404).json({ error: 'not_found', message: 'الواجب غير موجود.' });
  const wantDone = req.body.done !== false;
  const exists = await one('select hw_id from done where user_id = $1 and hw_id = $2', [req.user.id, id]);
  if (wantDone && !exists) {
    await q('insert into done (user_id, hw_id, done_at) values ($1,$2,$3)', [req.user.id, id, new Date().toISOString()]);
    // streak
    const t = today();
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    let streak = req.user.streak;
    if (req.user.last_done_day !== t) streak = req.user.last_done_day === y ? streak + 1 : 1;
    await q('update users set streak = $2, last_done_day = $3, last_subject = $4 where id = $1', [req.user.id, streak, t, hw.subject]);
  } else if (!wantDone && exists) {
    await q('delete from done where user_id = $1 and hw_id = $2', [req.user.id, id]);
  }
  const user = await one('select * from users where id = $1', [req.user.id]);
  res.json({ homework: await homeworkFor(req.user.id), user: publicUser(user) });
}));

// ---------- chat -------------------------------------------------------------
app.get('/api/history', needUser, wrap(async (req, res) => {
  const rows = await q('select role, content, created_at from messages where user_id = $1 order by id desc limit 40', [req.user.id]);
  res.json({ messages: rows.reverse() });
}));

async function chatContext(req, hwId) {
  const all = await homeworkFor(req.user.id);
  const pendingRows = all.filter(h => !h.done).map(h => ({ id: h.id, subject: h.subject, title: h.title, details: h.details, due_date: h.due }));
  const history = await q('select role, content from messages where user_id = $1 order by id desc limit 12', [req.user.id]);
  history.reverse();
  return { history, ctx: { user: req.user, pending: pendingRows, doneCount: all.length - pendingRows.length, access: auth.accessInfo(req.user), hwId } };
}
async function saveTurn(userId, userText, replyText) {
  const now = new Date().toISOString();
  await q('insert into messages (user_id, role, content, created_at) values ($1,$2,$3,$4)', [userId, 'user', userText, now]);
  await q('insert into messages (user_id, role, content, created_at) values ($1,$2,$3,$4)', [userId, 'assistant', replyText, now]);
}

app.post('/api/chat', needUser, needAccess, auth.rateLimit('chat', 60, 60000), wrap(async (req, res) => {
  const message = String(req.body.message || '').trim().slice(0, 1500);
  if (!message) return res.status(400).json({ error: 'empty', message: 'اكتب رسالة.' });
  const { history, ctx } = await chatContext(req, req.body.hw_id ? Number(req.body.hw_id) : null);
  const text = await ai.reply(ctx, history, message);
  await saveTurn(req.user.id, message, text);
  res.json({ reply: text });
}));

// Voice turn: the browser records a short clip; Gemini hears it and answers (works on any device with a mic).
app.post('/api/voice', needUser, needAccess, auth.rateLimit('voice', 40, 60000), wrap(async (req, res) => {
  if (!ai.sttEnabled()) return res.status(501).json({ error: 'voice_unavailable', message: 'الصوت المتقدم غير مفعّل على الخادم.' });
  const mime = String(req.body.mime || '').split(';')[0];
  const data = String(req.body.audio || '');
  if (!/^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac|m4a)$/.test(mime) || data.length < 200 || data.length > 3500000) {
    return res.status(400).json({ error: 'bad_audio', message: 'التسجيل غير صالح.' });
  }
  const { history, ctx } = await chatContext(req, null);
  const r = await ai.voiceTurn(ctx, history, { mime, data });
  if (!r) return res.status(502).json({ error: 'voice_failed', message: 'تعذّر فهم التسجيل، جرّب مرة ثانية.' });
  if (!r.heard) return res.json({ heard: '', reply: '' });
  await saveTurn(req.user.id, r.heard, r.reply || '…');
  res.json(r);
}));

app.post('/api/tts', needUser, needAccess, auth.rateLimit('tts', 60, 60000), wrap(async (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'empty' });
  if (!ai.ttsEnabled()) return res.status(501).json({ error: 'tts_unavailable' });
  const r = await ai.speak(text, req.user.gender);
  if (!r) return res.status(502).json({ error: 'tts_failed' });
  res.set('Cache-Control', 'no-store').type(r.mime).send(r.buf);
}));

// ---------- teachers / whatsapp / reminders ------------------------------------
app.get('/api/teachers', needUser, wrap(async (req, res) => {
  const rows = await q('select id, name, subject, photo from teachers order by id');
  res.json({ teachers: rows });
}));

const WA_TEXT = 'السلام عليكم، بدي آخر الواجبات';
function waLink(num) { return `https://wa.me/${num}?text=${encodeURIComponent(WA_TEXT)}`; }
function cleanWaNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^\+?[1-9][\d\s\-]{7,18}$/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

app.get('/api/wa', needUser, wrap(async (req, res) => {
  const num = await getSetting('wa_number', '');
  if (!num) return res.json({ enabled: false });
  const link = waLink(num);
  const svg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.json({ enabled: true, link, svg, groupName: await getSetting('group_name', ''), groupInvite: await getSetting('group_invite', '') || null, lastSync: await getSetting('last_import_at', '') || null, syncMinutes: 30 });
}));

app.get('/api/reminders/preview', needUser, wrap(async (req, res) => {
  const all = await homeworkFor(req.user.id);
  const pending = all.filter(h => !h.done).map(h => ({ title: h.title, subject: h.subject, due_date: h.due }));
  res.json({ preview: reminders.buildPreview(req.user, pending), provider: { name: reminders.provider.name, configured: reminders.provider.configured } });
}));


// ---------- WhatsApp Business (official Cloud API) bot -----------------------------------------
// Students message the app's dedicated number; the bot answers with the latest APPROVED homework.
// It never reads any group: group content only enters through the admin's manual export + approval.
const WA_API = process.env.WA_API_BASE || 'https://graph.facebook.com/v21.0';

async function waSend(to, body) {
  const token = process.env.WA_ACCESS_TOKEN, id = process.env.WA_PHONE_NUMBER_ID;
  if (!token || !id) { console.warn('[wa] WA_ACCESS_TOKEN / WA_PHONE_NUMBER_ID not set; reply not sent'); return false; }
  try {
    const r = await fetch(`${WA_API}/${id}/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: body.slice(0, 3800) } }),
    });
    if (!r.ok) console.error('[wa] send failed', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) { console.error('[wa] send error', e.message); return false; }
}

async function botReply(text, appUrl, opts = {}) {
  const rows = await q(`select subject, title, due_date from homework where status = 'approved' order by due_date, id`);
  const group = await getSetting('group_name', '');
  const lines = rows.map((h, i) => `${i + 1}) ${h.subject}: ${h.title}${h.due_date ? ` (الموعد ${h.due_date.slice(8)}/${h.due_date.slice(5, 7)})` : ''}`);
  const list = rows.length ? lines.join('\n') : 'لا توجد واجبات منشورة حالياً.';
  const header = `واجبات ${group || 'الصف التاسع'} — آخر تحديث ${new Date().toISOString().slice(11, 16)} UTC`;
  const wantsAi = (process.env.WA_BOT_AI === '1' || opts.ai) && ai.aiEnabled() && !/^\s*(تحديث|واجبات|الواجبات|refresh|hi|مرحبا|ابدأ|start)?\s*$/i.test(text) && !/آخر الواجبات|اخر الواجبات/.test(text);
  if (wantsAi) {
    const pending = rows.map((h, i) => ({ id: i, subject: h.subject, title: h.title, details: h.title, due_date: h.due_date }));
    const ctx = { user: { name: 'الطالب', gender: 'boy', streak: 0, last_subject: null }, pending, doneCount: 0, access: { status: 'subscribed', daysLeft: 0 } };
    return await ai.reply(ctx, [], text);
  }
  return `${header}\n\n${list}\n\nللشرح الكامل والمساعد الذكي افتح التطبيق: ${appUrl}\nاكتب «تحديث» في أي وقت لتحصل على القائمة.`;
}

app.get('/api/wa/webhook', (req, res) => {
  const ok = req.query['hub.mode'] === 'subscribe' && process.env.WA_VERIFY_TOKEN && req.query['hub.verify_token'] === process.env.WA_VERIFY_TOKEN;
  if (!ok) return res.sendStatus(403);
  res.status(200).send(String(req.query['hub.challenge'] || ''));
});

app.post('/api/wa/webhook', wrap(async (req, res) => {
  const secret = process.env.WA_APP_SECRET;
  if (!secret) return res.sendStatus(503); // refuse to run unauthenticated
  const given = String(req.headers['x-hub-signature-256'] || '');
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest('hex');
  const a = Buffer.from(given), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);
  const appUrl = process.env.APP_URL || `https://${req.headers.host}`;
  const msgs = [];
  for (const e of (req.body.entry || [])) for (const c of (e.changes || [])) for (const m of ((c.value && c.value.messages) || [])) msgs.push(m);
  for (const m of msgs.slice(0, 5)) {
    if (!m.from) continue;
    const text = m.type === 'text' && m.text ? String(m.text.body || '').slice(0, 500) : '';
    await waSend(m.from, await botReply(text, appUrl)); // the phone number is used only to reply; it is never stored
  }
  res.sendStatus(200);
}));

// ---------- admin ---------------------------------------------------------------
const admin = express.Router();
admin.use(auth.adminGuard);

admin.get('/ping', (req, res) => res.json({ ok: true }));

async function linkInfo() {
  const state = await getSetting('wa_link_state', '');
  const at = await getSetting('wa_link_at', '');
  const qr = state === 'qr' ? await getSetting('wa_link_qr', '') : '';
  const fresh = at && Date.now() - new Date(at).getTime() < 15 * 60000;
  return {
    state: fresh ? state : (state ? 'offline' : ''), at: at || null,
    group: await getSetting('wa_link_group', ''), groupFound: (await getSetting('wa_link_found', '')) === '1',
    svg: fresh && qr ? await QRCode.toString(qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'L' }) : null,
  };
}

async function adminOverview() {
  const every = Number(await getSetting('remind_every', '60'));
  const last = await getSetting('last_import_at', '');
  let nextDue = null, overdue = false;
  if (last) { nextDue = new Date(new Date(last).getTime() + every * 60000).toISOString(); overdue = Date.now() > new Date(nextDue).getTime(); }
  else overdue = true;
  const pending = await q(`select id from homework where status = 'pending'`);
  const num = await getSetting('wa_number', '');
  return {
    groupName: await getSetting('group_name', ''), remindEvery: every, lastImportAt: last || null, nextDue, overdue,
    waNumber: num, pendingCount: pending.length,
    groupInvite: await getSetting('group_invite', ''),
    waLink: num ? waLink(num) : null,
    waSvg: num ? await QRCode.toString(waLink(num), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null,
    link: await linkInfo(), autoPublish: (await getSetting('auto_publish', '0')) === '1',
    aiProvider: ai.activeProvider(), voiceOn: ai.voiceEnabled(),
    sttProvider: ai.groqEnabled() ? 'Groq' : ai.openaiEnabled() ? 'OpenAI' : ai.geminiEnabled() ? 'Gemini' : null,
    ttsProvider: ai.groqEnabled() ? 'Groq' : ai.elevenlabsEnabled() ? 'ElevenLabs' : ai.openaiEnabled() ? 'OpenAI' : ai.geminiEnabled() ? 'Gemini' : null,
    aiEnabled: ai.aiEnabled(), memoryDb: db.inMemory,
  };
}

// Used only by the separate linked-device bridge service (same admin token).
admin.post('/bridge/ask', wrap(async (req, res) => {
  const text = String((req.body || {}).text || '').slice(0, 500);
  res.json({ reply: await botReply(text, process.env.APP_URL || 'https://' + req.get('host'), { ai: true }) });
}));
admin.get('/bridge/config', wrap(async (req, res) => res.json({ groupName: await getSetting('group_name', ''), every: Number(await getSetting('remind_every', '60')) })));
admin.post('/bridge/status', wrap(async (req, res) => {
  const b = req.body || {};
  const st = ['qr', 'connected', 'reconnecting', 'loggedout'].includes(b.state) ? b.state : 'offline';
  await setSetting('wa_link_state', st);
  await setSetting('wa_link_at', new Date().toISOString());
  await setSetting('wa_link_qr', st === 'qr' ? String(b.qr || '').slice(0, 600) : '');
  if (b.group !== undefined) await setSetting('wa_link_group', String(b.group).slice(0, 120));
  if (b.groupFound !== undefined) await setSetting('wa_link_found', b.groupFound ? '1' : '0');
  res.json({ ok: true });
}));

admin.get('/overview', wrap(async (req, res) => res.json(await adminOverview())));

admin.post('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.groupName !== undefined) await setSetting('group_name', String(b.groupName).trim().slice(0, 120));
  if (b.remindEvery !== undefined) {
    const v = Number(b.remindEvery);
    if (![30, 60].includes(v)) return res.status(400).json({ message: 'اختر 30 أو 60 دقيقة.' });
    await setSetting('remind_every', v);
  }
  if (b.autoPublish !== undefined) await setSetting('auto_publish', b.autoPublish ? '1' : '0');
  if (b.groupInvite !== undefined) {
    const v = String(b.groupInvite).trim();
    if (v && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/.test(v)) return res.status(400).json({ message: 'رابط دعوة الجروب غير صحيح. يجب أن يبدأ بـ https://chat.whatsapp.com/' });
    await setSetting('group_invite', v);
  }
  if (b.waNumber !== undefined) {
    const n = cleanWaNumber(b.waNumber);
    if (n === null) return res.status(400).json({ message: 'رقم واتساب غير صحيح. اكتبه بالصيغة الدولية مثل +9639XXXXXXXX.' });
    await setSetting('wa_number', n);
  }
  res.json(await adminOverview());
}));

admin.post('/import', wrap(async (req, res) => {
  const text = String(req.body.text || '');
  if (text.trim().length < 10) return res.status(400).json({ message: 'الملف أو النص فارغ.' });
  const days = Math.min(Math.max(Number(req.body.days) || 14, 1), 120);
  const r = wa.extractCandidates(text, { days });
  let added = 0, duplicates = 0;
  const now = new Date().toISOString();
  const st = req.body.fromBridge && (await getSetting('auto_publish', '0')) === '1' ? 'approved' : 'pending';
  for (const c of r.candidates) {
    const dup = await one('select id from homework where src_hash = $1', [c.src_hash]);
    if (dup) { duplicates++; continue; } // already pending / approved / rejected -> never re-add
    await q(`insert into homework (subject,title,details,due_date,source,status,src_hash,msg_date,created_at)
             values ($1,$2,$3,$4,'whatsapp',$8,$5,$6,$7)`, [c.subject, c.title, c.details, c.due_date, c.src_hash, c.msg_date, now, st]);
    added++;
  }
  await setSetting('last_import_at', now);
  res.json({ totalMessages: r.total, skippedOld: r.skippedOld, notHomework: r.notHomework, found: r.candidates.length, added, duplicates, overview: await adminOverview() });
}));

admin.get('/homework', wrap(async (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const rows = await q('select id,subject,title,details,due_date,source,status,msg_date from homework where status = $1 order by id desc', [status]);
  res.json({ homework: rows });
}));

admin.post('/homework', wrap(async (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 160);
  if (title.length < 3) return res.status(400).json({ message: 'اكتب عنوان الواجب.' });
  const due = /^\d{4}-\d{2}-\d{2}$/.test(b.due || '') ? b.due : null;
  await q(`insert into homework (subject,title,details,due_date,source,status,msg_date,created_at) values ($1,$2,$3,$4,'manual','approved',$5,$6)`,
    [String(b.subject || 'عام').trim().slice(0, 40) || 'عام', title, String(b.details || title).slice(0, 800), due, today(), new Date().toISOString()]);
  res.json({ ok: true });
}));

admin.post('/homework/approve-all', wrap(async (req, res) => {
  await q(`update homework set status = 'approved' where status = 'pending'`);
  res.json({ ok: true, overview: await adminOverview() });
}));

admin.post('/homework/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const hw = await one('select * from homework where id = $1', [id]);
  if (!hw) return res.status(404).json({ message: 'غير موجود.' });
  const subject = b.subject !== undefined ? String(b.subject).trim().slice(0, 40) || hw.subject : hw.subject;
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 160) || hw.title : hw.title;
  const due = b.due !== undefined ? (/^\d{4}-\d{2}-\d{2}$/.test(b.due) ? b.due : null) : hw.due_date;
  const status = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : hw.status;
  await q('update homework set subject=$2, title=$3, due_date=$4, status=$5 where id=$1', [id, subject, title, due, status]);
  res.json({ ok: true, overview: await adminOverview() });
}));

admin.delete('/homework/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  // Keep the row as 'rejected' for imported items so a re-import never brings it back.
  const hw = await one('select * from homework where id = $1', [id]);
  if (!hw) return res.json({ ok: true });
  if (hw.src_hash) await q(`update homework set status = 'rejected' where id = $1`, [id]);
  else await q('delete from homework where id = $1', [id]);
  await q('delete from done where hw_id = $1', [id]);
  res.json({ ok: true });
}));

admin.get('/students', wrap(async (req, res) => {
  const rows = await q('select * from users order by id desc');
  res.json({
    students: rows.map(u => {
      const a = auth.accessInfo(u);
      return { id: u.id, name: u.name, email: u.email, gender: u.gender, createdAt: u.created_at, status: a.status, daysLeft: a.daysLeft, trialEnds: u.trial_ends, subUntil: u.sub_until, streak: u.streak };
    }),
  });
}));

admin.post('/students/:id/subscription', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const until = req.body.active ? new Date(Date.now() + 30 * 86400000).toISOString() : null;
  await q('update users set sub_until = $2 where id = $1', [id, until]);
  res.json({ ok: true });
}));

admin.get('/teachers', wrap(async (req, res) => res.json({ teachers: await q('select id,name,subject,photo from teachers order by id') })));

admin.post('/teachers', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const subject = String(req.body.subject || '').trim().slice(0, 60);
  if (name.length < 2 || subject.length < 2) return res.status(400).json({ message: 'اكتب اسم الأستاذ والمادة.' });
  let photo = null;
  if (req.body.photo) {
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(req.body.photo) || req.body.photo.length > 600000) {
      return res.status(400).json({ message: 'الصورة غير صالحة أو كبيرة (الحد 400KB، png/jpg/webp).' });
    }
    photo = req.body.photo;
  }
  await q('insert into teachers (name, subject, photo, created_at) values ($1,$2,$3,$4)', [name, subject, photo, new Date().toISOString()]);
  res.json({ ok: true });
}));

admin.delete('/teachers/:id', wrap(async (req, res) => {
  await q('delete from teachers where id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
}));

app.use('/api/admin', auth.rateLimit('admin', 300, 600000), admin);

// ---------- static / PWA -----------------------------------------------------------
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, p) {
    if (p.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
    if (p.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => { // eslint-disable-line
  console.error('[error]', err);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: 'server', message: err.type === 'entity.too.large' ? 'الملف كبير جداً.' : 'صار خطأ بالخادم، جرّب مرة ثانية.' });
});

if (!ON_VERCEL) {
  const port = Number(process.env.PORT || 3000);
  db.init().then(() => {
    if (!process.env.ADMIN_TOKEN) console.warn('[warn] ADMIN_TOKEN غير مضبوط — صفحة الإدارة معطّلة.');
    if (db.inMemory) console.warn('[warn] DATABASE_URL غير مضبوط — قاعدة بيانات مؤقتة بالذاكرة (للتجربة فقط).');
    if (!ai.aiEnabled()) console.warn('[warn] لا يوجد GEMINI_API_KEY ولا ANTHROPIC_API_KEY — المساعد يستخدم ردوداً محلية محدودة.');
    app.listen(port, () => console.log(`Elite Homework running on :${port}`));
  }).catch(e => { console.error('DB init failed', e); process.exit(1); });
}

module.exports = app;
