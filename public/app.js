/* المساعد — واجبات الصف التاسع (Elite). Vanilla JS PWA. */
(() => {
'use strict';

// ---------- helpers -----------------------------------------------------------
// DOM children normaliser: lets append()/replaceChildren() accept arrays and skip null/false
// (so `cond && node` and `list.map(...)` work as children everywhere).
{
  const normKids = a => a.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false).map(k => (k.nodeType ? k : String(k)));
  const nativeAppend = Element.prototype.append, nativeReplace = Element.prototype.replaceChildren;
  Element.prototype.append = function (...a) { return nativeAppend.apply(this, normKids(a)); };
  Element.prototype.replaceChildren = function (...a) { return nativeReplace.apply(this, normKids(a)); };
}
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = k => {
    if (k === null || k === undefined || k === false) return;
    if (Array.isArray(k)) return k.forEach(add);
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  };
  kids.forEach(add);
  return el;
}
const BEAR = '/img/assistant.png';
const bearImg = (cls, alt = '') => h('img', { src: BEAR, alt, class: cls, draggable: 'false' });
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const todayStr = () => new Date().toISOString().slice(0, 10);
function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00Z');
  return `${AR_DAYS[dt.getUTCDay()]} ${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}
function dayDiff(d) { return Math.round((new Date(d + 'T00:00:00Z') - new Date(todayStr() + 'T00:00:00Z')) / 86400000); }
const nHw = n => (n === 1 ? 'واجب واحد' : n === 2 ? 'واجبين' : `${n} واجبات`);
const firstName = n => (n || '').trim().split(/\s+/)[0];
function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });
}

const ICONS = {
  hw: '<path d="M9 11l2 2 4-4"/><rect x="4" y="4" width="16" height="16" rx="3"/>',
  teachers: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.5a3 3 0 010 5.6M18 14.2c1.7.8 3 2.6 3 5.8"/>',
  wa: '<path d="M20 11.5a8 8 0 01-11.9 7L4 20l1.5-4A8 8 0 1120 11.5z"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  admin: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
};
const icon = k => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = ICONS[k]; return s; };

// ---------- state / api -------------------------------------------------------------
const S = {
  token: localStorage.getItem('dbt') || '', me: null, cfg: { price: 1000, waEnabled: false },
  hw: [], teachers: null, chat: [], tab: 'bear', cardIdx: 0,
  filterSubj: 'الكل', filterStat: 'all', deferredInstall: null,
  lang: localStorage.getItem('lang') || 'ar',
};
document.documentElement.lang = S.lang;
document.documentElement.dir = S.lang === 'en' ? 'ltr' : 'rtl';
let adminToken = sessionStorage.getItem('dba') || '';

async function api(path, { method = 'GET', body, admin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (admin) headers['x-admin-token'] = adminToken;
  else if (S.token) headers.Authorization = 'Bearer ' + S.token;
  let r;
  try { r = await fetch('/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
  catch (_) { const e = new Error('ما في اتصال بالإنترنت. جرّب مرة ثانية.'); e.status = 0; throw e; }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.message || 'صار خطأ، جرّب مرة ثانية.');
    e.status = r.status; e.data = data;
    if (r.status === 401 && !admin) { localLogout(); }
    if (r.status === 402 && S.me) { S.me.access = data.access || { ...S.me.access, status: 'expired', allowed: false }; renderApp(); }
    throw e;
  }
  return data;
}

function localLogout() {
  localStorage.removeItem('dbt'); S.token = ''; S.me = null; S.hw = []; S.chat = []; S.teachers = null; S.tab = 'bear';
  renderApp();
}

async function loadData() {
  if (!S.me) return;
  try {
    if (S.me.access.allowed) {
      const [hw, hist] = await Promise.all([api('/homework'), api('/history')]);
      S.hw = hw.homework; S.me = hw.user; S.lastSync = new Date();
      S.chat = hist.messages.map(m => ({ role: m.role, content: m.content }));
    }
  } catch (_) { /* handled in api */ }
}

async function enter(res) {
  S.token = res.token; localStorage.setItem('dbt', res.token); S.me = res.user;
  S.tab = 'bear'; S.cardIdx = 0;
  await loadData();
  renderApp();
}

const pending = () => S.hw.filter(x => !x.done);

// ---------- root render -------------------------------------------------------------------
function renderApp() {
  const app = $('#app');
  app.replaceChildren();
  stopCallIfAny();
  if (!S.token || !S.me) { app.append(AuthView()); return; }
  app.append(Shell());
}

// ---------- auth ---------------------------------------------------------------------------
function AuthView(initialMode) {
  const wrap = h('div', { class: 'auth' });
  let mode = initialMode || 'bear';
  const state = { email: '' };
  function draw() {
    wrap.replaceChildren(
      h('div', { class: 'brand' }, 'مدرسة Elite · الصف التاسع'),
      mode === 'bear' ? BearOnboarding(state, setMode) : mode === 'form' ? RegisterForm(state, setMode) : LoginForm(state, setMode),
      h('div', { class: 'row', style: 'justify-content:center;margin-top:8px' },
        mode !== 'bear' && h('button', { class: 'linkbtn', onclick: () => setMode('bear') }, 'سجّل مع المساعد'),
        mode !== 'form' && h('button', { class: 'linkbtn', onclick: () => setMode('form') }, 'نموذج تسجيل عادي'),
        mode !== 'login' && h('button', { class: 'linkbtn', onclick: () => setMode('login') }, 'عندي حساب'),
        h('button', { class: 'linkbtn', onclick: showInstallHelp }, 'كيف أثبّت التطبيق؟')));
  }
  function setMode(m) { mode = m; draw(); }
  draw();
  return wrap;
}

function conflictBox(message, onLogin, onChangeEmail) {
  return h('div', { class: 'note bad' },
    h('div', null, message),
    h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'btn primary sm', onclick: onLogin }, 'عندي حساب، سجّل دخولي'),
      h('button', { class: 'btn sm', onclick: onChangeEmail }, 'غيّر البريد الإلكتروني')));
}

function BearOnboarding(state, setMode) {
  const withEmailCode = !!(S.cfg && S.cfg.emailSignup);
  const data = { first: '', last: '', email: '', password: '', gender: '', code: '' };
  const box = h('div', { class: 'chatbox' });
  const bar = h('div', { class: 'inputbar' });
  let step = withEmailCode ? 'email' : 'name';
  const say = (t, extra) => { box.append(h('div', { class: 'msg' }, bearImg('av'), h('div', { class: 'b' }, t, extra || null))); scrollEnd(); };
  const me = t => { box.append(h('div', { class: 'msg me' }, h('div', { class: 'b' }, t))); scrollEnd(); };
  const scrollEnd = () => setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }), 30);

  function textBar(type, placeholder, onSubmit, opts = {}) {
    const inp = h('input', { class: 't', type, placeholder, autocomplete: opts.ac || 'off', dir: type === 'email' ? 'ltr' : 'auto', inputmode: opts.mode || null, 'aria-label': placeholder });
    const form = h('form', { class: 'row', style: 'flex-wrap:nowrap', onsubmit: e => { e.preventDefault(); const v = inp.value.trim(); if (v || type === 'password') onSubmit(inp.value); } },
      inp, h('button', { class: 'btn primary', type: 'submit' }, 'التالي'));
    bar.replaceChildren(form);
    if (type === 'password') {
      const show = h('input', { type: 'checkbox', onchange: () => { inp.type = show.checked ? 'text' : 'password'; } });
      bar.append(h('label', { class: 'small muted' }, show, ' إظهار كلمة المرور'));
    }
    setTimeout(() => inp.focus(), 50);
  }

  function emailStep(onOk) {
    textBar('email', 'name@example.com', v => {
      v = v.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return say('البريد الإلكتروني شكله مش صحيح، جرّب مرة ثانية.');
      data.email = v; me(v); onOk();
    }, { ac: 'email', mode: 'email' });
  }

  function ask(next) {
    step = next;
    if (withEmailCode) {
      if (next === 'email') { say('أهلاً بك. أنا المساعد الدراسي لمدرسة Elite. شو بريدك الإلكتروني؟'); emailStep(sendCode); return; }
      if (next === 'code') return textBar('text', 'الكود المكوّن من 6 أرقام', async v => {
        v = v.trim();
        if (!/^\d{6}$/.test(v)) return say('اكتب الكود المكوّن من 6 أرقام كما وصلك بالإيميل.');
        data.code = v; me(v); say('تمام! شو اسمك الأول؟'); ask('first');
      }, { ac: 'one-time-code', mode: 'numeric' });
      if (next === 'first') return textBar('text', 'اسمك الأول…', v => {
        v = v.trim();
        if (v.length < 2) return say('اكتب اسمك الأول (حرفين على الأقل).');
        data.first = v; me(v); say('وشو اسم عائلتك؟'); ask('last');
      }, { ac: 'given-name' });
      if (next === 'last') return textBar('text', 'اسم العائلة…', v => {
        v = v.trim();
        if (v.length < 2) return say('اكتب اسم عائلتك (حرفين على الأقل).');
        data.last = v; me(v); say('اختر كلمة مرور لحسابك (٦ أحرف أو أكثر).'); ask('password');
      }, { ac: 'family-name' });
    } else {
      if (next === 'name') return textBar('text', 'اكتب اسمك…', v => {
        v = v.trim();
        if (v.length < 2) return say('اكتب اسمك من فضلك (حرفين على الأقل).');
        data.first = v; me(v); say(`تشرّفنا يا ${firstName(v)}! شو بريدك الإلكتروني؟`); ask('email');
      }, { ac: 'name' });
      if (next === 'email') return emailStep(() => { say('تمام. اختر كلمة مرور (٦ أحرف أو أكثر).'); ask('password'); });
    }
    if (next === 'password') textBar('password', 'كلمة المرور', v => {
      if (v.length < 6) return say('كلمة المرور قصيرة، لازم ٦ أحرف على الأقل.');
      data.password = v; me('••••••'); say('وأخيراً: أنت ولد ولا بنت؟'); ask('gender');
    }, { ac: 'new-password' });
    if (next === 'gender') {
      bar.replaceChildren(h('div', { class: 'choice' },
        h('button', { class: 'btn', onclick: () => pick('boy', 'ولد') }, 'ولد'),
        h('button', { class: 'btn', onclick: () => pick('girl', 'بنت') }, 'بنت')));
    }
  }
  function pick(g, label) { data.gender = g; me(label); submit(); }

  async function sendCode() {
    bar.replaceChildren();
    say('لحظة، عم بعتلك كود على إيميلك…');
    try {
      await api('/signup/code', { method: 'POST', body: { email: data.email } });
      say('بعتنا كود مكوّن من 6 أرقام على إيميلك. افحص صندوق الوارد (وملف السبام) واكتب الكود هون.');
      ask('code');
    } catch (e) {
      if (e.data && e.data.error === 'email_exists') {
        const onLogin = () => { state.email = data.email; setMode('login'); };
        const onChange = () => { say('تمام، اكتب بريد إلكتروني ثاني.'); emailStep(sendCode); };
        box.append(h('div', { class: 'msg' }, bearImg('av'), h('div', { class: 'b' }, conflictBox(e.message, onLogin, onChange))));
        scrollEnd();
      } else {
        say(e.message || 'تعذّر إرسال الكود، جرّب مرة ثانية.');
        const retry = h('button', { class: 'btn primary' }, 'إعادة المحاولة');
        retry.onclick = sendCode;
        bar.replaceChildren(retry);
      }
    }
  }

  async function submit() {
    bar.replaceChildren();
    say('لحظة، عم جهّز حسابك…');
    const name = withEmailCode ? `${data.first} ${data.last}`.trim() : data.first;
    try {
      const res = withEmailCode
        ? await api('/signup/verify', { method: 'POST', body: { email: data.email, code: data.code, name, password: data.password, gender: data.gender } })
        : await api('/register', { method: 'POST', body: { name, email: data.email, password: data.password, gender: data.gender } });
      say(res.existing ? `أهلاً فيك من جديد يا ${firstName(res.user.name)}! عندك حساب قبل هيك، دخلتك مباشرة.`
        : 'تم! فعّلت لك أسبوعاً تجريبياً مجانياً كاملاً. يلا نبلّش.');
      setTimeout(() => enter(res), 1300);
    } catch (e) {
      if (e.data && e.data.error === 'email_exists') {
        const onLogin = () => { state.email = data.email; setMode('login'); };
        box.append(h('div', { class: 'msg' }, bearImg('av'), h('div', { class: 'b' }, conflictBox(e.message, onLogin, () => setMode('bear')))));
        scrollEnd();
      } else if (e.data && (e.data.error === 'bad_code' || e.data.error === 'code_expired' || e.data.error === 'no_code' || e.data.error === 'too_many_attempts')) {
        say(e.message || 'الكود غير صحيح.');
        ask('code');
      } else { say(e.message || 'صار خطأ، جرّب مرة ثانية.'); ask('gender'); }
    }
  }

  if (withEmailCode) {
    ask('email');
  } else {
    say('أهلاً بك. أنا المساعد الدراسي لمدرسة Elite، أساعدك في واجباتك وأشرح لك ما يصعب عليك. أحتاج بضع معلومات لتفعيل حسابك.');
    say('شو اسمك؟');
    ask('name');
  }
  return h('div', { style: 'display:flex;flex-direction:column;flex:1' },
    h('div', { class: 'hero' }, bearImg('bear-hero')), box, bar);
}

function RegisterForm(state, setMode) {
  const f = { name: '', email: '', password: '', gender: '' };
  const err = h('div');
  const emailInput = h('input', { class: 't', type: 'email', required: true, dir: 'ltr', autocomplete: 'email', oninput: e => { f.email = e.target.value; } });
  const btn = h('button', { class: 'btn primary block', style: 'margin-top:16px', type: 'submit' }, 'إنشاء حساب وبدء الأسبوع التجريبي');
  return h('div', null,
    h('div', { class: 'hero' }, bearImg('bear-hero small')),
    h('h2', { style: 'text-align:center' }, 'إنشاء حساب'),
    h('form', { class: 'card', onsubmit: async e => {
      e.preventDefault(); err.replaceChildren(); btn.disabled = true;
      try { await enter(await api('/register', { method: 'POST', body: f })); }
      catch (ex) {
        btn.disabled = false;
        if (ex.data && ex.data.error === 'email_exists') { err.append(conflictBox(ex.message, () => { state.email = f.email; setMode('login'); }, () => { emailInput.value = ''; f.email = ''; emailInput.focus(); err.replaceChildren(); })); }
        else err.append(h('div', { class: 'note bad' }, ex.message));
      }
    } },
      h('label', { class: 'f' }, 'الاسم'), h('input', { class: 't', required: true, minlength: 2, autocomplete: 'name', oninput: e => { f.name = e.target.value; } }),
      h('label', { class: 'f' }, 'البريد الإلكتروني'), emailInput,
      h('label', { class: 'f' }, 'كلمة المرور (٦ أحرف على الأقل)'), h('input', { class: 't', type: 'password', required: true, minlength: 6, autocomplete: 'new-password', oninput: e => { f.password = e.target.value; } }),
      h('label', { class: 'f' }, 'ولد أم بنت؟'),
      h('select', { class: 't', required: true, onchange: e => { f.gender = e.target.value; } },
        h('option', { value: '' }, 'اختر…'), h('option', { value: 'boy' }, 'ولد'), h('option', { value: 'girl' }, 'بنت')),
      err, btn));
}
function LoginForm(state, setMode) {
  const f = { email: state.email || '', password: '' };
  const err = h('div');
  const btn = h('button', { class: 'btn primary block', style: 'margin-top:16px', type: 'submit' }, 'تسجيل الدخول');
  return h('div', null,
    h('div', { class: 'hero' }, bearImg('bear-hero small')),
    h('h2', { style: 'text-align:center' }, 'أهلاً فيك من جديد'),
    h('form', { class: 'card', onsubmit: async e => {
      e.preventDefault(); err.replaceChildren(); btn.disabled = true;
      try { await enter(await api('/login', { method: 'POST', body: f })); }
      catch (ex) { btn.disabled = false; err.append(h('div', { class: 'note bad' }, ex.message)); }
    } },
      h('label', { class: 'f' }, 'البريد الإلكتروني'), h('input', { class: 't', type: 'email', required: true, dir: 'ltr', value: f.email, autocomplete: 'email', oninput: e => { f.email = e.target.value; state.email = f.email; } }),
      h('label', { class: 'f' }, 'كلمة المرور'), h('input', { class: 't', type: 'password', required: true, autocomplete: 'current-password', oninput: e => { f.password = e.target.value; } }),
      err, btn));
}

// ---------- install help -----------------------------------------------------------------------
function showInstallHelp() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const sheet = h('div', { class: 'sheet' },
    h('h2', null, 'تثبيت التطبيق على جوالك'),
    standalone && h('div', { class: 'note ok' }, 'التطبيق مثبّت عندك أصلاً.'),
    S.deferredInstall && h('button', { class: 'btn primary block', style: 'margin-bottom:12px', onclick: async () => { S.deferredInstall.prompt(); await S.deferredInstall.userChoice; S.deferredInstall = null; close(); } }, 'ثبّت التطبيق الآن'),
    h('div', { class: 'card' }, h('h3', null, 'أندرويد (Chrome)'),
      h('ol', null, h('li', null, 'افتح الرابط في متصفح ', h('bdi', null, 'Chrome'), '.'),
        h('li', null, 'اضغط النقاط الثلاث ⋮ أعلى الشاشة.'),
        h('li', null, 'اختر «تثبيت التطبيق» أو ', h('bdi', { class: 'ltr' }, 'Add to Home screen'), '.'))),
    h('div', { class: 'card' }, h('h3', null, 'آيفون (Safari فقط)'),
      h('ol', null, h('li', null, 'افتح الرابط في ', h('bdi', null, 'Safari'), ' (مو من داخل تطبيق ثاني).'),
        h('li', null, 'اضغط زر المشاركة ⬆️ أسفل الشاشة.'),
        h('li', null, 'مرّر واختر ', h('bdi', { class: 'ltr' }, 'Add to Home Screen'), ' ثم «إضافة».')),
      ios && h('div', { class: 'note info' }, 'أنت تستخدم آيفون: اتبع هذه الخطوات.')),
    h('button', { class: 'btn block', onclick: () => close() }, 'تمام'));
  const modal = h('div', { class: 'modal', onclick: e => { if (e.target === modal) close(); } }, sheet);
  const close = () => modal.remove();
  document.body.append(modal);
}

// ---------- language -------------------------------------------------------------------------------
const I18N = {
  ar: {
    tab_bear: 'المساعد', tab_hw: 'الواجبات', tab_teachers: 'الأساتذة', tab_wa: 'واتساب', tab_account: 'حسابي', tab_admin: 'الإدارة',
    account_title: 'حسابي', f_name: 'الاسم', f_email: 'البريد', f_streak: 'سلسلة الإنجاز', streak_days: n => `${n} يوم`,
    subscription: 'الاشتراك', monthly_sub: 'الاشتراك الشهري', subscribe_now: 'اشترك الآن',
    reminders: 'التذكيرات', enable_reminders: 'فعّل تذكيرات الواجبات', reminder_time: 'وقت التذكير', preview_reminder: 'معاينة التذكير',
    install_app: 'تنزيل التطبيق', install_desc: 'ثبّت المساعد على شاشة جوالك ليفتح مثل أي تطبيق.', install_how: 'طريقة التثبيت',
    logout: 'تسجيل الخروج', language: 'اللغة', lang_note: 'تُغيّر هذه القائمة لغة القوائم والأزرار. محادثتك مع المساعد الدراسي تبقى بالعربية.',
  },
  en: {
    tab_bear: 'Assistant', tab_hw: 'Homework', tab_teachers: 'Teachers', tab_wa: 'WhatsApp', tab_account: 'Account', tab_admin: 'Admin',
    account_title: 'My Account', f_name: 'Name', f_email: 'Email', f_streak: 'Streak', streak_days: n => `${n} day${n === 1 ? '' : 's'}`,
    subscription: 'Subscription', monthly_sub: 'Monthly subscription', subscribe_now: 'Subscribe now',
    reminders: 'Reminders', enable_reminders: 'Enable homework reminders', reminder_time: 'Reminder time', preview_reminder: 'Preview reminder',
    install_app: 'Install app', install_desc: 'Install the assistant on your phone screen to open it like any app.', install_how: 'How to install',
    logout: 'Log out', language: 'Language', lang_note: 'This only changes menus and buttons. Your chat with the study assistant stays in Arabic.',
  },
};
function t(key, ...args) {
  const d = I18N[S.lang] && I18N[S.lang][key] !== undefined ? I18N[S.lang][key] : I18N.ar[key];
  return typeof d === 'function' ? d(...args) : d;
}
function setLang(l) {
  S.lang = l; localStorage.setItem('lang', l);
  document.documentElement.lang = l; document.documentElement.dir = l === 'en' ? 'ltr' : 'rtl';
  renderApp();
}

// ---------- shell / tabs ---------------------------------------------------------------------------
const TABS = [
  { id: 'bear', key: 'tab_bear' }, { id: 'hw', key: 'tab_hw', ic: 'hw' }, { id: 'teachers', key: 'tab_teachers', ic: 'teachers' },
  { id: 'wa', key: 'tab_wa', ic: 'wa' }, { id: 'account', key: 'tab_account', ic: 'account' }, { id: 'admin', key: 'tab_admin', ic: 'admin' },
];

function Shell() {
  const content = h('div', { class: 'content', id: 'content' });
  const bar = h('div', { class: 'in' });
  const fab = h('button', { class: 'fab', 'aria-label': t('tab_bear'), onclick: () => go('bear') }, bearImg(''));
  function drawBar() {
    bar.replaceChildren(...TABS.map(tb => h('button', { class: 'tab' + (S.tab === tb.id ? ' on' : ''), onclick: () => go(tb.id), 'aria-label': t(tb.key) },
      tb.id === 'bear' ? bearImg('') : icon(tb.ic), h('span', null, t(tb.key)),
      tb.id === 'hw' && pending().length ? h('span', { class: 'badge' }, pending().length) : null)));
    fab.classList.toggle('hidden', ['bear', 'admin', 'wa'].includes(S.tab));
  }
  function draw() { drawBar(); content.replaceChildren(TabContent()); window.scrollTo(0, 0); }
  window.__go = (tabId) => { S.tab = tabId; draw(); syncHw(); };
  window.__redraw = draw;
  window.__drawBar = drawBar;
  function go(tabId) { window.__go(tabId); }
  draw();
  return h('div', { class: 'shell' }, content, fab, h('nav', { class: 'tabbar', 'aria-label': 'التنقل' }, bar));
}

function TabContent() {
  const blocked = S.me.access.status === 'expired' && ['bear', 'hw', 'teachers', 'wa'].includes(S.tab);
  if (blocked) return Paywall();
  return { bear: BearTab, hw: HomeworkTab, teachers: TeachersTab, wa: WhatsAppTab, account: AccountTab, admin: AdminTab }[S.tab]();
}

function Paywall() {
  return h('div', null,
    h('div', { class: 'hero' }, bearImg('bear-hero')),
    h('div', { class: 'card', style: 'text-align:center' },
      h('h2', null, 'انتهى الأسبوع التجريبي'),
      h('p', { class: 'muted' }, `يا ${firstName(S.me.name)}، لتكمل مع المساعد اشترك اشتراكاً شهرياً.`),
      h('div', { style: 'font-size:2rem;font-weight:800;margin:8px 0' }, `${S.cfg.price.toLocaleString('en')} ليرة`, h('span', { class: 'muted small' }, ' / شهرياً')),
      h('button', { class: 'btn primary block', onclick: showPaymentPlaceholder }, 'اشترك الآن'),
      h('button', { class: 'linkbtn', onclick: () => window.__go('account') }, 'حسابي'),
      h('button', { class: 'linkbtn', onclick: logout }, 'تسجيل الخروج')));
}

function showPaymentPlaceholder() {
  // PAYMENT HOOK: replace this modal with a call to the chosen payment provider's checkout.
  const sheet = h('div', { class: 'sheet' }, h('h2', null, 'الدفع'),
    h('div', { class: 'note warn' }, 'الدفع الإلكتروني لسا ما انربط. لم يتم سحب أي مبلغ. رح تقدر تشترك هون بمجرد ربط مزوّد الدفع.'),
    h('p', { class: 'muted small' }, 'للاشتراك مؤقتاً تواصل مع إدارة المدرسة ليفعّلوا اشتراكك.'),
    h('button', { class: 'btn block', onclick: () => modal.remove() }, 'حسناً'));
  const modal = h('div', { class: 'modal', onclick: e => { if (e.target === modal) modal.remove(); } }, sheet);
  document.body.append(modal);
}

async function logout() { try { await api('/logout', { method: 'POST' }); } catch (_) {} localLogout(); }

// ---------- bear tab -------------------------------------------------------------------------------------
function BearTab() {
  const root = h('div');
  const heroSlot = h('div'), cardSlot = h('div');
  const chatBox = h('div', { class: 'chat', 'aria-live': 'polite' });

  function fillHero() {
    const p = pending(), total = S.hw.length, doneN = total - p.length;
    const pct = total ? Math.round((doneN / total) * 100) : 0;
    heroSlot.replaceChildren(
      h('div', { class: 'hero' }, bearImg('bear-hero'),
        h('div', { class: 'bubble hello' }, `أهلاً يا ${firstName(S.me.name)}!`)),
      h('div', { class: 'card' },
        p.length ? h('div', null, h('b', null, `عندك ${nHw(p.length)} لسا ما خلصتهم`), h('span', { class: 'muted small' }, `  (${doneN} من ${total} منجز)`))
          : h('b', null, total ? 'أنجزت كل واجباتك. أحسنت.' : 'ما في واجبات منشورة حالياً.'),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { style: `width:${pct}%` })),
        S.me.streak > 0 && h('div', { class: 'small muted', style: 'margin-top:8px' }, `سلسلة إنجازك: ${S.me.streak} ${S.me.streak === 1 ? 'يوم' : 'أيام'} متتالية`)),
      h('div', { class: 'msg', style: 'margin-bottom:10px' }, bearImg('av'), h('div', { class: 'b' }, 'كيف كان يومك بالمدرسة اليوم؟')));
  }

  function fillCard() {
    const p = pending();
    if (!p.length) { cardSlot.replaceChildren(); return; }
    if (S.cardIdx >= p.length) S.cardIdx = 0;
    const hw = p[S.cardIdx];
    const d = hw.due ? dayDiff(hw.due) : null;
    cardSlot.replaceChildren(h('div', { class: 'card hwcard' },
      h('span', { class: 'tag' }, `واجب ${S.cardIdx + 1} من ${p.length}`), ' ', h('span', { class: 'muted small' }, hw.subject),
      h('h3', null, hw.title),
      hw.due && h('span', { class: 'due' + (d < 0 ? ' late' : d <= 1 ? ' soon' : '') }, `الموعد: ${fmtDate(hw.due)}`),
      h('div', { class: 'acts' },
        h('button', { class: 'btn primary', onclick: () => sendChat(`اشرحلي هالواجب: ${hw.title}`, hw.id) }, 'اشرحلي'),
        h('button', { class: 'btn ok', onclick: () => markDone(hw.id) }, 'خلّصته'),
        p.length > 1 && h('button', { class: 'btn', onclick: () => { S.cardIdx = (S.cardIdx + 1) % p.length; fillCard(); } }, 'التالي'))));
  }

  async function markDone(id) {
    try {
      const r = await api(`/homework/${id}/done`, { method: 'POST', body: { done: true } });
      S.hw = r.homework; S.me = r.user;
      if (S.cardIdx >= pending().length) S.cardIdx = 0;
      fillHero(); fillCard(); window.__drawBar();
      const left = pending().length;
      addMsg('assistant', left ? `أحسنت يا ${firstName(S.me.name)}. باقي ${nHw(left)}. نكمل؟` : `أحسنت يا ${firstName(S.me.name)}، أنجزت كل واجباتك. سلسلتك ${S.me.streak} ${S.me.streak === 1 ? 'يوم' : 'أيام'}.`, true);
    } catch (e) { addMsg('assistant', e.message, true); }
  }

  function addMsg(role, text, local) {
    const row = h('div', { class: 'msg' + (role === 'user' ? ' me' : '') }, role === 'user' ? null : bearImg('av'), h('div', { class: 'b' }, text));
    chatBox.append(row);
    if (local) S.chat.push({ role, content: text });
    return row;
  }

  async function sendChat(text, hwId) {
    text = text.trim(); if (!text) return;
    addMsg('user', text);
    const typing = h('div', { class: 'msg typing' }, bearImg('av'), h('div', { class: 'b' }, 'عم فكّر…'));
    chatBox.append(typing);
    typing.scrollIntoView({ block: 'center', behavior: 'smooth' });
    try {
      const r = await api('/chat', { method: 'POST', body: { message: text, hw_id: hwId } });
      typing.remove(); S.chat.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
      const row = addMsg('assistant', r.reply);
      row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (e) { typing.remove(); addMsg('assistant', e.message); }
  }

  const input = h('input', { class: 't', placeholder: 'اكتب أو احكي مع المساعد هون…', 'aria-label': 'رسالتك للمساعد', autocomplete: 'off', enterkeyhint: 'send' });
  const composer = h('form', { class: 'composer', onsubmit: e => { e.preventDefault(); const v = input.value; input.value = ''; sendChat(v); } },
    input, h('button', { class: 'btn primary', type: 'submit' }, 'إرسال'));
  const quick = ['شو عندي واجبات؟', 'اشرحلي الواجب الأول', 'كيف أدرس للكويز؟', 'عطيني نصيحة للدراسة'];

  S.chat.slice(-16).forEach(m => addMsg(m.role, m.content));
  fillHero(); fillCard();
  window.__sendChat = sendChat;
  root.append(heroSlot, cardSlot,
    h('button', { class: 'callbtn', onclick: startCall }, bearImg(''), 'ابدأ مكالمة صوتية مع المساعد'),
    chatBox,
    h('div', { class: 'chips' }, quick.map(t => h('button', { class: 'chip', onclick: () => sendChat(t) }, t))),
    composer);
  return root;
}

// ---------- voice call --------------------------------------------------------------------------------------
// Two engines: "server" (mic recording -> Gemini hears + answers -> Gemini speech; works on any device)
// and "browser" (Web Speech API; fallback when the server voice is unavailable).
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let activeCall = null;
function stopCallIfAny() { if (activeCall) activeCall.end(true); }

function pickRecorderMime() {
  if (!window.MediaRecorder) return '';
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(m => MediaRecorder.isTypeSupported(m)) || '';
}
const blobToBase64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });

function startCall() {
  if (activeCall) return;
  const synth = window.speechSynthesis;
  const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const call = { active: true, muted: false, state: 'idle', engine: S.cfg.geminiVoice && canRecord ? 'server' : 'browser',
    rec: null, srec: null, stream: null, ac: null, analyser: null, audio: new Audio(), micDenied: false, ttsOk: !!S.cfg.geminiVoice };
  // Unlock audio playback inside the click gesture (required by iOS/Safari).
  call.audio.src = SILENT_WAV; call.audio.play().catch(() => {});
  if (call.engine === 'server') { const AC = window.AudioContext || window.webkitAudioContext; try { call.ac = new AC(); call.ac.resume(); } catch (_) { call.engine = 'browser'; } }

  const ring = h('div', { class: 'ring' }, bearImg(''));
  const stateEl = h('div', { class: 'cstate', 'aria-live': 'polite' }, '');
  const youEl = h('div', { class: 'ctext' }, h('span', { class: 'muted' }, 'كلامك يظهر هون'));
  const bearEl = h('div', { class: 'ctext' }, h('span', { class: 'muted' }, 'رد المساعد يظهر هون'));
  const notice = h('div');
  const muteBtn = h('button', { class: 'btn', onclick: toggleMute }, 'كتم الصوت');
  const intBtn = h('button', { class: 'btn', onclick: interrupt }, 'مقاطعة');
  const endBtn = h('button', { class: 'btn endbtn', onclick: () => call.end() }, 'إنهاء المكالمة');
  const typed = h('input', { class: 't', placeholder: 'أو اكتب رسالتك هون…', 'aria-label': 'اكتب للمساعد' });
  const typedForm = h('form', { class: 'row', style: 'width:100%;max-width:520px;margin-top:10px;flex-wrap:nowrap', onsubmit: e => { e.preventDefault(); const v = typed.value.trim(); typed.value = ''; if (v) { stopListening(); stopSpeaking(); respondText(v); } } },
    typed, h('button', { class: 'btn primary', type: 'submit' }, 'إرسال'));
  const overlay = h('div', { class: 'call', role: 'dialog', 'aria-label': 'مكالمة صوتية مع المساعد' },
    h('div', { class: 'stage' }, ring, stateEl, notice, youEl, bearEl),
    h('div', { class: 'ctrl' }, muteBtn, intBtn, endBtn), typedForm);
  document.body.append(overlay);
  activeCall = call;

  const LABEL = { listening: 'عم بسمعك…', thinking: 'عم فكّر…', speaking: 'عم بحكي…', muted: 'الميكروفون مكتوم', idle: '' };
  function setState(st) { call.state = st; ring.className = 'ring ' + st; stateEl.textContent = LABEL[st] ?? ''; }
  const warn = (msg, cls = 'warn') => notice.replaceChildren(h('div', { class: 'note ' + cls }, msg));

  if (call.engine === 'browser' && !SR) warn('هذا المتصفح ما بيدعم الميكروفون داخل الصفحة. استخدم خانة الكتابة بالأسفل، والمساعد بيرد عليك بالصوت. جرّب Chrome على أندرويد أو Safari على آيفون.');

  // ----- listening -----
  function stopListening() {
    if (call.srec) { call.srec.onstop = null; try { call.srec.stop(); } catch (_) {} call.srec = null; call.vadStop = true; }
    if (call.rec) { call.rec.onend = null; call.rec.onresult = null; call.rec.onerror = null; try { call.rec.abort(); } catch (_) {} call.rec = null; }
  }
  function listen() {
    if (!call.active) return;
    if (call.muted) return setState('muted');
    if (call.micDenied) return setState('idle');
    if (call.engine === 'server') return listenServer();
    return listenBrowser();
  }

  async function listenServer() {
    try {
      if (!call.stream) call.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (_) {
      call.micDenied = true; setState('idle');
      return warn('ما قدرت أوصل للميكروفون. اسمح للمتصفح باستخدامه من إعدادات الموقع، أو اكتب رسالتك بالأسفل.');
    }
    if (!call.active) return;
    if (call.ac.state === 'suspended') await call.ac.resume().catch(() => {});
    if (!call.analyser) { call.analyser = call.ac.createAnalyser(); call.analyser.fftSize = 1024; call.ac.createMediaStreamSource(call.stream).connect(call.analyser); }
    const mime = pickRecorderMime();
    const chunks = [];
    const rec = new MediaRecorder(call.stream, mime ? { mimeType: mime } : undefined);
    call.srec = rec; call.vadStop = false;
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const data = new Uint8Array(call.analyser.fftSize);
    let started = false, lastVoice = 0, voiceFrames = 0, floor = 0, calib = 0;
    const t0 = Date.now();
    let sending = false;
    const finish = send => {
      if (sending) return; sending = true;
      rec.onstop = async () => {
        if (call.srec !== rec) return; call.srec = null;
        if (!call.active) return;
        if (send) {
          const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
          await respondAudio(blob);
        } else listen();
      };
      try { rec.stop(); } catch (_) { call.srec = null; listen(); }
    };
    rec.start(250);
    setState('listening');
    (function tick() {
      if (!call.active || call.srec !== rec || call.vadStop) return;
      call.analyser.getByteTimeDomainData(data);
      let sum = 0; for (let i = 0; i < data.length; i++) { const x = (data[i] - 128) / 128; sum += x * x; }
      const rms = Math.sqrt(sum / data.length), now = Date.now();
      if (now - t0 < 400) { floor = (floor * calib + rms) / (calib + 1); calib++; }
      const threshold = Math.max(0.03, floor * 3);
      if (now - t0 >= 400 && rms > threshold) { started = true; lastVoice = now; voiceFrames++; }
      if (started && now - lastVoice > 1300) return finish(voiceFrames >= 4);
      if (started && now - t0 > 28000) return finish(true);
      if (!started && now - t0 > 25000) return finish(false); // nobody spoke: restart the recording window
      setTimeout(tick, 50);
    })();
  }

  async function respondAudio(blob) {
    setState('thinking');
    try {
      const audio = await blobToBase64(blob);
      const r = await api('/voice', { method: 'POST', body: { audio, mime: blob.type || 'audio/webm' } });
      if (!call.active) return;
      if (!r.heard) { listen(); return; }
      youEl.textContent = r.heard; bearEl.textContent = r.reply;
      S.chat.push({ role: 'user', content: r.heard }, { role: 'assistant', content: r.reply });
      speak(r.reply);
    } catch (e) {
      if (!call.active) return;
      if (e.status === 501 || e.status === 502) { // server voice unavailable -> use the browser engine
        call.engine = SR ? 'browser' : 'server'; call.ttsOk = false;
        warn(SR ? 'الصوت المتقدم غير متاح الآن، انتقلت للميكروفون العادي بالمتصفح.' : e.message, SR ? 'info' : 'warn');
        if (SR) return listen();
      } else warn(e.message);
      setTimeout(listen, 1200);
    }
  }

  function listenBrowser() {
    if (!SR) return setState('idle');
    stopListening();
    const rec = new SR(); call.rec = rec;
    rec.lang = 'ar-SA'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let finalText = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
      youEl.textContent = (finalText + ' ' + interim).trim();
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { call.micDenied = true; setState('idle'); warn('ما قدرت أوصل للميكروفون. اسمح للمتصفح باستخدامه من إعدادات الموقع، أو اكتب رسالتك بالأسفل.'); }
    };
    rec.onend = () => {
      if (!call.active || call.rec !== rec) return;
      call.rec = null;
      if (finalText.trim()) respondText(finalText.trim());
      else if (call.state === 'listening' && !call.micDenied && !call.muted) setTimeout(listen, 250);
    };
    try { rec.start(); setState('listening'); } catch (_) { setTimeout(listen, 500); }
  }

  async function respondText(text) {
    youEl.textContent = text;
    setState('thinking');
    try {
      const r = await api('/chat', { method: 'POST', body: { message: text } });
      S.chat.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
      if (!call.active) return;
      bearEl.textContent = r.reply;
      speak(r.reply);
    } catch (e) {
      if (!call.active) return;
      bearEl.textContent = e.message; speakBrowser('عذراً، صار عندي خطأ بسيط. احكي مرة ثانية.');
    }
  }

  // ----- speaking -----
  let stopSpeech = null;
  function stopSpeaking() { if (stopSpeech) { stopSpeech(); stopSpeech = null; } }
  async function speak(text) {
    if (!call.active) return;
    setState('speaking');
    if (call.ttsOk) {
      try {
        const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.token }, body: JSON.stringify({ text }) });
        if (!r.ok) throw new Error('tts ' + r.status);
        const url = URL.createObjectURL(await r.blob());
        if (!call.active) return URL.revokeObjectURL(url);
        let finished = false;
        const done = () => { if (finished) return; finished = true; clearTimeout(guard); URL.revokeObjectURL(url); stopSpeech = null; if (call.active && call.state === 'speaking') listen(); };
        const guard = setTimeout(done, Math.max(6000, text.length * 160));
        call.audio.onended = done; call.audio.onerror = () => { call.ttsOk = false; finished = true; clearTimeout(guard); speakBrowser(text); };
        stopSpeech = () => { finished = true; clearTimeout(guard); call.audio.onended = null; call.audio.onerror = null; call.audio.pause(); };
        call.audio.src = url;
        await call.audio.play();
        return;
      } catch (_) { call.ttsOk = false; }
    }
    speakBrowser(text);
  }
  function speakBrowser(text) {
    if (!call.active) return;
    setState('speaking');
    if (!synth) { setTimeout(listen, Math.min(6000, 800 + text.length * 40)); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[*_#`>•]/g, '').replace(/\n+/g, '. '));
    u.lang = 'ar-SA'; u.rate = 0.95;
    const v = synth.getVoices().find(x => /^ar/i.test(x.lang));
    if (v) u.voice = v; else if (synth.getVoices().length) warn('ما لقيت صوتاً عربياً على جهازك، لذلك الرد يظهر مكتوباً. فعّل الصوت العربي من إعدادات الجهاز.', 'info');
    let finished = false;
    const done = () => { if (finished) return; finished = true; clearTimeout(guard); stopSpeech = null; if (call.active && call.state === 'speaking') listen(); };
    const guard = setTimeout(done, Math.max(4000, text.length * 110));
    u.onend = done; u.onerror = done;
    stopSpeech = () => { finished = true; clearTimeout(guard); synth.cancel(); };
    synth.speak(u);
  }

  function interrupt() {
    if (call.state === 'speaking') { stopSpeaking(); listen(); }
    else if (call.state === 'listening') { stopListening(); setTimeout(listen, 100); }
  }
  function toggleMute() {
    call.muted = !call.muted;
    muteBtn.textContent = call.muted ? 'إلغاء الكتم' : 'كتم الصوت';
    if (call.muted) { stopListening(); if (call.state === 'listening') setState('muted'); }
    else if (call.state === 'muted' || call.state === 'idle') listen();
  }

  call.end = async (silent) => {
    if (!call.active) return;
    call.active = false; stopListening(); stopSpeaking();
    if (synth) synth.cancel();
    try { call.audio.pause(); } catch (_) {}
    if (call.stream) call.stream.getTracks().forEach(t => t.stop());
    if (call.ac) call.ac.close().catch(() => {});
    overlay.remove(); activeCall = null;
    if (!silent && S.tab === 'bear' && window.__redraw) window.__redraw();
  };

  const greet = `أهلاً يا ${firstName(S.me.name)}، أنا معك. احكيلي، شو بدك نراجع اليوم؟`;
  bearEl.textContent = greet; speak(greet);
}

