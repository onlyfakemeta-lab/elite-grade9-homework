'use strict';
const crypto = require('crypto');
const { q, one } = require('./db');

const scrypt = (pw, salt) => new Promise((res, rej) =>
  crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt);
  return { hash: key.toString('hex'), salt };
}

async function verifyPassword(password, hash, salt) {
  const key = await scrypt(password, salt);
  const expected = Buffer.from(hash, 'hex');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await q('insert into sessions (token, user_id, created_at) values ($1,$2,$3)', [token, userId, new Date().toISOString()]);
  return token;
}

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

async function userFromRequest(req) {
  const token = bearer(req);
  if (!token) return null;
  return one('select u.* from sessions s join users u on u.id = s.user_id where s.token = $1', [token]);
}

// ---- trial / subscription -------------------------------------------------
function accessInfo(user) {
  const now = Date.now();
  const trialEnds = new Date(user.trial_ends).getTime();
  const subUntil = user.sub_until ? new Date(user.sub_until).getTime() : 0;
  const subActive = subUntil > now;
  const trialActive = trialEnds > now;
  return {
    allowed: subActive || trialActive,
    status: subActive ? 'subscribed' : trialActive ? 'trial' : 'expired',
    trialEnds: user.trial_ends,
    subUntil: user.sub_until || null,
    daysLeft: trialActive ? Math.ceil((trialEnds - now) / 86400000) : 0,
  };
}

// ---- tiny in-memory rate limiter ------------------------------------------
const buckets = new Map();
function rateLimit(name, limit, windowMs) {
  return (req, res, next) => {
    const key = name + ':' + (req.ip || 'x');
    const now = Date.now();
    const b = buckets.get(key) || { n: 0, reset: now + windowMs };
    if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
    b.n++;
    buckets.set(key, b);
    if (b.n > limit) return res.status(429).json({ error: 'too_many', message: 'محاولات كثيرة، جرّب بعد قليل.' });
    next();
  };
}
setInterval(() => { const n = Date.now(); for (const [k, v] of buckets) if (n > v.reset) buckets.delete(k); }, 60000).unref();

// ---- admin token ----------------------------------------------------------
function adminGuard(req, res, next) {
  const expected = process.env.ADMIN_TOKEN;
  if (!expected) return res.status(503).json({ error: 'admin_disabled', message: 'رمز الإدارة غير مضبوط على الخادم (ADMIN_TOKEN).' });
  const given = String(req.headers['x-admin-token'] || '');
  const a = Buffer.from(given), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'bad_admin_token', message: 'رمز الإدارة غير صحيح.' });
  }
  next();
}

module.exports = { hashPassword, verifyPassword, createSession, userFromRequest, accessInfo, rateLimit, adminGuard, bearer };
