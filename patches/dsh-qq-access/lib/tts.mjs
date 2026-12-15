/**
 * Hybrid free TTS engine for QQ voice messages:
 *   Tier 1 (High-expressiveness, 40 RPD free): cycles across 4 Gemini TTS models
 *     - gemini-3.8-flash-tts (Interactions API, 10 RPD)
 *     - gemini-3.8-flash-lite-tts (Interactions API, 10 RPD)
 *     - gemini-3.1-flash-tts-preview (generateContent API, 10 RPD)
 *     - gemini-2.5-flash-preview-tts (generateContent API, 10 RPD)
 *   Tier 2 (Unlimited free, <1s latency): Microsoft edge-tts (zh-CN-XiaoyiNeural)
 *     - Automatically takes over when Gemini TTS quota is exhausted or errors out,
 *       or can be selected directly via engine="edge".
 */

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const GEMINI_TTS_MODELS = [
  { id: 'gemini-3.8-flash-tts', api: 'interactions', voice: 'Leda' },
  { id: 'gemini-3.8-flash-lite-tts', api: 'interactions', voice: 'Leda' },
  { id: 'gemini-3.1-flash-tts-preview', api: 'generateContent', voice: 'Leda' },
  { id: 'gemini-2.5-flash-preview-tts', api: 'generateContent', voice: 'Leda' },
];

const MOOD_PRESETS = {
  '傲娇': {
    geminiStyle: 'playful tsundere young anime catgirl speaking natural Mandarin Chinese, slightly pouty and crisp',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+6%',
    edgePitch: '+6Hz',
  },
  '撒娇': {
    geminiStyle: 'cute affectionate anime girl speaking Mandarin Chinese softly and playfully',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '-2%',
    edgePitch: '+10Hz',
  },
  '开心': {
    geminiStyle: 'bright cheerful anime girl speaking Mandarin Chinese with upbeat lively energy',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+10%',
    edgePitch: '+8Hz',
  },
  '委屈': {
    geminiStyle: 'pouty slightly sulking cute anime girl speaking Mandarin Chinese softly',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '-8%',
    edgePitch: '+2Hz',
  },
  '温柔': {
    geminiStyle: 'soft warm gentle young woman speaking affectionately in Mandarin Chinese',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '-10%',
    edgePitch: '+0Hz',
  },
  '晚安': {
    geminiStyle: 'soft warm gentle young anime girl whispering goodnight affectionately in Mandarin Chinese',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '-12%',
    edgePitch: '+0Hz',
  },
  '吐槽': {
    geminiStyle: 'witty playful sarcastic anime girl teasing a close friend in natural Mandarin Chinese',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+12%',
    edgePitch: '+4Hz',
  },
  '生气': {
    geminiStyle: 'feisty puffed-up tsundere catgirl scolding playfully in Mandarin Chinese',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+14%',
    edgePitch: '+10Hz',
  },
  '日常': {
    geminiStyle: 'natural lively young anime girl chatting casually in Mandarin Chinese',
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+4%',
    edgePitch: '+5Hz',
  },
};

const MOOD_ALIASES = {
  tsundere: '傲娇',
  cute: '撒娇',
  happy: '开心',
  sad: '委屈',
  gentle: '温柔',
  goodnight: '晚安',
  tease: '吐槽',
  angry: '生气',
  casual: '日常',
  normal: '日常',
};

const EDGE_TTS_PY = `
import asyncio, sys, edge_tts

async def main():
    voice = sys.argv[1]
    rate = sys.argv[2]
    pitch = sys.argv[3]
    proxy = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None
    text = sys.stdin.buffer.read().decode("utf-8").strip()
    if not text:
        sys.exit(2)
    kwargs = {"rate": rate, "pitch": pitch}
    if proxy:
        kwargs["proxy"] = proxy
    comm = edge_tts.Communicate(text, voice, **kwargs)
    out = bytearray()
    async for chunk in comm.stream():
        if chunk.get("type") == "audio":
            out.extend(chunk["data"])
    if not out:
        sys.exit(3)
    sys.stdout.buffer.write(out)

asyncio.run(main())
`.trim();

/** Track Gemini TTS models that returned 429/404 today (resets automatically at local midnight). */
const exhaustedByDate = new Map();
const usageByDate = new Map();

function localDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getExhaustedSet() {
  const key = localDateKey();
  for (const k of exhaustedByDate.keys()) {
    if (k !== key) exhaustedByDate.delete(k);
  }
  let set = exhaustedByDate.get(key);
  if (!set) {
    set = new Set();
    exhaustedByDate.set(key, set);
  }
  return set;
}