// ---------- homework tab -----------------------------------------------------------------------------------------
function HomeworkTab() {
  const root = h('div');
  function draw() {
    const subjects = ['الكل', ...new Set(S.hw.map(x => x.subject))];
    let list = S.hw.filter(x => (S.filterSubj === 'الكل' || x.subject === S.filterSubj) && (S.filterStat === 'all' || (S.filterStat === 'todo' ? !x.done : x.done)));
    const groups = {};
    list.forEach(x => (groups[x.subject] = groups[x.subject] || []).push(x));
    root.replaceChildren(
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'الواجبات'),
        h('span', { class: 'small muted' }, S.lastSync ? `آخر تحديث ${S.lastSync.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}` : ''),
        h('button', { class: 'btn sm', onclick: () => syncHw(true) }, 'تحديث')),
      h('div', { class: 'chips' }, [['all', 'الكل'], ['todo', 'غير منجز'], ['done', 'منجز']].map(([k, l]) => h('button', { class: 'chip' + (S.filterStat === k ? ' on' : ''), onclick: () => { S.filterStat = k; draw(); } }, l))),
      h('div', { class: 'chips' }, subjects.map(s => h('button', { class: 'chip' + (S.filterSubj === s ? ' on' : ''), onclick: () => { S.filterSubj = s; draw(); } }, s))),
      !list.length && h('div', { class: 'card muted', style: 'text-align:center' }, S.hw.length ? 'ما في واجبات بهالفلتر.' : 'ما في واجبات منشورة حالياً.'),
      Object.entries(groups).map(([subj, items]) => h('div', null, h('div', { class: 'subj' }, subj), items.map(item))));
  }
  function item(x) {
    const d = x.due ? dayDiff(x.due) : null;
    return h('div', { class: 'card hwitem' + (x.done ? ' done' : '') },
      h('button', { class: 'chk' + (x.done ? ' on' : ''), 'aria-label': x.done ? 'إلغاء الإنجاز' : 'علّمه منجزاً', onclick: () => toggle(x) }, x.done ? '✓' : ''),
      h('div', { class: 'grow' }, h('div', { class: 'ttl', style: 'font-weight:700' }, x.title),
        x.due && h('span', { class: 'due' + (!x.done && d < 0 ? ' late' : !x.done && d <= 1 ? ' soon' : '') }, fmtDate(x.due)),
        h('div', { class: 'small muted', style: 'margin:6px 0' }, x.details && x.details !== x.title ? x.details : ''),
        !x.done && h('button', { class: 'btn sm', onclick: () => { window.__go('bear'); setTimeout(() => window.__sendChat(`اشرحلي هالواجب: ${x.title}`, x.id), 60); } }, 'اشرحلي')));
  }
  async function toggle(x) {
    try { const r = await api(`/homework/${x.id}/done`, { method: 'POST', body: { done: !x.done } }); S.hw = r.homework; S.me = r.user; window.__redraw(); }
    catch (e) { alert(e.message); }
  }
  draw();
  return root;
}

