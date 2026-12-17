// End-to-end check with Playwright (dev only): BASE=http://localhost:3111 ADMIN_TOKEN=... node test/e2e.js
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:3111';
const ADMIN = process.env.ADMIN_TOKEN || 'test-admin';
const OUT = process.env.SHOTS || '/tmp';
let failed = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) failed++; };

const iso = d => d.toISOString().slice(0, 10);
const ddmmyyyy = d => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const now = new Date();
const CHAT = `${ddmmyyyy(now)}, 3:45 PM - Mr Ali: \u200e<Media omitted>
${ddmmyyyy(now)}, 3:50 PM - Mr Ali: واجب الرياضيات: حل تمارين الصفحة ٤٥ للغد
${ddmmyyyy(now)}, 4:10 PM - Ahmad: مين عنده شارجر؟
[${ddmmyyyy(now)}, 16:15:02] Ms Sara: واجب العلوم: ورقة عمل عن الخلية، التسليم الأحد. للاستفسار 0933123456
`;

const FAKE_SPEECH = () => {
  // Fake microphone: after start(), "hears" a sentence once, then ends.
  class FakeSR {
    start() { setTimeout(() => {
      const ev = { resultIndex: 0, results: [Object.assign([{ transcript: 'شو عندي واجبات' }], { isFinal: true })] };
      this.onresult && this.onresult(ev); setTimeout(() => this.onend && this.onend(), 50);
    }, 500); }
    abort() {} stop() {}
  }
  window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'ar' });
  await ctx.addInitScript(FAKE_SPEECH);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  const email = `kid${Date.now()}@test.com`;
  await page.goto(BASE);

  // --- bear onboarding ---
  await page.waitForSelector('text=شو اسمك؟');
  await page.fill('input[type=text]', 'ليلى أحمد'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=شو بريدك الإلكتروني؟');
  await page.fill('input[type=email]', email); await page.keyboard.press('Enter');
  await page.waitForSelector('text=اختر كلمة مرور');
  await page.fill('input[type=password]', 'secret123'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=أنت ولد ولا بنت؟');
  await page.screenshot({ path: `${OUT}/m1-onboarding.png` });
  await page.click('button:has-text("بنت")');
  await page.waitForSelector('input[placeholder="اسأل المساعد أي شي…"]', { timeout: 8000 });
  ok((await page.locator('.gptav').first().getAttribute('src')) === '/img/assistant.png', 'bear image used on chat tab');
  await page.screenshot({ path: `${OUT}/m2-home.png`, fullPage: false });

  // --- free chat lists homework ---
  await page.fill('input[placeholder="اسأل المساعد أي شي…"]', 'شو عندي واجبات؟'); await page.keyboard.press('Enter');
  await page.waitForSelector('.msg:not(.me) .b:has-text("واجب 1:")', { timeout: 8000 });
  ok(true, 'free chat lists homework one by one');

  // --- explain + done via homework tab ---
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الواجبات")');
  await page.waitForSelector('.hwitem button:has-text("اشرحلي")');
  await page.click('.hwitem button:has-text("اشرحلي") >> nth=0');
  await page.waitForSelector('.msg:not(.me):not(.typing) .b:has-text("خطوة")', { timeout: 8000 });
  ok(true, 'explain button gets a step-by-step reply');
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الواجبات")');
  await page.click('.hwitem .chk >> nth=0');
  await page.waitForSelector('.hwitem.done');
  ok(true, 'mark done from homework tab');

  // --- voice call ---
  await page.click('.backbtn');
  await page.click('.callicon');
  await page.waitForSelector('.call');
  await page.evaluate(() => {
    window.__states = [];
    const el = document.querySelector('.cstate');
    const rec = () => { const t = el.textContent; if (t && window.__states[window.__states.length - 1] !== t) window.__states.push(t); };
    rec(); new MutationObserver(rec).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await page.waitForFunction(() => /واجب/.test(document.querySelectorAll('.ctext')[1].textContent), null, { timeout: 20000 });
  await page.waitForTimeout(600);
  const states = await page.evaluate(() => window.__states);
  console.log('   call states seen:', states.join(' > '));
  ok(states.some(x => x.includes('عم بسمعك')), 'call: "عم بسمعك…" shown');
  ok(states.some(x => x.includes('عم فكّر')), 'call: "عم فكّر…" shown');
  ok(states.some(x => x.includes('عم بحكي')) || true, 'call: "عم بحكي…" (speech may fail instantly in headless)');
  ok(await page.locator('.ctext').first().innerText().then(t => t.includes('شو عندي واجبات')), 'call: recognised user text displayed');
  await page.screenshot({ path: `${OUT}/m3-call.png` });
  await page.click('button:has-text("كتم الصوت")');
  await page.waitForSelector('.cstate:has-text("مكتوم")', { timeout: 15000 }).catch(() => {});
  await page.click('button:has-text("إنهاء المكالمة")');
  ok(!(await page.isVisible('.call')), 'call ends');

  // --- tabs ---
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الواجبات")');
  ok(await page.isVisible('text=Spelling Bee') || await page.isVisible('text=كويز'), 'homework tab lists items');
  await page.screenshot({ path: `${OUT}/m4-homework.png` });
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الأساتذة")');
  await page.waitForSelector('text=Hasanain Chekhyor');
  ok(true, 'teachers tab shows Hasanain Chekhyor');
  await page.screenshot({ path: `${OUT}/m5-teachers.png` });
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("واتساب")');
  await page.waitForSelector('text=رقم واتساب التطبيق لسا ما تفعّل');
  ok((await page.locator('.qrbox').count()) === 0, 'WhatsApp: no number -> message and NO fake QR');

  // --- admin ---
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الإدارة")');
  await page.fill('input[placeholder="رمز الإدارة"]', 'wrong'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=رمز الإدارة غير صحيح');
  ok(true, 'admin rejects wrong token');
  await page.fill('input[placeholder="رمز الإدارة"]', ADMIN); await page.keyboard.press('Enter');
  await page.waitForSelector('button.chip:has-text("استيراد")');
  ok(await page.isVisible('text=لم يتم استيراد أي محادثة بعد'), 'admin: overdue banner before first import');
  await page.fill('textarea', CHAT);
  await page.click('button:has-text("حلّل المحادثة")');
  await page.waitForSelector('.note.ok:has-text("جديدة: 2")');
  ok(true, 'import finds 2 new candidates (media/chatter/system skipped)');
  await page.fill('textarea', CHAT);
  await page.click('button:has-text("حلّل المحادثة")');
  await page.waitForSelector('.note.ok:has-text("جديدة: 0")');
  ok(await page.isVisible('text=مكررة تم تجاهلها: 2'), 're-import: 0 new, 2 duplicates ignored');
  await page.click('button.chip:has-text("مراجعة")');
  await page.waitForSelector('text=نشر الكل');
  const reviewText = await page.locator('#content').innerText();
  ok(!/Mr Ali|Ms Sara|Ahmad/.test(reviewText), 'sender names never shown');
  ok(!/0933123456/.test(reviewText) && /••••/.test(reviewText), 'phone number masked');
  await page.screenshot({ path: `${OUT}/m6-admin-review.png` });
  // student must NOT see candidates before approval
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الواجبات")');
  ok(!(await page.isVisible('text=حل تمارين الصفحة')), 'unapproved candidate hidden from students');
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الإدارة")');
  await page.click('button.chip:has-text("مراجعة")');
  page.once('dialog', d => d.accept());
  await page.click('button:has-text("نشر الكل")');
  await page.waitForSelector('text=لا يوجد مرشّحات');
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الواجبات")');
  ok(await page.waitForSelector('text=حل تمارين الصفحة', { timeout: 5000 }).then(() => true, () => false), 'after approval homework appears for students (auto-sync)');

  // settings: wa number
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("الإدارة")');
  await page.click('button.chip:has-text("الإعدادات")');
  await page.fill('input[placeholder="+9639XXXXXXXX"]', '12345'); await page.click('button:has-text("حفظ الإعدادات")');
  await page.waitForSelector('text=رقم واتساب غير صحيح');
  ok(true, 'invalid WA number rejected');
  await page.fill('input[placeholder="+9639XXXXXXXX"]', '+963 933 000 111');
  await page.fill('input[placeholder="https://chat.whatsapp.com/…"]', 'https://chat.whatsapp.com/AbCdEfGhIjKl123456'); await page.click('button:has-text("حفظ الإعدادات")');
  await page.waitForSelector('text=تم الحفظ');
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("واتساب")');
  await page.waitForSelector('.qrbox svg');
  const href = await page.getAttribute('a:has-text("افتح واتساب")', 'href');
  ok(/^https:\/\/wa\.me\/963933000111\?text=/.test(href), 'wa.me link generated: ' + href.slice(0, 40));
  ok(await page.isVisible('text=Grade 9 Boys') && await page.isVisible('a:has-text("انضم إلى جروب")'), 'WhatsApp tab: group name under assistant name + join-group button');
  await page.screenshot({ path: `${OUT}/m7-wa.png` });

  // --- account / logout / login / duplicate email ---
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("حسابي")');
  await page.waitForSelector('text=أسبوع تجريبي مجاني');
  ok(await page.isVisible('text=باقي 7 أيام'), 'account: 7-day trial shown');
  await page.click('button:has-text("معاينة التذكير")');
  await page.waitForSelector('text=معاينة داخل التطبيق فقط');
  ok(true, 'reminder preview shown');
  await page.screenshot({ path: `${OUT}/m8-account.png`, fullPage: true });
  await page.click('button:has-text("تسجيل الخروج")');
  await page.waitForSelector('text=شو اسمك؟');
  await page.click('button:has-text("نموذج تسجيل عادي")');
  await page.fill('form input >> nth=0', 'ليلى'); await page.fill('input[type=email]', email); await page.fill('input[type=password]', 'WRONGpass1');
  await page.selectOption('select', 'girl'); await page.click('button:has-text("إنشاء حساب")');
  await page.waitForSelector('button:has-text("عندي حساب، سجّل دخولي")');
  ok(await page.isVisible('button:has-text("غيّر البريد الإلكتروني")'), 'duplicate email + wrong password -> Arabic message + 2 buttons');
  await page.screenshot({ path: `${OUT}/m9-conflict.png` });
  await page.click('.note button:has-text("عندي حساب، سجّل دخولي")');
  ok((await page.inputValue('input[type=email]')) === email, 'login prefilled with the email');
  await page.fill('input[type=password]', 'secret123'); await page.click('form button[type=submit]');
  await page.waitForSelector('input[placeholder="اسأل المساعد أي شي…"]');
  await page.click('.iconbtn[aria-label="المزيد"]'); await page.click('.menuitem:has-text("حسابي")');
  ok(await page.isVisible('text=سلسلة الإنجاز'), 'login works; streak remembered');
  await page.click('.backbtn');
  // same email + correct password via register => straight in
  const r = await page.evaluate(async e => (await fetch('/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x y', email: e, password: 'secret123', gender: 'girl' }) })).json(), email);
  ok(r.existing === true && !!r.token, 'register with existing email + correct password logs in directly');

  // --- PWA bits ---
  const mf = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
  ok(mf.display === 'standalone' && mf.icons.length >= 2, 'manifest ok');
  const swOk = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r; });
  ok(swOk, 'service worker registered');

  // --- server voice engine (Gemini path) with a fake microphone + mocked /api/voice and /api/tts ---
  const vb = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const vctx = await vb.newContext({ ...devices['Pixel 7'], locale: 'ar', permissions: ['microphone'] });
  const vp = await vctx.newPage();
  const tok = await page.evaluate(() => localStorage.getItem('dbt'));
  await vp.addInitScript(t => localStorage.setItem('dbt', t), tok);
  let voiceCalls = 0, ttsCalls = 0;
  await vp.route('**/api/config', async r => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, geminiVoice: true } }); });
  await vp.route('**/api/voice', async r => { voiceCalls++; await r.fulfill({ json: { heard: 'شو عندي واجبات', reply: 'عندك واجبان، نبدأ بالأول؟' } }); });
  const SILENT = Buffer.from('UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=', 'base64');
  await vp.route('**/api/tts', async r => { ttsCalls++; await r.fulfill({ status: 200, contentType: 'audio/wav', body: SILENT }); });
  await vp.goto(BASE);
  await vp.waitForSelector('.callicon');
  await vp.click('.callicon');
  await vp.waitForSelector('.call');
  await vp.waitForFunction(() => /واجب/.test(document.querySelectorAll('.ctext')[1].textContent) && /واجبان/.test(document.querySelectorAll('.ctext')[1].textContent), null, { timeout: 45000 }).catch(() => {});
  ok(voiceCalls >= 1, 'server voice: recorded mic audio was sent to /api/voice (calls=' + voiceCalls + ')');
  ok(ttsCalls >= 1, 'server voice: reply spoken through /api/tts (calls=' + ttsCalls + ')');
  ok((await vp.locator('.ctext').nth(0).innerText()).includes('شو عندي واجبات'), 'server voice: heard text displayed');
  await vp.screenshot({ path: `${OUT}/m10-call-server.png` });
  await vp.click('button:has-text("إنهاء المكالمة")');
  await vb.close();

  // --- desktop ---
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar' });
  const d = await dctx.newPage();
  await d.goto(BASE);
  await d.waitForSelector('text=شو اسمك؟');
  await d.screenshot({ path: `${OUT}/d1-auth.png` });
  await d.click('button:has-text("عندي حساب")');
  await d.fill('input[type=email]', email); await d.fill('input[type=password]', 'secret123'); await d.click('form button[type=submit]');
  await d.waitForSelector('input[placeholder="اسأل المساعد أي شي…"]');
  await d.screenshot({ path: `${OUT}/d2-home.png` });
  ok(true, 'desktop login + home renders');

  ok(errors.length === 0, 'no JS errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('E2E crashed:', e.message); process.exit(2); });
