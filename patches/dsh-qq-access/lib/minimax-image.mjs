// MiniMax official image_generation endpoint. Keys are scoped to their issuing region.
const endpoints = new Map([
  ['cn', 'https://api.minimax.cn/v1/image_generation'],
  ['intl', 'https://api.minimax.io/v1/image_generation'],
]);
const ratios = new Set(['1:1', '16:9', '4:3', '3:2', '2:3', '3:4', '9:16', '21:9']);

function imageUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 16384) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

export async function generateViaMiniMax({ route, text, aspectRatio, negativePrompt, referenceImage, timeoutMs, signal }) {
  const model = route.model && route.model !== 'image-gen' ? route.model : 'image-01';
  const selected = { provider: 'minimax', model };
  const fail = (reason, message) => ({ ok: false, reason, message, route: selected });
  const key = (process.env.MINIMAX_API_KEY || '').trim();
  if (!key) return fail('missing_key', '未配置 MiniMax 生图密钥 MINIMAX_API_KEY。');
  const region = (process.env.MINIMAX_API_REGION || 'cn').trim().toLowerCase();
  const endpoint = endpoints.get(region);
  if (!endpoint) return fail('invalid_config', 'MINIMAX_API_REGION 请填写 cn（国内）或 intl（国际）。');
  const ratio = String(aspectRatio || '1:1').trim();
  // The legacy QQ image route also allows 1:2. MiniMax image-01 supports it via custom dimensions.
  const size = ratio === '1:2' && model === 'image-01' ? { width: 720, height: 1440 } : { aspect_ratio: ratio };
  if (size.aspect_ratio && !ratios.has(ratio)) return fail('invalid_aspect_ratio', 'MiniMax 不支持这个画幅比例，可使用 1:1、3:4、9:16 或 16:9。');
  const description = negativePrompt ? text + '。请避免：' + negativePrompt : text;
  const body = {
    model, prompt: Array.from(description).slice(0, 1500).join(''), ...size, n: 1, response_format: 'url',
    ...(referenceImage ? { subject_reference: [{ type: 'character', image_file: referenceImage }] } : {}),
  };
  const deadline = AbortSignal.timeout(timeoutMs);
  const ctrl = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    ctrl.throwIfAborted();
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: ctrl,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return fail('api_error', 'MiniMax 生图请求失败（HTTP ' + response.status + '）。');
    }
    let result;
    try { result = await response.json(); }
    catch { ctrl.throwIfAborted(); return fail('invalid_response', 'MiniMax 返回了无法解析的响应。'); }
    const code = result?.base_resp?.status_code;
    if (!Number.isInteger(code)) return fail('invalid_response', 'MiniMax 响应缺少状态码。');
    if (code !== 0) return fail('api_error', 'MiniMax 拒绝了生图请求（状态码 ' + code + '）。');
    const url = Array.isArray(result.data?.image_urls) && result.data.image_urls.find(imageUrl);
    if (!url) return fail('no_image', 'MiniMax 响应中没有可用的 HTTPS 图片链接。');
    return { ok: true, urls: [url], text: '', imageParts: [], route: selected };
  } catch {
    if (signal?.aborted) return fail('aborted', 'MiniMax 生图请求已取消。');
    if (deadline.aborted) return fail('timeout', 'MiniMax 生图请求超时。');
    return fail('failed', '无法连接 MiniMax 生图服务。');
  }
}