// ---------- teachers ------------------------------------------------------------------------------------------------
function TeachersTab() {
  const root = h('div', null, h('h2', null, 'الأساتذة'), h('div', { class: 'muted' }, 'جاري التحميل…'));
  (async () => {
    try {
      if (!S.teachers) S.teachers = (await api('/teachers')).teachers;
      root.replaceChildren(h('h2', null, 'الأساتذة'),
        S.teachers.length ? h('div', { class: 'tgrid' }, S.teachers.map(t => {
          const ph = h('div', { class: 'tph' }, t.name.trim()[0] || '?');
          if (t.photo) {
            const img = h('img', { class: 'tph', src: t.photo, alt: t.name, loading: 'lazy' });
            img.onerror = () => img.replaceWith(ph);
            return h('div', { class: 'card tcard' }, img, h('b', { class: 'ltr', dir: 'auto' }, t.name), h('div', { class: 'muted small' }, t.subject));
          }
          return h('div', { class: 'card tcard' }, ph, h('b', { dir: 'auto' }, t.name), h('div', { class: 'muted small' }, t.subject));
        })) : h('div', { class: 'card muted' }, 'ما في أساتذة مضافين بعد.'));
    } catch (e) { root.append(h('div', { class: 'note bad' }, e.message)); }
  })();
  return root;
}

