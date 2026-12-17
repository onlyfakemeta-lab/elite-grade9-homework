'use strict';
// Database layer: PostgreSQL in production (DATABASE_URL), in-memory pg-mem locally.
const { Pool } = require('pg');

let pool;
let inMemory = false;

if (process.env.DATABASE_URL) {
  const url = process.env.DATABASE_URL;
  let host = '';
  try { host = new URL(url).hostname; } catch (_) {}
  const useSsl = process.env.PGSSL === 'require' || (process.env.PGSSL !== 'disable' && host.includes('.') && host !== 'localhost');
  pool = new Pool({ connectionString: url, ssl: useSsl ? { rejectUnauthorized: false } : false, max: process.env.VERCEL ? 2 : 8 });
} else {
  const { newDb } = require('pg-mem');
  const mem = newDb();
  const { Pool: MemPool } = mem.adapters.createPg();
  pool = new MemPool();
  inMemory = true;
}

async function q(sql, params = []) {
  const r = await pool.query(sql, params);
  return r.rows;
}
async function one(sql, params = []) {
  const rows = await q(sql, params);
  return rows[0] || null;
}

const SCHEMA = [
  `create table if not exists users (
    id serial primary key,
    name text not null,
    email text not null unique,
    pass_hash text not null,
    pass_salt text not null,
    gender text not null,
    created_at text not null,
    trial_ends text not null,
    sub_until text,
    streak integer not null default 0,
    last_done_day text,
    last_subject text,
    remind_enabled boolean not null default false,
    remind_time text not null default '16:00'
  )`,
  `create table if not exists sessions (
    token text primary key,
    user_id integer not null,
    created_at text not null
  )`,
  `create table if not exists homework (
    id serial primary key,
    subject text not null,
    title text not null,
    details text not null default '',
    due_date text,
    source text not null default 'manual',
    status text not null default 'pending',
    src_hash text,
    msg_date text,
    created_at text not null
  )`,
  `create table if not exists done (
    user_id integer not null,
    hw_id integer not null,
    done_at text not null,
    primary key (user_id, hw_id)
  )`,
  `create table if not exists messages (
    id serial primary key,
    user_id integer not null,
    role text not null,
    content text not null,
    created_at text not null
  )`,
  `create table if not exists teachers (
    id serial primary key,
    name text not null,
    subject text not null,
    photo text,
    created_at text not null
  )`,
  `create table if not exists settings (
    key text primary key,
    value text not null
  )`,
  `create table if not exists signup_codes (
    email text primary key,
    code text not null,
    attempts integer not null default 0,
    created_at text not null,
    expires_at text not null
  )`,
];

async function getSetting(key, fallback = '') {
  const r = await one('select value from settings where key = $1', [key]);
  return r ? r.value : fallback;
}
async function setSetting(key, value) {
  const r = await one('select key from settings where key = $1', [key]);
  if (r) await q('update settings set value = $2 where key = $1', [key, String(value)]);
  else await q('insert into settings (key, value) values ($1, $2)', [key, String(value)]);
}

async function init() {
  for (const s of SCHEMA) await q(s);
  const now = new Date().toISOString();

  // Seed teacher (English) - photo is optional, added from admin or /img/teachers/hasanain.jpg
  const t = await one('select id from teachers limit 1');
  if (!t && !(await getSetting('seeded_teachers'))) {
    await q('insert into teachers (name, subject, photo, created_at) values ($1,$2,$3,$4)',
      ['Hasanain Chekhyor', 'اللغة الإنجليزية', '/img/teachers/hasanain.jpg', now]);
    await setSetting('seeded_teachers', '1');
  }

  // Seed starter homework (Thursday 17/12)
  if (!(await getSetting('seeded_homework'))) {
    const rows = [
      ['فيزياء', 'كويز عن حساب الضغط في حالة السائل والحالة العادية',
        'كويز عن حساب الضغط (السائل والحالة العادية). راجع قوانين الضغط وحلّ أمثلة عليها.', '2026-12-17', 'seed-physics-1712'],
      ['إنجليزي', 'تحضير آخر 100 كلمة من مسابقة Spelling Bee',
        'تحضير آخر 100 كلمة من مسابقة Spelling Bee. موعد المسابقة 24/12.', '2026-12-24', 'seed-spelling-1712'],
    ];
    for (const r of rows) {
      await q(`insert into homework (subject,title,details,due_date,source,status,src_hash,msg_date,created_at)
               values ($1,$2,$3,$4,'manual','approved',$5,'2026-12-17',$6)`, [r[0], r[1], r[2], r[3], r[4], now]);
    }
    await setSetting('seeded_homework', '1');
  }
  if (!(await getSetting('remind_every'))) await setSetting('remind_every', '60');
  if (!(await getSetting('group_name'))) await setSetting('group_name', 'Grade 9 Boys');
}

module.exports = { q, one, init, getSetting, setSetting, inMemory };
