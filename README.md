# المساعد — واجبات الصف التاسع (Elite)

تطبيق PWA: Node + Express + PostgreSQL. يعمل على أندرويد وآيفون (إضافة للشاشة الرئيسية).

## تشغيل محلي
```bash
npm install
ADMIN_TOKEN=any-code npm start      # بدون DATABASE_URL يستخدم قاعدة بيانات مؤقتة بالذاكرة
```

## النشر على Render
1. ارفع المجلد إلى مستودع GitHub (خاص).
2. في Render: New ← Blueprint ← اختر المستودع (يقرأ `render.yaml` وينشئ الخدمة وقاعدة PostgreSQL).
3. عند الطلب الصق `GEMINI_API_KEY` (أو `ANTHROPIC_API_KEY`).
4. بعد النشر: Dashboard ← الخدمة ← Environment ← انسخ قيمة `ADMIN_TOKEN` (رمز الإدارة).
5. افتح الرابط، وادخل تبويب «الإدارة» بالرمز.

## صورة المساعد والأيقونات
غيّر علامة المساعد في `public/img/assistant.png` (PNG مربّع)، ثم:
```bash
node scripts/make-icons.js     # يعيد توليد أيقونات التثبيت (يحتاج playwright)
```
أو استبدل يدوياً: `icon-192.png`, `icon-512.png`, `icon-maskable.png`, `apple-touch-icon.png`.
صورة الأستاذ: من الإدارة ← الأساتذة (أو ضع `public/img/teachers/hasanain.jpg`).

## الواجبات من واتساب (رسمياً وبدون ربط غير رسمي)
المدير يصدّر محادثة الجروب يدوياً (بدون وسائط) كل 30/60 دقيقة ويرفع الملف من الإدارة ← استيراد.
التطبيق يحلّل، يحجب الأرقام، يخفي أسماء المرسلين، يتجاهل المكرر، ولا ينشر قبل موافقة المدير.

## جاهز للربط لاحقاً
- الدفع: `showPaymentPlaceholder()` في `public/app.js` + تفعيل الاشتراك من الخادم (`users.sub_until`).
- تذكيرات واتساب الرسمية: `lib/reminders.js` (WhatsApp Business API، رقم مخصص، موافقة، قوالب معتمدة).

## الذكاء الاصطناعي والصوت
- `GEMINI_API_KEY` (من Google AI Studio): نص + فهم الصوت + نطق عربي من الخادم (يعمل على كل الأجهزة).
- بدونه: يُستخدم `ANTHROPIC_API_KEY` للنص فقط، وإلا ردود محلية محدودة. الصوت يرجع لميكروفون ونطق المتصفح.
- اختياري: `GEMINI_MODEL` (الافتراضي `gemini-flash-latest`)، `GEMINI_TTS_MODEL`، `GEMINI_VOICE`.