// ---------- whatsapp --------------------------------------------------------------------------------------------------
function WhatsAppTab() {
  const root = h('div', null, h('h2', null, 'واتساب'), h('div', { class: 'muted' }, 'جاري التحميل…'));
  (async () => {
    try {
      const w = await api('/wa');
      if (!w.enabled) {
        root.replaceChildren(h('h2', null, 'واتساب'), h('div', { class: 'card', style: 'text-align:center' }, h('p', null, 'رقم واتساب التطبيق لسا ما تفعّل.'), h('p', { class: 'muted small' }, 'رح يظهر هون رمز QR وزر الفتح بمجرد ما تفعّل الإدارة الرقم.')));
        return;
      }
      const qr = h('div', { class: 'qrbox', role: 'img', 'aria-label': 'رمز QR لفتح محادثة المساعد على واتساب' });
      qr.innerHTML = w.svg; // generated server-side from our own wa.me link
      const btnStyle = 'display:flex;align-items:center;justify-content:center;text-decoration:none';
      root.replaceChildren(h('h2', null, 'واتساب'),
        h('div', { class: 'card', style: 'text-align:center' },
          h('div', { style: 'font-weight:800;font-size:1.1rem' }, 'مساعد Elite'),
          w.groupName && h('div', { class: 'muted', dir: 'auto' }, w.groupName),
          h('div', { class: 'muted small' }, w.lastSync ? `آخر تحديث من الجروب: ${fmtDateTime(w.lastSync)} · يتجدد كل ${w.syncMinutes} دقيقة` : `يتجدد كل ${w.syncMinutes} دقيقة`),
          h('p', { style: 'margin-top:10px' }, 'امسح الرمز بكاميرا جوالك لتفتح محادثة المساعد على واتساب، واكتب «تحديث» لتحصل على آخر الواجبات.'),
          qr,
          h('a', { class: 'btn primary block', href: w.link, target: '_blank', rel: 'noopener', style: btnStyle }, 'افتح واتساب'),
          w.groupInvite && h('a', { class: 'btn block', href: w.groupInvite, target: '_blank', rel: 'noopener', style: btnStyle + ';margin-top:10px' }, `انضم إلى جروب ${w.groupName || 'الصف'}`)),
        h('div', { class: 'note info small' }, 'الواجبات تُحدَّث من الجروب كل فترة بعد مراجعة الإدارة. في التطبيق تتحدّث القائمة تلقائياً كل 10 دقائق.'));
    } catch (e) { root.append(h('div', { class: 'note bad' }, e.message)); }
  })();
  return root;
}

