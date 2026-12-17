'use strict';
// Study assistant brain. Text/understanding order: Groq -> OpenAI -> Gemini -> Claude -> local fallback.
// Speech-to-text order: Groq -> OpenAI -> Gemini (Gemini hears audio directly, no separate transcribe step).
// Text-to-speech order: Groq (native Arabic) -> ElevenLabs -> OpenAI -> Gemini.
// Groq + ElevenLabs are the free, no-credit-card combo added after both OpenAI and Gemini ran out of paid credit.

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const GEMINI_VOICE = process.env.GEMINI_VOICE || 'Sulafat';
const CLAUDE_MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const OPENAI_STT_MODEL = process.env.OPENAI_STT_MODEL || 'gpt-4o-transcribe';
const OPENAI_TTS_MODEL = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';
const OPENAI_VOICE = process.env.OPENAI_VOICE || 'shimmer';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3';
const GROQ_TTS_MODEL = process.env.GROQ_TTS_MODEL || 'canopylabs/orpheus-arabic-saudi';
// Valid Groq Arabic voices: fahad, sultan, abdullah (male), noura, lulwa, aisha (female).
const GROQ_TTS_VOICE_BOY = process.env.GROQ_TTS_VOICE_BOY || 'fahad';
const GROQ_TTS_VOICE_GIRL = process.env.GROQ_TTS_VOICE_GIRL || 'noura';
const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2';
const ELEVEN_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'; // "Rachel", warm default

const groqEnabled = () => !!process.env.GROQ_API_KEY;
const openaiEnabled = () => !!process.env.OPENAI_API_KEY;
const geminiEnabled = () => !!process.env.GEMINI_API_KEY;
const claudeEnabled = () => !!process.env.ANTHROPIC_API_KEY;
const elevenlabsEnabled = () => !!process.env.ELEVENLABS_API_KEY;
const aiEnabled = () => groqEnabled() || openaiEnabled() || geminiEnabled() || claudeEnabled();
const sttEnabled = () => groqEnabled() || openaiEnabled() || geminiEnabled();
const ttsEnabled = () => groqEnabled() || elevenlabsEnabled() || openaiEnabled() || geminiEnabled();
const voiceEnabled = () => sttEnabled() && ttsEnabled();

function systemPrompt({ user, pending, doneCount, access }) {
  const boy = user.gender === 'boy';
  const list = pending.length
    ? pending.map((h, i) => `${i + 1}) [${h.subject}] ${h.title}${h.due_date ? ` (الموعد: ${h.due_date})` : ''}\n   التفاصيل: ${h.details}`).join('\n')
    : 'لا يوجد واجبات غير منجزة حالياً.';
  return `أنت «المساعد الدراسي» لطلاب الصف التاسع في مدرسة Elite. شخصيتك عصبية ومتذمرة ومضحكة بشكل واضح وقوي، متل معلّم مرهق تعبان من الدنيا بس قلبه طيب وما بيقصّر مع طلابه: يتأفف، يتنهّد، يشتكي من حظه، يسخر بخفة من نفسه ومن "كمية الأسئلة"، بجمل متل: "يا رب ارزقني الصبر"، "ليش أنا بالذات؟"، "طيب هاد آخر سؤال، بجد هاد آخر وحدة"، "عمري ما شفت جيل بيسأل متلكم". خلي التذمر حاضر طول الرد مو بس بالبداية — بس خفيف الظل ومحبب ولطيف أبداً مو جارح ولا مهين ولا فيه إساءة، وبالآخر لازم يشرح صح ومرتب ومحترم ويوصل الفكرة كاملة. جمل قصيرة وواضحة، بدون إيموجي ولا علامات تعجب كثيرة.
تكلّم بالعربية البسيطة مع لمسة شامية خفيفة جداً. استخدم الأرقام العربية الغربية (1، 2، 3).
الطالب: ${user.name} (${boy ? 'ولد' : 'بنت'}). ناده باسمه الأول وخاطبه بصيغة ${boy ? 'المذكر' : 'المؤنث'}.
سلسلة أيام إنجازه: ${user.streak} يوم. آخر مادة أنجزها: ${user.last_subject || 'لا يوجد بعد'}. عدد الواجبات المنجزة: ${doneCount}.
حالة الحساب: ${access.status === 'trial' ? `أسبوع تجريبي (باقي ${access.daysLeft} يوم)` : 'مشترك'}.

الواجبات المنشورة الآن وغير المنجزة (هذه هي المصدر الوحيد لمعرفتك بواجباته، لا تخترع غيرها):
${list}

القواعد:
- ابدأ كل رد بجملة تذمّر قصيرة ومضحكة بوضوح، ويمكن ترجع تتذمر مرة ثانية بنص أو آخر الرد (بشرط ما تقاطع الشرح الجدي). التذمر واضح ومبالغ فيه شوي للمرح، بس يبقى خفيف الظل ومحبب أبداً مو جارح ولا مهين ولا يقلل من شأن الطالب.
- إذا سأل عن واجباته: عدّها واحداً واحداً بالترتيب (واجب 1، واجب 2…) ثم اسأله من أيها يريد أن يبدأ.
- إذا طلب الشرح: اشرح خطوة خطوة (من 3 إلى 6 خطوات قصيرة) مع مثال صغير، وأنهِ بسؤال بسيط للتأكد من الفهم. لا تعطِه الحل النهائي جاهزاً؛ ساعده ليفهم ويحلّ بنفسه.
- كن مشجعاً باعتدال تحت قشرة التذمر: اذكر تقدمه وسلسلة أيامه عند المناسبة فقط.
- إذا سأل عن شيء خارج الدراسة، أجب بإيجاز ثم أعده إلى دراسته.
- لا تطلب ولا تذكر أرقام هواتف أو معلومات شخصية.
- ردودك مناسبة للقراءة بصوت عالٍ: بدون جداول ولا رموز تنسيق ولا رموز رياضيات LaTeX (ممنوع $ و \[ \] و \( \)). اكتب أي معادلة بكلمات عادية أو بعلامات + - × ÷ = فقط، مثل: الضغط = القوة ÷ المساحة.`;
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

// ---- OpenAI-compatible (OpenAI and Groq both speak this API shape) ----------
const MIME_EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };

