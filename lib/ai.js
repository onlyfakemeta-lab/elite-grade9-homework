'use strict';
// Study assistant brain. Provider order: Gemini (GEMINI_API_KEY) -> Claude (ANTHROPIC_API_KEY) -> local fallback.

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const GEMINI_VOICE = process.env.GEMINI_VOICE || 'Sulafat';
const CLAUDE_MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';

const geminiEnabled = () => !!process.env.GEMINI_API_KEY;
const claudeEnabled = () => !!process.env.ANTHROPIC_API_KEY;
const aiEnabled = () => geminiEnabled() || claudeEnabled();

function systemPrompt({ user, pending, doneCount, access }) {
  const boy = user.gender === 'boy';
  const list = pending.length
    ? pending.map((h, i) => `${i + 1}) [${h.subject}] ${h.title}${h.due_date ? ` (الموعد: ${h.due_date})` : ''}\n   التفاصيل: ${h.details}`).join('\n')
    : 'لا يوجد واجبات غير منجزة حالياً.';
  return `أنت «المساعد الدراسي» لطلاب الصف التاسع في مدرسة Elite. شخصيتك هادئة ورصينة ومحترمة، مثل معلّم خاص صبور: جمل قصيرة وواضحة، بدون مبالغة ولا تدليل ولا إيموجي ولا علامات تعجب كثيرة.
تكلّم بالعربية البسيطة مع لمسة شامية خفيفة جداً. استخدم الأرقام العربية الغربية (1، 2، 3).
الطالب: ${user.name} (${boy ? 'ولد' : 'بنت'}). ناده باسمه الأول وخاطبه بصيغة ${boy ? 'المذكر' : 'المؤنث'}.
سلسلة أيام إنجازه: ${user.streak} يوم. آخر مادة أنجزها: ${user.last_subject || 'لا يوجد بعد'}. عدد الواجبات المنجزة: ${doneCount}.
حالة الحساب: ${access.status === 'trial' ? `أسبوع تجريبي (باقي ${access.daysLeft} يوم)` : 'مشترك'}.

الواجبات المنشورة الآن وغير المنجزة (هذه هي المصدر الوحيد لمعرفتك بواجباته، لا تخترع غيرها):
${list}

القواعد:
- إذا سأل عن واجباته: عدّها واحداً واحداً بالترتيب (واجب 1، واجب 2…) ثم اسأله من أيها يريد أن يبدأ.
- إذا طلب الشرح: اشرح خطوة خطوة (من 3 إلى 6 خطوات قصيرة) مع مثال صغير، وأنهِ بسؤال بسيط للتأكد من الفهم. لا تعطِه الحل النهائي جاهزاً؛ ساعده ليفهم ويحلّ بنفسه.
- كن مشجعاً باعتدال: اذكر تقدمه وسلسلة أيامه عند المناسبة فقط.
- إذا سأل عن شيء خارج الدراسة، أجب بإيجاز ثم أعده إلى دراسته.
- لا تطلب ولا تذكر أرقام هواتف أو معلومات شخصية.
- ردودك مناسبة للقراءة بصوت عالٍ: بدون جداول ولا رموز تنسيق.`;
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
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 700, system, messages }),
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


// ---- Gemini ---------------------------------------------------------------------
async function geminiCall(model, body, timeoutMs = 30000) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    if (!r.ok) { console.error('[gemini] http', r.status, (await r.text()).slice(0, 300)); return null; }
    return await r.json();
  } catch (e) { console.error('[gemini] error', e.message); return null; } finally { clearTimeout(timer); }
}
const geminiText = j => ((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [])
  .filter(p => p.text).map(p => p.text).join('\n').trim() || null;

function geminiContents(history, userText, audio) {
  const out = [];
  for (const h of history) {
    const role = h.role === 'assistant' ? 'model' : 'user';
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].parts[0].text += '\n' + h.content;
    else out.push({ role, parts: [{ text: h.content }] });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  const parts = audio ? [{ inlineData: { mimeType: audio.mime, data: audio.data } }, { text: userText }] : [{ text: userText }];
  out.push({ role: 'user', parts });
  return out;
}

async function geminiReply(ctx, history, message) {
  const j = await geminiCall(GEMINI_MODEL, {
    systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
    contents: geminiContents(history, message),
    generationConfig: { maxOutputTokens: 450, temperature: 0.6, thinkingConfig: { thinkingBudget: 0 } },
  });
  return geminiText(j);
}

// Voice turn: Gemini hears the audio, returns what it heard + the reply (JSON).
async function voiceTurn(ctx, history, audio) {
  const instruction = 'استمع إلى تسجيل الطالب. اكتب ما قاله حرفياً في الحقل heard (بالعربية، وإن كان فارغاً أو غير مفهوم اجعله سلسلة فارغة)، ثم اكتب ردّك عليه في الحقل reply وفق قواعدك. أجب بـ JSON فقط.';
  const j = await geminiCall(GEMINI_MODEL, {
    systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
    contents: geminiContents(history, instruction, audio),
    generationConfig: {
      maxOutputTokens: 220, temperature: 0.5, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 },
      responseSchema: { type: 'OBJECT', properties: { heard: { type: 'STRING' }, reply: { type: 'STRING' } }, required: ['heard', 'reply'] },
    },
  }, 25000);
  const t = geminiText(j);
  if (!t) return null;
  try { const o = JSON.parse(t); return { heard: String(o.heard || '').trim(), reply: String(o.reply || '').trim() }; } catch (_) { return null; }
}