// ---------- account ----------------------------------------------------------------------------------------------------
function AccountTab() {
  const a = S.me.access;
  const statusLine = a.status === 'trial' ? `أسبوع تجريبي مجاني — باقي ${a.daysLeft} ${a.daysLeft === 1 ? 'يوم' : 'أيام'}`
    : a.status === 'subscribed' ? `مشترك حتى ${new Date(a.subUntil).toLocaleDateString('ar')}` : 'انتهى الأسبوع التجريبي';
  const prev = h('div');
  const time = h('input', { class: 't', type: 'time', value: S.me.remindTime, style: 'max-width:150px' });
  const enabled = h('input', { type: 'checkbox', checked: S.me.remindEnabled });
  async function saveRem() { try { await api('/me/reminders', { method: 'POST', body: { enabled: enabled.checked, time: time.value } }); S.me.remindEnabled = enabled.checked; S.me.remindTime = time.value; } catch (e) { alert(e.message); } }
  enabled.onchange = saveRem; time.onchange = saveRem;
  return h('div', null, h('h2', null, t('account_title')),
    h('div', { class: 'card' }, h('div', { class: 'kv' }, h('span', { class: 'muted' }, t('f_name')), h('b', null, S.me.name)),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, t('f_email')), h('bdi', { class: 'ltr' }, S.me.email)),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, t('f_streak')), h('b', null, t('streak_days', S.me.streak)))),
    h('div', { class: 'card' }, h('h3', null, t('language')),
      h('div', { class: 'row' },
        h('button', { class: 'btn' + (S.lang === 'ar' ? ' primary' : ''), onclick: () => setLang('ar') }, 'العربية'),
        h('button', { class: 'btn' + (S.lang === 'en' ? ' primary' : ''), onclick: () => setLang('en') }, 'English')),
      h('p', { class: 'muted small', style: 'margin-top:8px' }, t('lang_note'))),
    h('div', { class: 'card' }, h('h3', null, t('subscription')),
      h('div', { class: 'note ' + (a.status === 'expired' ? 'bad' : 'info') }, statusLine),
      h('div', { class: 'kv' }, h('span', null, t('monthly_sub')), h('b', null, `${S.cfg.price.toLocaleString('en')} ${S.lang === 'en' ? 'SYP' : 'ليرة'}`)),
      a.status !== 'subscribed' && h('button', { class: 'btn primary block', style: 'margin-top:10px', onclick: showPaymentPlaceholder }, t('subscribe_now'))),
    h('div', { class: 'card' }, h('h3', null, t('reminders')),
      h('label', { class: 'row' }, enabled, t('enable_reminders')),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('span', null, t('reminder_time')), time),
      h('button', { class: 'btn sm', style: 'margin-top:10px', onclick: async () => {
        try { const r = await api('/reminders/preview'); prev.replaceChildren(...r.preview.map(p => h('div', { class: 'note info' }, h('b', null, p.when + ' — '), p.text)), h('div', { class: 'small muted' }, 'هذه معاينة داخل التطبيق فقط؛ لا يتم إرسال أي رسالة حقيقية الآن. الإرسال عبر واتساب سيُفعَّل لاحقاً بموافقة الطالب وولي الأمر.')); }
        catch (e) { prev.replaceChildren(h('div', { class: 'note bad' }, e.message)); }
      } }, t('preview_reminder')), prev),
    h('div', { class: 'card' }, h('h3', null, t('install_app')),
      h('p', { class: 'muted small' }, t('install_desc')),
      h('button', { class: 'btn block', onclick: showInstallHelp }, t('install_how'))),
    h('button', { class: 'btn danger block', onclick: logout }, t('logout')));
}