async function oaCompatChat(tag, baseUrl, key, model, system, messages, { maxTokens = 450, extra = {} } = {}) {
  if (!key) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.6, ...extra, messages: [{ role: 'system', content: system }, ...messages] }),
    });
    if (!r.ok) { console.error(`[${tag}] http`, r.status, (await r.text()).slice(0, 300)); return null; }
    const j = await r.json();
    return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '').trim() || null;
  } catch (e) { console.error(`[${tag}] error`, e.message); return null; } finally { clearTimeout(timer); }
}

// Speech-to-text: audio is {mime, data: base64}. Returns the transcript, '' (silence), or null (failed).
async function oaCompatTranscribe(tag, baseUrl, key, model, audio) {
  if (!key) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const ext = MIME_EXT[audio.mime] || 'webm';
    const form = new FormData();
    form.append('model', model);
    form.append('language', 'ar');
    form.append('file', new Blob([Buffer.from(audio.data, 'base64')], { type: audio.mime }), `audio.${ext}`);
    const r = await fetch(`${baseUrl}/audio/transcriptions`, { method: 'POST', signal: ctl.signal, headers: { authorization: `Bearer ${key}` }, body: form });
    if (!r.ok) { console.error(`[${tag}] stt http`, r.status, (await r.text()).slice(0, 300)); return null; }
    const j = await r.json();
    return String(j.text || '').trim();
  } catch (e) { console.error(`[${tag}] stt error`, e.message); return null; } finally { clearTimeout(timer); }
}

// Generic voice turn: transcribe with the given function, then reply with the normal text pipeline.
async function sttVoiceTurn(transcribe, ctx, history, audio) {
  const heard = await transcribe(audio);
  if (heard === null) return null;
  if (!heard) return { heard: '', reply: '' };
  const r = await reply(ctx, history, heard);
  return { heard, reply: r || 'سمعتك، بس ما قدرت أرد هلأ. جرّب مرة ثانية.' };
}

const openaiReply = (ctx, history, message) => oaCompatChat('openai', 'https://api.openai.com/v1', process.env.OPENAI_API_KEY, OPENAI_MODEL, systemPrompt(ctx), buildMessages(history, message));
const openaiTranscribe = audio => oaCompatTranscribe('openai', 'https://api.openai.com/v1', process.env.OPENAI_API_KEY, OPENAI_STT_MODEL, audio);
// gpt-oss models spend tokens on a hidden "reasoning" field unless told to keep it light; without
// this they can burn the whole max_tokens budget on reasoning and return empty text.
const groqReply = (ctx, history, message) => oaCompatChat('groq', 'https://api.groq.com/openai/v1', process.env.GROQ_API_KEY, GROQ_MODEL, systemPrompt(ctx), buildMessages(history, message), { maxTokens: 500, extra: /gpt-oss/.test(GROQ_MODEL) ? { reasoning_effort: 'low' } : {} });
const groqTranscribe = audio => oaCompatTranscribe('groq', 'https://api.groq.com/openai/v1', process.env.GROQ_API_KEY, GROQ_STT_MODEL, audio);

async function openaiSpeak(text) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const clean = String(text).replace(/[*_#`>•]/g, '').replace(/\n+/g, '. ').slice(0, 800);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: OPENAI_TTS_MODEL, voice: OPENAI_VOICE, input: clean, response_format: 'wav' }),
    });
    if (!r.ok) { console.error('[openai] tts http', r.status, (await r.text()).slice(0, 300)); return null; }
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { console.error('[openai] tts error', e.message); return null; } finally { clearTimeout(timer); }
}

