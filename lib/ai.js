'use strict';
// Dabdoub brain: Anthropic API when ANTHROPIC_API_KEY is set, friendly rule-based fallback otherwise.

const MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';

function systemPrompt({ user, pending, doneCount, access }) {
  const boy = user.gender === 'boy';
  const list = pending.length
    ? pending.map((h, i) => `${i + 1}) [${h.subject}] ${h.title}${h.due_date ? ` (الموعد: ${h.due_date})` : ''}\n   التفاصيل: ${h.details}`).join('\n')
    : 'لا يوجد واجبات غير منجزة حالياً.';
  return `أنت «دبدوب»، دب لطيف وذكي يساعد طلاب الصف التاسع في مدرسة Elite على واجباتهم.
تكلّم بالعربية بلهجة شامية خفيفة وبسيطة، بجمل قصيرة وواضحة، بدون مبالغة طفولية وبدون إيموجي كثير (إيموجي واحد بالكثير).
الطالب: ${user.name} (${boy ? 'ولد' : 'بنت'}). نادِه باسمه الأول وخاطبه بصيغة ${boy ? 'المذكر' : 'المؤنث'}.
سلسلة أيام إنجازه: ${user.streak} يوم. آخر مادة خلّصها: ${user.last_subject || 'لا يوجد بعد'}. عدد الواجبات المنجزة: ${doneCount}.
تجربته: ${access.status === 'trial' ? `أسبوع تجريبي (باقي ${access.daysLeft} يوم)` : 'مشترك'}.

الواجبات المنشورة الآن وغير المنجزة:
${list}

قواعد:
- إذا سأل عن الواجبات: عدّها واحداً واحداً بالترتيب (واجب 1، واجب 2…) ثم اسأله من أيهم يبدأ.
- إذا طلب الشرح: اشرح خطوة خطوة (٣ إلى ٦ خطوات قصيرة) مع مثال صغير، وأنهِ بسؤال بسيط يتأكد فيه أنه فهم. لا تحلّ له الواجب كاملاً جاهزاً؛ ساعده يفهم ويحلّ بنفسه.
- شجّعه، وتذكّر تقدمه وسلسلة أيامه، ولا تخترع واجبات غير الموجودة بالقائمة.
- إذا سألك عن شيء خارج الدراسة، رُد بلطف بإيجاز ثم أرجعه للدراسة.
- لا تطلب ولا تذكر أرقام هواتف أو معلومات شخصية.`;
}

async function callAnthropic({ system, messages }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 700, system, messages }),
    });
    if (!r.ok) { console.error('[ai] http', r.status, (await r.text()).slice(0, 200)); return null; }
    const j = await r.json();
    const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    return text || null;
  } catch (e) {
    console.error('[ai] error', e.message);
    return null;
  } finally { clearTimeout(timer); }
}

// ---- fallback --------------------------------------------------------------
function first(user) { return user.name.trim().split(/\s+/)[0]; }

function hintsFor(hw) {
  const t = `${hw.subject} ${hw.title} ${hw.details}`;
  if (/ضغط|pressure/i.test(t)) {
    return [
      'الضغط = القوة ÷ المساحة، يعني P = F / A (الوحدة باسكال Pa = نيوتن لكل متر مربع).',
      'بالسائل الضغط بيزيد مع العمق: P = ρ × g × h (الكثافة × تسارع الجاذبية × العمق). كل ما نزلت أكتر، الضغط أكبر.',
      'بالحالة العادية (جسم صلب على سطح): القوة هي وزن الجسم F = m × g، والمساحة هي مساحة التماس بين الجسم والسطح.',
      'انتبه للوحدات: حوّل سم² لـ م² قبل ما تعوّض (١ م² = ١٠٠٠٠ سم²).',
      'جرّب مثال: صندوق وزنه ٢٠٠ نيوتن مساحة قاعدته ٠٫٥ م²، كم ضغطه على الأرض؟ (الجواب ٤٠٠ باسكال).',
    ];
  }
  if (/spelling|كلمات|words/i.test(t)) {
    return [
      'قسّم الـ ١٠٠ كلمة على أيام المسابقة: كل يوم ١٠ إلى ١٥ كلمة بدل ما تتراكم عليك.',
      'لكل كلمة: اقرأها بصوت عالي، اكتبها بتقطيع المقاطع (syl-la-ble)، ثم اكتبها من الذاكرة بدون ما تطالع.',
      'ضع علامة على الكلمات اللي غلطت فيها وارجع لها آخر اليوم.',
      'اطلب من حدا من أهلك أو من صاحبك يختبرك شفهياً (تهجّى الكلمة حرف حرف).',
      'قبل المسابقة (٢٤/١٢) اعمل مراجعة كاملة وركّز على الكلمات الصعبة.',
    ];
  }
  return [
    `اقرأ المطلوب مرتين وحدّد بالضبط شو لازم تسلّم (${hw.title}).`,
    'اكتب الأفكار أو القوانين اللي بتعرفها عن هاد الموضوع من دفترك أو كتابك.',
    'ابدأ بأسهل جزء، وبعدين انتقل للأصعب خطوة خطوة.',
    'راجع جوابك، وإذا علقت بنقطة قلّي أي نقطة بالضبط وبشرحها لك.',
  ];
}