// ---------- admin ---------------------------------------------------------------------------------------------------------
function AdminTab() {
  const root = h('div');
  let sub = 'import';
  let ov = null;

  async function unlockScreen(msg) {
    const inp = h('input', { class: 't', type: 'password', placeholder: 'رمز الإدارة', dir: 'ltr', autocomplete: 'off' });
    root.replaceChildren(h('h2', null, 'الإدارة'),
      h('form', { class: 'card', onsubmit: async e => {
        e.preventDefault(); adminToken = inp.value.trim();
        try { await api('/admin/ping', { admin: true }); sessionStorage.setItem('dba', adminToken); draw(); }
        catch (ex) { adminToken = ''; unlockScreen(ex.message); }
      } }, h('p', { class: 'muted' }, 'هذه الصفحة محمية برمز خاص بالمدير.'), inp,
        msg && h('div', { class: 'note bad' }, msg), h('button', { class: 'btn primary block', style: 'margin-top:12px', type: 'submit' }, 'دخول')));
  }

  async function draw() {
    if (!adminToken) return unlockScreen();
    try { ov = await api('/admin/overview', { admin: true }); }
    catch (e) { adminToken = ''; sessionStorage.removeItem('dba'); return unlockScreen(e.message); }
    const segs = [['import', 'استيراد'], ['review', `مراجعة${ov.pendingCount ? ` (${ov.pendingCount})` : ''}`], ['pub', 'المنشورة'], ['students', 'الطلاب'], ['teachers', 'الأساتذة'], ['settings', 'الإعدادات']];
    const body = h('div');
    root.replaceChildren(h('h2', null, 'الإدارة'),
      ov.overdue && h('div', { class: 'note warn' }, ov.lastImportAt ? `تأخّر التصدير: كان موعده ${fmtDateTime(ov.nextDue)}. صدّر المحادثة من واتساب وارفعها الآن.` : 'لم يتم استيراد أي محادثة بعد. صدّر المحادثة من الجروب وارفعها.'),
      ov.memoryDb && h('div', { class: 'note bad' }, 'تنبيه: قاعدة البيانات مؤقتة (لا يوجد DATABASE_URL). ستضيع البيانات عند إعادة التشغيل.'),
      h('div', { class: 'seg' }, segs.map(([k, l]) => h('button', { class: 'chip' + (sub === k ? ' on' : ''), onclick: () => { sub = k; draw(); } }, l))), body);
    ({ import: AdImport, review: AdReview, pub: AdPublished, students: AdStudents, teachers: AdTeachers, settings: AdSettings })[sub](body, ov, draw);
  }
  draw();
  return root;
}

