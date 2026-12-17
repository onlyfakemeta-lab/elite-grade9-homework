'use strict';
// Parses a WhatsApp "Export chat" text file (manual export by the admin).
// No WhatsApp account is accessed; this only reads text the admin uploads/pastes.
// Sender names/numbers are NEVER returned: only message text + date.
const crypto = require('crypto');

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
function normDigits(s) {
  return s.replace(/[٠-٩]/g, d => AR_DIGITS.indexOf(d)).replace(/[۰-۹]/g, d => FA_DIGITS.indexOf(d));
}

// [17/12/2025, 15:45:12] Name: text   |   17/12/2025, 3:45 PM - Name: text
const LINE_RE = /^[\u200e\u200f\u202a-\u202e]*\[?(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?[\s\u202f\u00a0]*([AaPp]\.?[Mm]\.?|ص|م)?\]?[\s\u202f\u00a0]*(?:-[\s\u202f\u00a0]*)?(.*)$/;

const SKIP_TEXT = /(media omitted|omitted|<attached|تم حذف هذه الرسالة|this message was deleted|image omitted|sticker omitted|video omitted|audio omitted|document omitted|تم استبعاد|messages and calls are end-to-end|الرسائل والمكالمات مشفرة)/i;

const HW_RE = new RegExp([
  'واجب', 'وظيف', 'homework', '\\bhw\\b', 'كويز', 'quiz', 'تحضير', 'اختبار', 'امتحان', 'مذاكر', 'سبيلينج', 'spelling',
  'test', 'exam', 'deadline', '\\bdue\\s*(date|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b',
  'تسليم', 'سلّم', 'سلم', 'حل\\s', 'ورقة\\s*عمل', 'worksheet', 'assignment', 'project', 'مشروع',
  'مراجعة', 'ادرس', 'اِدرس', 'studying', 'prepare', 'تدريب', 'أسئلة', 'اسئلة', 'صفحة', 'صفحه', 'page\\s?\\d',
].join('|'), 'i');

const SUBJECTS = [
  ['فيزياء', /فيزياء|فيزيا|physics|الضغط|القوة|الحركة/i],
  ['كيمياء', /كيمياء|كيميا|chemistry|chem\b/i],
  ['رياضيات', /رياضيات|رياضة|math|جبر|هندسة|معادل|algebra|geometry/i],
  ['إنجليزي', /إنجليزي|انجليزي|إنكليزي|انكليزي|english|spelling|vocab|grammar|essay|بي\s?سبيلينج/i],
  ['عربي', /(لغة|اللغة)\s*العربية|عربي|نحو|إملاء|املاء|قواعد|نصوص/i],
  ['علوم', /علوم|أحياء|احياء|biology|science|bio\b/i],
  ['تاريخ', /تاريخ|history/i],
  ['جغرافيا', /جغرافيا|جغرافية|geography/i],
  ['ديانة', /ديانة|تربية إسلامية|تربية اسلامية|قرآن|قران|إسلامية/i],
  ['معلوماتية', /معلوماتية|حاسوب|كمبيوتر|computer|\bict\b|برمجة|coding/i],
  ['فرنسي', /فرنسي|french|français/i],
];

const WEEKDAYS = { 'الأحد': 0, 'الاحد': 0, 'الاثنين': 1, 'الإثنين': 1, 'الثلاثاء': 2, 'الأربعاء': 3, 'الاربعاء': 3, 'الخميس': 4, 'الجمعة': 5, 'السبت': 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

function maskPrivate(text) {
  let t = text.replace(/@\u2068?\+?\d[\d\s\-]{5,}\u2069?/g, '@••••');
  t = t.replace(/\+?\d[\d\s\-().]{6,}\d/g, m => (m.replace(/\D/g, '').length >= 8 ? '••••' : m));
  return t;
}

function iso(d) { return d.toISOString().slice(0, 10); }

function detectSubject(text) {
  for (const [name, re] of SUBJECTS) if (re.test(text)) return name;
  return 'عام';
}

function detectDue(text, msgDate) {
  const base = new Date(msgDate + 'T00:00:00Z');
  const m = text.match(/(?<![\d:])(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?(?![\d:])/);
  if (m) {
    const day = +m[1], mon = +m[2];
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
      let year = m[3] ? +m[3] : base.getUTCFullYear();
      if (year < 100) year += 2000;
      let d = new Date(Date.UTC(year, mon - 1, day));
      if (!m[3] && d < base) d = new Date(Date.UTC(year + 1, mon - 1, day));
      if (!isNaN(d)) return iso(d);
    }
  }
  if (/غد[اًا]|بكرة|بكره|tomorrow/i.test(text)) return iso(new Date(base.getTime() + 86400000));
  for (const [w, idx] of Object.entries(WEEKDAYS)) {
    if (new RegExp(w, 'i').test(text)) {
      let diff = (idx - base.getUTCDay() + 7) % 7;
      if (diff === 0) diff = 7;
      return iso(new Date(base.getTime() + diff * 86400000));
    }
  }
  return null;
}

function parseChat(raw) {
  const text = normDigits(String(raw || '')).replace(/\r/g, '');
  const lines = text.split('\n');
  const msgs = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(LINE_RE);
    if (m) {
      let [, a, b, y, hh, mm, ap, rest] = m;
      a = +a; b = +b; y = +y; hh = +hh;
      if (y < 100) y += 2000;
      let day = a, mon = b;
      if (a <= 12 && b > 12) { day = b; mon = a; } // m/d/y style
      if (day < 1 || day > 31 || mon < 1 || mon > 12) { if (cur) cur.text += '\n' + line; continue; }
      if (ap) {
        const pm = /^[Pp]|م/.test(ap);
        if (pm && hh < 12) hh += 12;
        if (!pm && hh === 12) hh = 0;
      }
      const sep = rest.indexOf(': ');
      cur = null;
      if (sep === -1) continue; // system message (no sender)
      const body = rest.slice(sep + 2);
      cur = { date: `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`, time: `${String(hh).padStart(2, '0')}:${mm}`, text: body };
      msgs.push(cur);
    } else if (cur) {
      cur.text += '\n' + line;
    }
  }
  return msgs;
}

function textHash(text, date) {
  const n = text.toLowerCase().replace(/[\s\u200e\u200f\u202a-\u202e.,!؟?،:;'"()\-_*~]/g, '');
  return crypto.createHash('sha1').update(date + '|' + n).digest('hex');
}

// Returns homework candidates. `days` limits how far back we look.
function extractCandidates(raw, { days = 14, today = new Date() } = {}) {
  const msgs = parseChat(raw);
  const minDate = iso(new Date(today.getTime() - days * 86400000));
  const out = [];
  let skippedOld = 0, notHomework = 0;
  for (const m of msgs) {
    const t = m.text.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
    if (t.length < 8 || SKIP_TEXT.test(t)) { notHomework++; continue; }
    if (m.date < minDate) { skippedOld++; continue; }
    if (!HW_RE.test(t)) { notHomework++; continue; }
    const masked = maskPrivate(t);
    const firstLine = masked.split('\n').map(s => s.trim()).filter(Boolean)[0] || masked;
    out.push({
      subject: detectSubject(masked),
      title: firstLine.slice(0, 140),
      details: masked.slice(0, 800),
      due_date: detectDue(masked, m.date),
      msg_date: m.date,
      src_hash: textHash(t, m.date),
    });
  }
  return { total: msgs.length, skippedOld, notHomework, candidates: out };
}

module.exports = { parseChat, extractCandidates, maskPrivate, detectSubject, detectDue, textHash };