function markUsage(engine, model) {
  const key = localDateKey();
  for (const k of usageByDate.keys()) {
    if (k !== key) usageByDate.delete(k);
  }
  let rec = usageByDate.get(key);
  if (!rec) {
    rec = { gemini: 0, edge: 0, byModel: {} };
    usageByDate.set(key, rec);
  }
  rec[engine] = (rec[engine] || 0) + 1;
  rec.byModel[model] = (rec.byModel[model] || 0) + 1;
  return rec;
}

export function getTtsQuotaStatus() {
  const key = localDateKey();
  const exhausted = [...getExhaustedSet()];
  const usage = usageByDate.get(key) || { gemini: 0, edge: 0, byModel: {} };
  const remainingGeminiModels = GEMINI_TTS_MODELS.map((m) => m.id).filter((id) => !exhausted.includes(id));
  return { date: key, usage, exhaustedGeminiModels: exhausted, remainingGeminiModels };
}

function readEnvVar(name) {
  if (process.env[name]) return String(process.env[name]).trim();
  const candidates = [
    process.env.DSH_HOME ? join(process.env.DSH_HOME, '.env') : '',
    'E:\\Gemini\\dsh-home\\.env',
  ].filter(Boolean);
  const re = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm');
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const m = readFileSync(p, 'utf8').match(re);
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    } catch { /* ignore */ }
  }
  return '';
}

function findPython() {
  const candidates = [
    process.env.HAKIMI_PYTHON || '',
    process.platform === 'win32'
      ? (process.env.DSH_DOUYIN_HOME ? join(process.env.DSH_DOUYIN_HOME, '.venv', 'Scripts', 'python.exe') : '')
      : (process.env.DSH_DOUYIN_HOME ? join(process.env.DSH_DOUYIN_HOME, '.venv', 'bin', 'python') : ''),
    process.platform === 'win32'
      ? (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'douyin-duty', '.venv', 'Scripts', 'python.exe') : '')
      : (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'douyin-duty', '.venv', 'bin', 'python') : ''),
    '/opt/hakimi-venv/bin/python',
    process.platform === 'win32' ? 'python' : 'python3',
    'python',
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === 'python' || p === 'python3' || existsSync(p)) return p;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

/**
 * Strip kaomoji, emojis, CQ codes, URLs, and markdown syntax so TTS sounds
 * like natural speech instead of reading punctuation symbols aloud.
 */