function AdImport(body, ov, redraw) {
  const ta = h('textarea', { class: 't', placeholder: 'ألصق نص المحادثة هنا…', dir: 'auto' });
  const file = h('input', { type: 'file', accept: '.txt,text/plain', class: 't' });
  const days = h('select', { class: 't' }, [7, 14, 30].map(d => h('option', { value: d, selected: d === 14 }, `آخر ${d} يوماً`)));
  const out = h('div');
  file.onchange = async () => { const f = file.files[0]; if (f) ta.value = await f.text(); };
  body.append(h('div', { class: 'card' },
    h('h3', null, 'استيراد محادثة جروب ' + (ov.groupName || '')),
    h('p', { class: 'muted small' }, 'من واتساب: افتح الجروب ← المزيد ← تصدير الدردشة ← بدون وسائط، ثم ارفع ملف النص هنا أو ألصق محتواه. لا يتم الدخول لأي حساب واتساب.'),
    h('label', { class: 'f' }, 'ملف التصدير (txt)'), file,
    h('label', { class: 'f' }, 'أو ألصق النص'), ta,
    h('label', { class: 'f' }, 'المدة المقروءة'), days,
    h('button', { class: 'btn primary block', style: 'margin-top:12px', onclick: async e => {
      const btn = e.target; btn.disabled = true; out.replaceChildren();
      try {
        const r = await api('/admin/import', { method: 'POST', admin: true, body: { text: ta.value, days: Number(days.value) } });
        out.append(h('div', { class: 'note ok' }, `قُرئت ${r.totalMessages} رسالة. مرشّحات واجبات: ${r.found} — جديدة: ${r.added}، مكررة تم تجاهلها: ${r.duplicates}. (رسائل قديمة تم تخطيها: ${r.skippedOld})`),
          r.added ? h('button', { class: 'btn', onclick: () => { document.querySelector('.seg .chip:nth-child(2)').click(); } }, 'راجع المرشّحات للموافقة') : null);
        ta.value = '';
      } catch (ex) { out.append(h('div', { class: 'note bad' }, ex.message)); }
      btn.disabled = false;
    } }, 'حلّل المحادثة'), out));
}

function AdReview(body, ov, redraw) {
  const holder = h('div', null, h('div', { class: 'muted' }, 'جاري التحميل…'));
  body.append(holder);
  (async () => {
    const { homework } = await api('/admin/homework?status=pending', { admin: true });
    if (!homework.length) { holder.replaceChildren(h('div', { class: 'card muted', style: 'text-align:center' }, 'لا يوجد مرشّحات بانتظار الموافقة.')); return; }
    holder.replaceChildren(
      h('button', { class: 'btn ok block', style: 'margin-bottom:10px', onclick: async () => { if (confirm(`نشر كل المرشّحات (${homework.length}) للطلاب؟`)) { await api('/admin/homework/approve-all', { method: 'POST', admin: true }); redraw(); } } }, 'نشر الكل'),
      homework.map(hw => {
        const s = h('input', { class: 't', value: hw.subject, 'aria-label': 'المادة' });
        const t = h('input', { class: 't', value: hw.title, dir: 'auto', 'aria-label': 'العنوان' });
        const d = h('input', { class: 't', type: 'date', value: hw.due_date || '', 'aria-label': 'الموعد' });
        const act = status => async () => { await api(`/admin/homework/${hw.id}`, { method: 'POST', admin: true, body: { subject: s.value, title: t.value, due: d.value || '', status } }); redraw(); };
        return h('div', { class: 'card' },
          h('div', { class: 'small muted' }, 'رسالة بتاريخ ' + fmtDate(hw.msg_date)),
          h('div', { class: 'note info', style: 'white-space:pre-wrap', dir: 'auto' }, hw.details),
          h('div', { class: 'row' }, h('div', { class: 'grow' }, s), h('div', { class: 'grow' }, d)), t,
          h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn ok grow', onclick: act('approved') }, 'نشر للطلاب'), h('button', { class: 'btn danger', onclick: act('rejected') }, 'رفض')));
      }));
  })().catch(e => holder.replaceChildren(h('div', { class: 'note bad' }, e.message)));
}

function AdPublished(body, ov, redraw) {
  const f = { subject: '', title: '', due: '', details: '' };
  const msg = h('div');
  body.append(h('form', { class: 'card', onsubmit: async e => {
    e.preventDefault();
    try { await api('/admin/homework', { method: 'POST', admin: true, body: f }); redraw(); } catch (ex) { msg.replaceChildren(h('div', { class: 'note bad' }, ex.message)); }
  } }, h('h3', null, 'إضافة واجب يدوياً'),
    h('label', { class: 'f' }, 'المادة'), h('input', { class: 't', required: true, placeholder: 'مثال: فيزياء', oninput: e => { f.subject = e.target.value; } }),
    h('label', { class: 'f' }, 'عنوان الواجب'), h('input', { class: 't', required: true, minlength: 3, oninput: e => { f.title = e.target.value; } }),
    h('label', { class: 'f' }, 'التفاصيل (اختياري)'), h('textarea', { class: 't', style: 'min-height:80px', oninput: e => { f.details = e.target.value; } }),
    h('label', { class: 'f' }, 'الموعد'), h('input', { class: 't', type: 'date', oninput: e => { f.due = e.target.value; } }),
    msg, h('button', { class: 'btn primary block', style: 'margin-top:12px', type: 'submit' }, 'نشر الآن')));
  const list = h('div'); body.append(list);
  (async () => {
    const { homework } = await api('/admin/homework?status=approved', { admin: true });
    list.replaceChildren(h('h3', null, `الواجبات المنشورة (${homework.length})`), ...homework.map(hw => h('div', { class: 'card row' },
      h('div', { class: 'grow' }, h('b', null, hw.subject), ' · ', hw.title, hw.due_date ? h('div', { class: 'small muted' }, fmtDate(hw.due_date)) : null),
      h('button', { class: 'btn danger sm', onclick: async () => { if (confirm('حذف هذا الواجب؟')) { await api(`/admin/homework/${hw.id}`, { method: 'DELETE', admin: true }); redraw(); } } }, 'حذف'))));
  })();
}

function AdStudents(body, ov, redraw) {
  const list = h('div', null, h('div', { class: 'muted' }, 'جاري التحميل…')); body.append(list);
  (async () => {
    const { students } = await api('/admin/students', { admin: true });
    const L = { trial: 'تجربة', subscribed: 'مشترك', expired: 'منتهية' };
    list.replaceChildren(h('h3', null, `الطلاب (${students.length})`), !students.length && h('div', { class: 'card muted' }, 'لم يسجّل أحد بعد.'),
      ...students.map(s => h('div', { class: 'card' },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, s.name), h('span', { class: 'stat ' + s.status }, L[s.status] + (s.status === 'trial' ? ` · ${s.daysLeft} يوم` : ''))),
        h('div', { class: 'small muted' }, h('bdi', { class: 'ltr' }, s.email), ` · سجّل ${new Date(s.createdAt).toLocaleDateString('ar')} · سلسلة ${s.streak}`),
        h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: async () => { await api(`/admin/students/${s.id}/subscription`, { method: 'POST', admin: true, body: { active: s.status !== 'subscribed' } }); redraw(); } }, s.status === 'subscribed' ? 'إلغاء الاشتراك' : 'تفعيل اشتراك 30 يوماً'))));
  })();
}