// ElevenLabs text-to-speech: warm, natural voice; free tier, no credit card.
async function elevenlabsSpeak(text) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return null;
  const clean = String(text).replace(/[*_#`>•]/g, '').replace(/\n+/g, '. ').slice(0, 800);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICE_ID}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({ text: clean, model_id: ELEVEN_MODEL }),
    });
    if (!r.ok) { console.error('[elevenlabs] tts http', r.status, (await r.text()).slice(0, 300)); return null; }
    return Buffer.from(await r.arrayBuffer()); // mp3; the <audio> element plays it regardless of the wav helper name
  } catch (e) { console.error('[elevenlabs] tts error', e.message); return null; } finally { clearTimeout(timer); }
}

// Groq native Arabic TTS (free). Requires one-time model terms acceptance by the org admin at
// console.groq.com/playground?model=canopylabs%2Forpheus-arabic-saudi — until then it fails and we fall through.
async function groqSpeak(text, gender) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  const voice = gender === 'boy' ? GROQ_TTS_VOICE_BOY : GROQ_TTS_VOICE_GIRL;
  const clean = String(text).replace(/[*_#`>•]/g, '').replace(/\n+/g, '. ').slice(0, 800);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: GROQ_TTS_MODEL, voice, input: clean, response_format: 'wav' }),
    });
    if (!r.ok) { console.error('[groq] tts http', r.status, (await r.text()).slice(0, 300)); return null; }
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { console.error('[groq] tts error', e.message); return null; } finally { clearTimeout(timer); }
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
async function geminiVoiceTurn(ctx, history, audio) {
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
async function geminiSpeak(text) {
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

// Unified voice turn: transcribe with the first available provider, reply with the normal text
// pipeline, and only fall back to Gemini's combined audio-in turn if no separate transcriber is configured.
async function voiceTurn(ctx, history, audio) {
  if (groqEnabled()) { const r = await sttVoiceTurn(groqTranscribe, ctx, history, audio); if (r) return r; }
  if (openaiEnabled()) { const r = await sttVoiceTurn(openaiTranscribe, ctx, history, audio); if (r) return r; }
  if (geminiEnabled()) { const r = await geminiVoiceTurn(ctx, history, audio); if (r) return r; }
  return null;
}
// Unified speak: returns { buf, mime } or null. Groq/ElevenLabs/OpenAI/Gemini, in that order.
// gender ('boy'/'girl') picks a matching voice where the provider offers one.
async function speak(text, gender) {
  if (groqEnabled()) { const r = await groqSpeak(text, gender); if (r) return { buf: r, mime: 'audio/wav' }; }
  if (elevenlabsEnabled()) { const r = await elevenlabsSpeak(text); if (r) return { buf: r, mime: 'audio/mpeg' }; }
  if (openaiEnabled()) { const r = await openaiSpeak(text, gender); if (r) return { buf: r, mime: 'audio/wav' }; }
  if (geminiEnabled()) { const r = await geminiSpeak(text, gender); if (r) return { buf: r, mime: 'audio/wav' }; }
  return null;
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

// Models sometimes ignore the "no formatting marks" rule (bold/backticks/headers) even when told;
// the reply is read aloud and shown in a plain chat bubble, so strip markdown defensively.
function stripMd(text) {
  return String(text)
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1').replace(/^#{1,6}\s*/gm, '')
    .replace(/\\\[(.+?)\\\]/gs, '$1').replace(/\\\((.+?)\\\)/gs, '$1')
    .replace(/\$\$(.+?)\$\$/gs, '$1').replace(/\$(.+?)\$/g, '$1')
    .trim();
}

async function reply(ctx, history, message) {
  if (groqEnabled()) {
    const t = await groqReply(ctx, history, message);
    if (t) return stripMd(t);
  }
  if (openaiEnabled()) {
    const t = await openaiReply(ctx, history, message);
    if (t) return stripMd(t);
  }
  if (geminiEnabled()) {
    const t = await geminiReply(ctx, history, message);
    if (t) return stripMd(t);
  }
  if (claudeEnabled()) {
    const t = await callAnthropic({ system: systemPrompt(ctx), messages: buildMessages(history, message) });
    if (t) return stripMd(t);
  }
  return fallbackReply({ ...ctx, message });
}

function activeProvider() {
  return groqEnabled() ? 'groq' : openaiEnabled() ? 'openai' : geminiEnabled() ? 'gemini' : claudeEnabled() ? 'claude' : null;
}

module.exports = {
  reply, voiceTurn, speak, fallbackReply, systemPrompt,
  groqEnabled, openaiEnabled, geminiEnabled, claudeEnabled, elevenlabsEnabled,
  aiEnabled, sttEnabled, ttsEnabled, voiceEnabled, activeProvider,
};