export function sanitizeSpeechText(raw) {
  let s = String(raw ?? '');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(/\[CQ:[^\]]+\]/g, ' ');
  s = s.replace(/\[[^\]]{1,16}\]/g, ' ');
  s = s.replace(/!\[[^\]]*\]\([^)]+\)/g, ' ');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // Remove parenthesized kaomoji / symbol faces that have no Chinese/Latin letters or digits inside
  s = s.replace(/[（(][^）)\u4e00-\u9fffA-Za-z0-9]{1,24}[）)]/g, ' ');
  // Common kaomoji with eyes/mouth symbols (e.g. (=_=), (｡•́︿•̀｡), (｀へ´), QAQ, TwT, OvO, >_<)
  s = s.replace(/[（(][^）)]{0,14}[_=•́︿̀｀へ´▽∇ωД╥﹏￣╯°□┻┬≧≦◕‿｡･ﾟ*✧✦♡♥☆★][^）)]{0,14}[）)]/g, ' ');
  s = s.replace(/\b(?:QAQ|TAT|TwT|T_T|OvO|OwO|UwU|Orz|orz|x_x|X_X|o_o|O_O|-_-|=_=|>_<|<_<|>_>|\^_\^)\b/g, ' ');
  s = s.replace(/(?:>_<|T_T|=_=|-_-|\^_\^|QAQ)/g, ' ');
  // Strip pictographic emojis & decorative symbols
  try {
    s = s.replace(/\p{Extended_Pictographic}/gu, ' ');
  } catch { /* fallback for older engines */ }
  // Strip markdown characters & stray ASCII symbols
  s = s.replace(/[`*_#<>|\\^]+/g, ' ');
  s = s.replace(/[~～]{2,}/g, '～');
  s = s.replace(/\s+/g, ' ').trim();
  // Remove leading/trailing stray punctuation
  s = s.replace(/^[\s,，.。;；:：、~～]+/, '').trim();
  if (s.length > 300) s = s.slice(0, 300).trim();
  return s;
}

export function resolveMood(mood) {
  const key = String(mood ?? '').trim();
  if (!key) return { name: '傲娇', ...MOOD_PRESETS['傲娇'] };
  const lower = key.toLowerCase();
  const mapped = MOOD_PRESETS[key]
    ? key
    : (MOOD_ALIASES[lower] || Object.keys(MOOD_PRESETS).find((k) => key.includes(k)));
  if (mapped && MOOD_PRESETS[mapped]) {
    return { name: mapped, ...MOOD_PRESETS[mapped] };
  }
  // Custom mood string: forward into Gemini style, use default Xiaoyi tuning for edge-tts
  return {
    name: key,
    geminiStyle: `young anime girl speaking natural Mandarin Chinese in a ${key} tone`,
    edgeVoice: 'zh-CN-XiaoyiNeural',
    edgeRate: '+4%',
    edgePitch: '+5Hz',
  };
}

/**
 * Wrap headerless 16-bit mono PCM bytes into a standard 44-byte RIFF/WAVE buffer.
 * If bytes already begin with 'RIFF', returns the buffer unchanged.
 */
export function ensureWavBuffer(rawBytes, mimeType = '') {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF') {
    return buf;
  }
  const rateMatch = String(mimeType ?? '').match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + buf.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20);  // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(buf.length, 40);
  return Buffer.concat([header, buf]);
}

function extractInteractionsAudio(json) {
  if (json?.output_audio?.data) {
    return { data: json.output_audio.data, mimeType: json.output_audio.mime_type || 'audio/wav' };
  }
  const steps = Array.isArray(json?.steps) ? json.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const content = Array.isArray(steps[i]?.content) ? steps[i].content : [];
    for (let j = content.length - 1; j >= 0; j--) {
      const item = content[j];
      if (item?.type === 'audio' && item?.data) {
        return { data: item.data, mimeType: item.mime_type || item.mimeType || 'audio/wav' };
      }
    }
  }
  const outputs = Array.isArray(json?.outputs) ? json.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const item = outputs[i];
    if (item?.type === 'audio' && item?.data) {
      return { data: item.data, mimeType: item.mime_type || item.mimeType || 'audio/wav' };
    }
  }
  return null;
}

function extractGenerateContentAudio(json) {
  const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
  for (const cand of candidates) {
    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      if (inline?.data) {
        return { data: inline.data, mimeType: inline.mimeType || inline.mime_type || 'audio/L16;codec=pcm;rate=24000' };
      }
    }
  }
  return null;
}

async function callSingleGeminiTts(spec, spokenText, preset, apiKey, signal, timeoutMs) {
  const ctrl = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

  if (spec.api === 'interactions') {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: spec.id,
        input: [{
          type: 'user_input',
          content: [{
            type: 'text',
            text: spokenText,
            annotations: [{
              type: 'speech_metadata',
              style: preset.geminiStyle,
            }],
          }],
        }],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ voice: spec.voice }],
        },
      }),
      signal: ctrl,
    });
    const raw = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const json = JSON.parse(raw);
    const audio = extractInteractionsAudio(json);
    if (!audio?.data) {
      throw new Error(`No audio block in interactions response for ${spec.id}`);
    }
    const wav = ensureWavBuffer(Buffer.from(audio.data, 'base64'), audio.mimeType);
    return { buffer: wav, ext: 'wav', mimeType: 'audio/wav', voice: spec.voice };
  }

  // Classic generateContent endpoint (gemini-3.1-flash-tts-preview / gemini-2.5-flash-preview-tts)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(spec.id)}:generateContent`;
  const promptText = `Speak in a ${preset.geminiStyle} voice: ${spokenText}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: spec.voice },
          },
        },
      },
    }),
    signal: ctrl,
  });
  const raw = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  const json = JSON.parse(raw);
  const audio = extractGenerateContentAudio(json);
  if (!audio?.data) {
    throw new Error(`No audio block in generateContent response for ${spec.id}`);
  }
  const wav = ensureWavBuffer(Buffer.from(audio.data, 'base64'), audio.mimeType);
  return { buffer: wav, ext: 'wav', mimeType: 'audio/wav', voice: spec.voice };
}

/**
 * Synthesize speech via the 4-model free Gemini TTS pool (40 RPD total).
 */
export async function synthesizeWithGeminiTts(text, { mood = '傲娇', model = '', signal, timeoutMs = 18_000 } = {}) {
  const spokenText = sanitizeSpeechText(text);
  if (!spokenText) return { ok: false, error: '清洗后的语音文本为空' };
  const apiKey = readEnvVar('GEMINI_API_KEY');
  if (!apiKey) return { ok: false, error: '未配置 GEMINI_API_KEY' };

  const preset = resolveMood(mood);
  const exhausted = getExhaustedSet();
  const candidates = model
    ? GEMINI_TTS_MODELS.filter((m) => m.id === model)
    : GEMINI_TTS_MODELS.filter((m) => !exhausted.has(m.id));

  if (!candidates.length) {
    return { ok: false, reason: 'quota_exhausted', error: '今日 4 个 Gemini TTS 免费额度已全部用完' };
  }

  const errors = [];
  for (const spec of candidates) {
    const started = Date.now();
    try {
      const out = await callSingleGeminiTts(spec, spokenText, preset, apiKey, signal, timeoutMs);
      if (!out.buffer || out.buffer.length < 256) {
        throw new Error('Gemini TTS 返回音频过短');
      }
      markUsage('gemini', spec.id);
      return {
        ok: true,
        engine: 'gemini',
        model: spec.id,
        voice: out.voice,
        ext: out.ext,
        mimeType: out.mimeType,
        buffer: out.buffer,
        spokenText,
        mood: preset.name,
        elapsedMs: Date.now() - started,
      };
    } catch (err) {
      const msg = String(err?.message ?? err);
      const status = Number(err?.status || 0);
      errors.push(`${spec.id}: ${msg.slice(0, 120)}`);
      if (status === 429 || status === 404 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg)) {
        exhausted.add(spec.id);
      }
      if (signal?.aborted) break;
    }
  }
  return {
    ok: false,
    reason: exhausted.size >= GEMINI_TTS_MODELS.length ? 'quota_exhausted' : 'gemini_failed',
    error: errors.join(' | ').slice(0, 360),
  };
}

function runEdgeTtsOnce(py, spokenText, preset, proxy, timeoutMs) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
    if (!proxy) {
      delete env.HTTP_PROXY;
      delete env.HTTPS_PROXY;
      delete env.http_proxy;
      delete env.https_proxy;
      delete env.ALL_PROXY;
      delete env.all_proxy;
    }
    const child = execFile(
      py,
      ['-c', EDGE_TTS_PY, preset.edgeVoice, preset.edgeRate, preset.edgePitch, proxy || ''],
      { encoding: 'buffer', maxBuffer: 15 * 1024 * 1024, timeout: timeoutMs, windowsHide: true, env },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr ? stderr.toString('utf8').trim().slice(0, 240) : '';
          reject(new Error(detail || String(err.message || err)));
          return;
        }
        if (!stdout || stdout.length < 256) {
          reject(new Error('edge-tts 返回空音频'));
          return;
        }
        resolve(stdout);
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(spokenText, 'utf8'));
  });
}

/**
 * Synthesize speech via Microsoft edge-tts (100% free, unlimited RPD).
 * Tries direct connection first, then retries via local proxy if direct fails.
 */
export async function synthesizeWithEdgeTts(text, { mood = '傲娇', voice = '', timeoutMs = 15_000 } = {}) {
  const spokenText = sanitizeSpeechText(text);
  if (!spokenText) return { ok: false, error: '清洗后的语音文本为空' };
  const preset = resolveMood(mood);
  if (voice) preset.edgeVoice = String(voice).trim();
  const py = findPython();
  const started = Date.now();
  const proxyUrl = readEnvVar('HTTPS_PROXY') || readEnvVar('HTTP_PROXY') || '';

  const attempts = proxyUrl ? ['', proxyUrl] : [''];
  let lastError = '';
  for (const proxy of attempts) {
    try {
      const buffer = await runEdgeTtsOnce(py, spokenText, preset, proxy, timeoutMs);
      markUsage('edge', preset.edgeVoice);
      return {
        ok: true,
        engine: 'edge',
        model: 'edge-tts',
        voice: preset.edgeVoice,
        ext: 'mp3',
        mimeType: 'audio/mpeg',
        buffer,
        spokenText,
        mood: preset.name,
        elapsedMs: Date.now() - started,
      };
    } catch (err) {
      lastError = String(err?.message ?? err);
    }
  }
  return { ok: false, reason: 'edge_failed', error: lastError.slice(0, 280) };
}

/**
 * Hybrid free TTS entry point:
 *   - engine='auto' (default): Gemini 4-model free pool (40/day expressive) -> automatic unlimited edge-tts fallback
 *   - engine='edge': go straight to unlimited free edge-tts (<1s)
 *   - engine='gemini': Gemini 4-model pool first, still falls back to edge-tts unless allowFallback=false
 */
export async function synthesizeSpeech(text, {
  mood = '傲娇',
  engine = 'auto',
  voice = '',
  allowFallback = true,
  signal,
  logger,
} = {}) {
  const mode = String(engine || 'auto').trim().toLowerCase();
  const spokenText = sanitizeSpeechText(text);
  if (!spokenText) return { ok: false, error: '内容去掉颜文字和符号后没有可读文字，请给一段自然口语文本' };

  if (mode === 'edge') {
    return synthesizeWithEdgeTts(spokenText, { mood, voice });
  }

  const gem = await synthesizeWithGeminiTts(spokenText, { mood, signal });
  if (gem.ok) return gem;

  if (!allowFallback) return gem;

  logger?.info?.(`Gemini TTS 回退至 edge-tts：${gem.reason || gem.error}`);
  const edge = await synthesizeWithEdgeTts(spokenText, { mood, voice });
  if (edge.ok) {
    return { ...edge, fallbackFrom: gem.reason || 'gemini_failed' };
  }
  return {
    ok: false,
    error: `语音合成失败（Gemini: ${gem.error}；edge-tts: ${edge.error}）`,
  };
}