function fallbackReply({ user, pending, message, hwId }) {
  const name = first(user);
  const m = (message || '').trim();
  const target = hwId ? pending.find(h => h.id === hwId) : null;

  if (target || /اشرح|شرح|فهمني|كيف (أحل|احل|أدرس|ادرس)/.test(m)) {
    const hw = target || pending[0];
    if (!hw) return `ما عندك واجب متبقي لأشرحه يا ${name}. إذا في شي بدك تفهمه احكيلي اسم الدرس.`;
    const steps = hintsFor(hw).map((s, i) => `${i + 1}) ${s}`).join('\n');
    return `تمام يا ${name}، خلّينا نمشي خطوة خطوة بواجب «${hw.title}»:\n\n${steps}\n\nفهمت الفكرة؟ جرّب الخطوة الأولى واحكيلي شو طلع معك.`;
  }
  if (/واجب|شو عندي|كم|وظيف/.test(m)) {
    if (!pending.length) return `ما عندك واجبات متبقية يا ${name}، خلصت كل شي! ارتاح شوي.`;
    const list = pending.map((h, i) => `واجب ${i + 1}: ${h.subject} — ${h.title}${h.due_date ? ` (الموعد ${h.due_date.slice(8)}/${h.due_date.slice(5, 7)})` : ''}`).join('\n');
    return `عندك ${pending.length === 1 ? 'واجب واحد' : pending.length === 2 ? 'واجبين' : pending.length + ' واجبات'} يا ${name}:\n\n${list}\n\nمن أيهم بدك نبلّش؟`;
  }
  if (/يوم|مدرس|كيف كان|تعبان|زهقان|ممتاز|حلو|منيح/.test(m)) {
    return `الله يعطيك العافية يا ${name}! ${pending.length ? `عندك ${pending.length} ${pending.length === 1 ? 'واجب' : 'واجبات'} بانتظارك، نبلّش بأسهلهم؟` : 'وكمان ما عندك واجبات، يومك حلو!'}`;
  }
  if (/نصيحة|دراس|ادرس|أدرس|ركز|تركيز/.test(m)) {
    return 'نصيحتي: ادرس ٢٥ دقيقة بتركيز كامل وبدون موبايل، وبعدين ارتاح ٥ دقائق. وكرّر ٣ مرات. وبالآخر اكتب لنفسك ٣ أشياء تعلمتها.';
  }
  return `أنا معك يا ${name}. ${pending.length ? `عندك ${pending.length} ${pending.length === 1 ? 'واجب' : 'واجبات'}، قلّي «شو عندي واجبات» أو «اشرحلي» وبنبلّش.` : 'قلّي شو بدك نراجع سوا؟'}\n(ملاحظة: مفتاح الذكاء الاصطناعي لسا مش مربوط على الخادم، فردودي الآن محدودة.)`;
}

function buildMessages(history, userText) {
  const out = [];
  for (const h of history) {
    const role = h.role === 'assistant' ? 'assistant' : 'user';
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n' + h.content;
    else out.push({ role, content: h.content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (out.length && out[out.length - 1].role === 'user') out[out.length - 1].content += '\n' + userText;
  else out.push({ role: 'user', content: userText });
  return out;
}

async function reply(ctx, history, message) {
  const messages = buildMessages(history, message);
  const text = await callAnthropic({ system: systemPrompt(ctx), messages });
  return text || fallbackReply({ ...ctx, message });
}

module.exports = { reply, fallbackReply, systemPrompt };
