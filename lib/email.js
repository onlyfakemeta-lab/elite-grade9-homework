'use strict';
// Sends the signup verification code by email via Resend (free, no credit card: resend.com).
const FROM = () => process.env.RESEND_FROM || 'المساعد الدراسي <onboarding@resend.dev>';
const emailEnabled = () => !!process.env.RESEND_API_KEY;

async function sendCode(email, code) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        from: FROM(),
        to: [email],
        subject: `كود التفعيل: ${code}`,
        html: `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;color:#222">
          <p>أهلاً بك في المساعد الدراسي لطلاب الصف التاسع.</p>
          <p>كود تفعيل حسابك:</p>
          <p style="font-size:30px;font-weight:bold;letter-spacing:6px">${code}</p>
          <p style="color:#777">الكود صالح لمدة 10 دقائق. إذا لم تطلب هذا الكود تجاهل الرسالة.</p>
        </div>`,
      }),
    });
    if (!r.ok) { console.error('[resend] http', r.status, (await r.text()).slice(0, 300)); return false; }
    return true;
  } catch (e) { console.error('[resend] error', e.message); return false; } finally { clearTimeout(timer); }
}

module.exports = { emailEnabled, sendCode };
