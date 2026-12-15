/**
 * Online Chinese meme / sticker search & verified download helper.
 * Uses Bing CN image search (fast, no API key) and validates actual image bytes.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const MIN_BYTES = 3 * 1024;
const MAX_BYTES = 5 * 1024 * 1024;
const BLOCKED_HOSTS = ['vcg.com', 'veer.com', '58pic.com', 'nipic.com', 'shutterstock.com', 'gettyimages.com'];

const recentUrls = [];

function detectImageType(buf) {
  if (!buf || buf.length < 12) return '';
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return 'image/webp';
  return '';
}

function decodeHtml(str) {
  return String(str ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'");
}

function buildSearchQuery(raw) {
  const q = String(raw ?? '').trim().slice(0, 60);
  if (!q) return '搞笑 表情包';
  if (/表情包|梗图|动图|斗图|meme/i.test(q)) return q;
  return `${q} 表情包`;
}

function isBlockedUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BLOCKED_HOSTS.some((b) => host === b || host.endsWith('.' + b));
  } catch {
    return true;
  }
}

async function fetchImageCandidate(url, signal) {
  const ctrl = signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'image/avif,image/webp,image/apng,image/gif,image/*,*/*;q=0.8',
    },
    redirect: 'follow',
    signal: ctrl,
  });
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < MIN_BYTES || buf.length > MAX_BYTES) return null;
  const mediaType = detectImageType(buf);
  if (!mediaType) return null;
  return { bytes: buf, mediaType };
}

export async function searchAndDownloadMeme(query, { signal, accept } = {}) {
  const searchQuery = buildSearchQuery(query);
  const searchUrl =
    'https://www.bing.com/images/async?q=' +
    encodeURIComponent(searchQuery) +
    '&first=1&count=18&mmasync=1&mkt=zh-CN&setlang=zh-hans';

  const ctrl = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
  const res = await fetch(searchUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'zh-CN,zh;q=0.9',
    },
    signal: ctrl,
  });
  if (!res.ok) throw new Error(`表情包搜索失败 (HTTP ${res.status})`);
  const html = await res.text();

  const items = [];
  const seen = new Set();
  for (const m of html.matchAll(/\bm="(\{[^"]*?murl[^"]*?\})"/g)) {
    try {
      const obj = JSON.parse(decodeHtml(m[1]));
      const murl = String(obj.murl || '').trim();
      const turl = String(obj.turl || '').trim();
      const title = String(obj.t || '').trim();
      if (!murl || seen.has(murl) || isBlockedUrl(murl)) continue;
      seen.add(murl);
      items.push({ murl, turl, title });
    } catch {
      /* ignore malformed entry */
    }
  }

  // Fallback regex if m="..." attribute structure shifts
  if (!items.length) {
    for (const m of html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/g)) {
      const murl = decodeHtml(m[1]);
      if (!murl || seen.has(murl) || isBlockedUrl(murl)) continue;
      seen.add(murl);
      items.push({ murl, turl: '', title: searchQuery });
    }
  }

  if (!items.length) throw new Error(`网上没搜到关于「${query}」的表情包`);

  // Prioritize unseen URLs, shuffle within top 6 for variety so repeats feel natural
  const fresh = items.filter((it) => !recentUrls.includes(it.murl));
  const ordered = fresh.length ? [...fresh, ...items.filter((it) => recentUrls.includes(it.murl))] : items;
  const topSlice = accept ? [] : ordered.slice(0, Math.min(6, ordered.length));
  for (let i = topSlice.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [topSlice[i], topSlice[j]] = [topSlice[j], topSlice[i]];
  }
  const candidates = [...topSlice, ...ordered.slice(topSlice.length)];

  let checked = 0;
  for (const item of candidates.slice(0, 10)) {
    signal?.throwIfAborted();
    for (const url of [item.murl, item.turl].filter(Boolean)) {
      try {
        const downloaded = await fetchImageCandidate(url, signal);
        if (downloaded) {
          if (accept) {
            checked++;
            if (!await accept(downloaded)) {
              if (checked >= 2) return null;
              break;
            }
            signal?.throwIfAborted();
          }
          recentUrls.push(item.murl);
          if (recentUrls.length > 40) recentUrls.shift();
          return {
            bytes: downloaded.bytes,
            mediaType: downloaded.mediaType,
            title: item.title || query,
            url,
            searchQuery,
          };
        }
      } catch (error) {
        if (signal?.aborted || (accept && checked >= 2)) throw error;
        /* try next candidate */
      }
    }
  }

  throw new Error(`搜到了关于「${query}」的候选图，但图片源均无法下载`);
}
