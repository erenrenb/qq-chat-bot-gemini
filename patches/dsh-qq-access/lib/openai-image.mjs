import { blockedHost } from './parser.mjs';

export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-1';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64 * 1024;
const BILLING_ERROR_CODES = new Set([
  'billing_hard_limit_reached',
  'insufficient_balance',
  'insufficient_credit',
  'insufficient_credits',
  'insufficient_quota',
  'insufficient_user_quota',
  'insufficient_token_quota',
  'quota_not_enough',
]);

export function parseImageBaseUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || blockedHost(url.hostname)) {
    throw new Error('GPT 生图服务需要填写公开的 HTTPS Base URL。');
  }
  return url.href.replace(/\/+$/, '');
}

function imageSize(aspectRatio) {
  const [width, height] = String(aspectRatio ?? '').split(':').map(Number);
  if (width > height && height > 0) return '1536x1024';
  if (height > width && width > 0) return '1024x1536';
  return '1024x1024';
}

function decodeImage(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
}

async function readImageResponse(response, limit = MAX_RESPONSE_BYTES) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  } finally {
    reader.releaseLock();
  }
}

function exhaustedBalance(payload) {
  const error = payload?.error ?? (payload?.success === false ? payload : null);
  if (!error || typeof error !== 'object') return false;
  if ([error.code, error.type].some(value => BILLING_ERROR_CODES.has(String(value ?? '').toLowerCase()))) return true;
  const message = String(error.message ?? '').slice(0, 400);
  return /^(?:用户|账户|账号|令牌|可用)?(?:余额|额度)不足(?:[\s，。！:：,.(（]|$)|^(?:insufficient (?:balance|credits?|user quota)|(?:account |wallet )?balance is insufficient)(?:[\s.,:;!?]|$)/iu.test(message.trim());
}

function publicImageUrl(value) {
  if (typeof value !== 'string' || value.length > 16_384) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !blockedHost(url.hostname)) return url.href;
  } catch { /* Unusable URL. */ }
  return null;
}

export async function generateViaOpenAI({ route, text, aspectRatio, negativePrompt, referenceImage, timeoutMs, signal, count = 1 }) {
  const model = process.env.OPENAI_IMAGE_MODEL?.trim()
    || (route.model && route.model !== 'image-gen' ? route.model : DEFAULT_OPENAI_IMAGE_MODEL);
  const n = Math.max(1, Math.min(4, Number(count) || 1));
  const selected = { provider: 'openai', model };
  const fail = (reason, message) => ({ ok: false, reason, message, route: selected });
  const key = process.env.OPENAI_IMAGE_API_KEY?.trim();
  if (!key) return fail('missing_key', '请设置 GPT 生图密钥 OPENAI_IMAGE_API_KEY。');
  let base;
  try { base = parseImageBaseUrl(process.env.OPENAI_IMAGE_BASE_URL?.trim()); }
  catch { return fail('invalid_config', '请设置发放密钥的平台提供的 HTTPS Base URL。'); }

  const prompt = negativePrompt ? text + '。请避免：' + negativePrompt : text;
  const fields = { model, prompt, size: imageSize(aspectRatio), n };
  const headers = { Authorization: 'Bearer ' + key };
  let body;
  const mode = referenceImage ? 'edits' : 'generations';
  if (referenceImage) {
    const reference = /^data:(image\/(png|jpeg|webp));base64,(.+)$/u.exec(referenceImage);
    const bytes = reference && decodeImage(reference[3]);
    if (!bytes) return fail('invalid_reference', '参考图须为 8 MiB 以内的 PNG、JPEG 或 WebP。');
    body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.set(name, String(value));
    body.set('image', new Blob([bytes], { type: reference[1] }), 'reference.' + reference[2]);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const control = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const response = await fetch(base + '/images/' + mode, {
      method: 'POST', redirect: 'error', headers, body, signal: control,
    });
    if (!response.ok) {
      const billingStatus = response.status === 402;
      const details = [400, 403, 429].includes(response.status)
        ? await readImageResponse(response, 32 * 1024).catch(() => null)
        : null;
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
      control.throwIfAborted();
      if (billingStatus || exhaustedBalance(details)) return fail('insufficient_image_balance', 'GPT 生图余额或可用额度不足。');
      return fail('api_error', 'GPT 生图请求失败（HTTP ' + response.status + '，' + mode + '）。');
    }
    let payload;
    try { payload = await readImageResponse(response); }
    catch {
      control.throwIfAborted();
      return fail('invalid_response', 'GPT 生图服务没有返回可解析的图片响应。');
    }
    if (exhaustedBalance(payload)) return fail('insufficient_image_balance', 'GPT 生图余额或可用额度不足。');
    const items = Array.isArray(payload?.data) ? payload.data : [];
    const buffers = [];
    const urls = [];
    for (const item of items) {
      if (buffers.length + urls.length >= n) break;
      const bytes = decodeImage(item?.b64_json);
      if (bytes) { buffers.push(bytes); continue; }
      const url = publicImageUrl(item?.url);
      if (url) urls.push(url);
    }
    if (!buffers.length && !urls.length) return fail('no_image', 'GPT 生图服务没有返回可用图片，或图片超过了 QQ 的大小上限。');
    return { ok: true, imageBuffers: buffers, urls, text: '', route: selected };
  } catch {
    if (signal?.aborted) return fail('aborted', 'GPT 生图请求已取消。');
    if (deadline.aborted) return fail('timeout', 'GPT 生图请求超时。');
    return fail('failed', '无法连接 GPT 生图服务。');
  }
}
