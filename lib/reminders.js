'use strict';
// Reminders: in-app PREVIEW now. No real messages are sent.
//
// Later integration plan (official WhatsApp Business Platform / Cloud API only):
//   - A dedicated business number (not a personal one).
//   - Explicit opt-in from the student AND a parent/guardian before any message.
//   - Outside the 24h customer-service window only pre-approved message TEMPLATES may be sent
//     (e.g. "homework_reminder" with {{1}}=name, {{2}}=count).
//   - Implement `send(user, template, params)` below and call it from a scheduler (Render cron job).

function dayDiff(due) {
  if (!due) return null;
  const a = new Date(due + 'T00:00:00Z').getTime();
  const b = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
  return Math.round((a - b) / 86400000);
}

function buildPreview(user, pendingHomework) {
  const name = user.name.split(' ')[0];
  const n = pendingHomework.length;
  const items = [];
  if (n === 0) {
    items.push({ when: user.remind_time, text: `يا ${name}، ما عندك واجبات متبقية اليوم. عاش! 🎉` });
    return items;
  }
  const count = n === 1 ? 'واجب واحد' : n === 2 ? 'واجبين' : `${n} واجبات`;
  items.push({ when: user.remind_time, text: `مرحباً ${name}، عندك ${count} لسا ما خلصتهم. افتح الدبدوب وخلّينا نبدأ.` });
  const soon = pendingHomework.filter(h => { const d = dayDiff(h.due_date); return d !== null && d >= 0 && d <= 1; });
  for (const h of soon) {
    const d = dayDiff(h.due_date);
    items.push({ when: '19:00', text: `تذكير: «${h.title}» (${h.subject}) ${d === 0 ? 'موعده اليوم' : 'موعده بكرة'}.` });
  }
  return items;
}

const provider = {
  name: 'whatsapp-business-api',
  configured: false, // becomes true once WABA credentials + approved templates exist
  async send(/* user, template, params */) {
    throw new Error('WhatsApp Business API غير مربوط بعد (يتطلب رقماً مخصصاً وقوالب معتمدة وموافقة ولي الأمر).');
  },
};

module.exports = { buildPreview, provider };