// Text-to-speech -> WAV buffer (or null).
function pcmToWav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
async function speak(text) {
  const clean = String(text).replace(/[*_#`>•]/g, '').replace(/\n+/g, '. ').slice(0, 800);
  const j = await geminiCall(GEMINI_TTS_MODEL, {
    contents: [{ parts: [{ text: clean }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_VOICE } } } },
  }, 25000);
  const part = j && j.candidates && j.candidates[0] && j.candidates[0].content && (j.candidates[0].content.parts || []).find(p => p.inlineData && p.inlineData.data);
  if (!part) return null;
  const buf = Buffer.from(part.inlineData.data, 'base64');
  const mime = String(part.inlineData.mimeType || '');
  if (/wav/i.test(mime) || buf.slice(0, 4).toString() === 'RIFF') return buf;
  const m = mime.match(/rate=(\d+)/);
  return pcmToWav(buf, m ? Number(m[1]) : 24000);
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
    if (!pending.length) return `ما عندك واجبات متبقية يا ${name}. أحسنت، أنجزت كل شيء.`;
    const list = pending.map((h, i) => `واجب ${i + 1}: ${h.subject} — ${h.title}${h.due_date ? ` (الموعد ${h.due_date.slice(8)}/${h.due_date.slice(5, 7)})` : ''}`).join('\n');
    return `عندك ${pending.length === 1 ? 'واجب واحد' : pending.length === 2 ? 'واجبين' : pending.length + ' واجبات'} يا ${name}:\n\n${list}\n\nمن أيهم بدك نبلّش؟`;
  }
  if (/يوم|مدرس|كيف كان|تعبان|زهقان|ممتاز|حلو|منيح/.test(m)) {
    return `الله يعطيك العافية يا ${name}! ${pending.length ? `عندك ${pending.length} ${pending.length === 1 ? 'واجب' : 'واجبات'} بانتظارك، نبلّش بأسهلهم؟` : 'وكمان ما عندك واجبات، يومك حلو!'}`;
  }
  if (/نصيحة|دراس|ادرس|أدرس|ركز|تركيز/.test(m)) {
    return 'نصيحتي: ادرس ٢٥ دقيقة بتركيز كامل وبدون موبايل، وبعدين ارتاح ٥ دقائق. وكرّر ٣ مرات. وبالآخر اكتب لنفسك ٣ أشياء تعلمتها.';
  }
  return `أنا معك يا ${name}. ${pending.length ? `عندك ${pending.length} ${pending.length === 1 ? 'واجب' : 'واجبات'}، قلّي «شو عندي واجبات» أو «اشرحلي» وبنبلّش.` : 'قلّي شو بدك نراجع سوا؟'}\n(ملاحظة: مفتاح الذكاء الاصطناعي غير مربوط على الخادم، لذلك ردودي الآن محدودة.)`;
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
  if (geminiEnabled()) {
    const t = await geminiReply(ctx, history, message);
    if (t) return t;
  }
  if (claudeEnabled()) {
    const t = await callAnthropic({ system: systemPrompt(ctx), messages: buildMessages(history, message) });
    if (t) return t;
  }
  return fallbackReply({ ...ctx, message });
}

module.exports = { reply, voiceTurn, speak, fallbackReply, systemPrompt, geminiEnabled, claudeEnabled, aiEnabled };