function AdTeachers(body, ov, redraw) {
  const f = { name: '', subject: '', photo: '' };
  const msg = h('div');
  const photo = h('input', { type: 'file', accept: 'image/*', class: 't', onchange: async () => { const file = photo.files[0]; f.photo = file ? await shrink(file) : ''; } });
  body.append(h('form', { class: 'card', onsubmit: async e => {
    e.preventDefault();
    try { await api('/admin/teachers', { method: 'POST', admin: true, body: f }); S.teachers = null; redraw(); } catch (ex) { msg.replaceChildren(h('div', { class: 'note bad' }, ex.message)); }
  } }, h('h3', null, 'إضافة أستاذ'),
    h('label', { class: 'f' }, 'الاسم'), h('input', { class: 't', required: true, dir: 'auto', oninput: e => { f.name = e.target.value; } }),
    h('label', { class: 'f' }, 'المادة'), h('input', { class: 't', required: true, oninput: e => { f.subject = e.target.value; } }),
    h('label', { class: 'f' }, 'الصورة (اختيارية)'), photo, msg,
    h('div', { class: 'note info small' }, 'لا تضف أرقام هواتف أو أسماء مستخدمين.'),
    h('button', { class: 'btn primary block', type: 'submit' }, 'إضافة')));
  const list = h('div'); body.append(list);
  (async () => {
    const { teachers } = await api('/admin/teachers', { admin: true });
    list.replaceChildren(...teachers.map(t => h('div', { class: 'card row' }, h('b', { class: 'grow', dir: 'auto' }, t.name, ' · ', h('span', { class: 'muted' }, t.subject)),
      h('button', { class: 'btn danger sm', onclick: async () => { if (confirm('حذف الأستاذ؟')) { await api(`/admin/teachers/${t.id}`, { method: 'DELETE', admin: true }); S.teachers = null; redraw(); } } }, 'حذف'))));
  })();
}

function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 360, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => rej(new Error('تعذّر قراءة الصورة')); img.src = url;
  });
}

function AdSettings(body, ov, redraw) {
  const f = { groupName: ov.groupName, remindEvery: ov.remindEvery, waNumber: ov.waNumber ? '+' + ov.waNumber : '', groupInvite: ov.groupInvite || '', autoPublish: !!ov.autoPublish };
  const msg = h('div');
  body.append(h('form', { class: 'card', onsubmit: async e => {
    e.preventDefault();
    try { await api('/admin/settings', { method: 'POST', admin: true, body: f }); msg.replaceChildren(h('div', { class: 'note ok' }, 'تم الحفظ.')); setTimeout(redraw, 700); }
    catch (ex) { msg.replaceChildren(h('div', { class: 'note bad' }, ex.message)); }
  } },
    h('h3', null, 'مصدر الواجبات'),
    h('label', { class: 'f' }, 'اسم الجروب الكامل'), h('input', { class: 't', value: f.groupName, dir: 'auto', oninput: e => { f.groupName = e.target.value; } }),
    h('label', { class: 'f' }, 'تذكير التصدير'),
    h('select', { class: 't', onchange: e => { f.remindEvery = Number(e.target.value); } }, [30, 60].map(m => h('option', { value: m, selected: m === f.remindEvery }, `كل ${m} دقيقة`))),
    h('div', { class: 'kv', style: 'margin-top:10px' }, h('span', { class: 'muted' }, 'آخر استيراد'), h('b', null, fmtDateTime(ov.lastImportAt))),
    h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'موعد التصدير التالي'), h('b', { style: ov.overdue ? 'color:var(--bad)' : '' }, ov.nextDue ? fmtDateTime(ov.nextDue) : '—')),
    h('label', { class: 'f', style: 'display:flex;gap:8px;align-items:center' }, h('input', { type: 'checkbox', checked: f.autoPublish, onchange: e => { f.autoPublish = e.target.checked; } }), 'نشر واجبات الجروب تلقائياً للطلاب بدون مراجعة (قد تظهر رسائل خاطئة)'),
    h('label', { class: 'f' }, 'رابط دعوة الجروب (يظهر للطلاب زر «انضم»)'), h('input', { class: 't', dir: 'ltr', placeholder: 'https://chat.whatsapp.com/…', value: f.groupInvite, oninput: e => { f.groupInvite = e.target.value; } }),
    h('h3', { style: 'margin-top:18px' }, 'واتساب التطبيق'),
    h('div', { class: 'note warn' }, 'هذا الرقم سيظهر لجميع الطلاب (رابط ورمز QR). لا تستخدم رقماً شخصياً، استخدم رقماً مخصصاً للتطبيق.'),
    h('label', { class: 'f' }, 'الرقم بالصيغة الدولية'), h('input', { class: 't', dir: 'ltr', placeholder: '+9639XXXXXXXX', value: f.waNumber, oninput: e => { f.waNumber = e.target.value; } }),
    msg, h('button', { class: 'btn primary block', style: 'margin-top:12px', type: 'submit' }, 'حفظ الإعدادات')),
    ov.waSvg ? h('div', { class: 'card', style: 'text-align:center' }, h('h3', null, 'معاينة رمز QR الذي يراه الطلاب'),
      (() => { const q = h('div', { class: 'qrbox' }); q.innerHTML = ov.waSvg; return q; })(),
      h('a', { class: 'small', href: ov.waLink, target: '_blank', rel: 'noopener' }, 'تجربة الرابط')) : h('div', { class: 'note info' }, 'أدخل رقم واتساب التطبيق واحفظ، وسيظهر هنا رمز QR كما يراه الطلاب.'),
    AdLink(ov, redraw),
    h('div', { class: 'card small muted' },
      h('div', null, 'نص الذكاء الاصطناعي: ', h('b', null, { groq: 'Groq', openai: 'OpenAI', gemini: 'Gemini', claude: 'Claude' }[ov.aiProvider] || 'غير مربوط')),
      h('div', null, 'الصوت: ', h('b', null, ov.voiceOn ? `${ov.sttProvider} (سمع) + ${ov.ttsProvider} (نطق)` : 'غير مفعّل')),
      h('div', null, 'قاعدة البيانات: ', h('b', null, ov.memoryDb ? 'مؤقتة' : 'PostgreSQL'))));
}

// Linked-device bridge status + the one-time pairing QR (rendered server-side, polled while visible).
function AdLink(ov, redraw) {
  const l = ov.link || {};
  const box = h('div', { class: 'card', style: 'text-align:center' });
  const label = { qr: 'بانتظار مسح الرمز', connected: 'متصل', reconnecting: 'يعيد الاتصال', loggedout: 'تم فصل الجهاز', offline: 'خدمة الربط غير شغّالة' }[l.state] || 'لم يتم الربط بعد';
  box.append(h('h3', null, 'ربط واتساب لقراءة الجروب'),
    h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'الحالة'), h('b', null, label)));
  if (l.state === 'connected') box.append(h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'الجروب'), h('b', { style: l.groupFound ? '' : 'color:var(--bad)' }, l.groupFound ? 'تم العثور عليه' : 'غير موجود — تأكد أن الرقم عضو بالجروب واسمه مطابق')));
  if (l.svg) {
    const q = h('div', { class: 'qrbox' }); q.innerHTML = l.svg;
    box.append(h('div', { class: 'note info', style: 'text-align:start' }, 'من واتساب على الرقم المخصص: الأجهزة المرتبطة ثم ربط جهاز، وامسح هذا الرمز.'), q);
  } else if (!l.state || l.state === 'offline') {
    box.append(h('div', { class: 'note warn', style: 'text-align:start' }, 'شغّل خدمة الربط (مجلد bridge) على استضافة تعمل باستمرار، وسيظهر الرمز هنا.'));
  }
  if (l.state === 'qr' || l.state === 'reconnecting') { const t = setTimeout(() => { if (box.isConnected && document.visibilityState === 'visible') redraw(); }, 20000); void t; }
  return box;
}

// Pull the latest published homework (new items approved by admin) when a tab opens / app regains focus.
let syncing = false;
async function syncHw(force) {
  if (syncing || !S.me || !S.token || !S.me.access.allowed || (!force && !['bear', 'hw'].includes(S.tab))) return;
  syncing = true;
  try {
    const tab = S.tab;
    const r = await api('/homework');
    const changed = JSON.stringify(r.homework) !== JSON.stringify(S.hw);
    S.hw = r.homework; S.me = r.user; S.lastSync = new Date();
    if ((changed || force) && S.tab === tab && !activeCall && window.__redraw) window.__redraw();
  } catch (_) { /* offline or auth: ignore */ } finally { syncing = false; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncHw(); });
setInterval(() => { if (document.visibilityState === 'visible') syncHw(); }, 10 * 60 * 1000); // auto-refresh every 10 minutes

// ---------- boot ----------------------------------------------------------------------------------------------------------
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.deferredInstall = e; });
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

(async function boot() {
  try { S.cfg = await api('/config'); } catch (_) {}
  if (S.token) {
    try { S.me = (await api('/me')).user; await loadData(); } catch (_) { /* 401 handled */ }
  }
  renderApp();
})();
})();
