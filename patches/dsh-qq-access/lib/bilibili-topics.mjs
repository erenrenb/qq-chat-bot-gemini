import { readFile } from 'node:fs/promises';
import { atomicJson } from './store.mjs';

const day = 86_400_000;
const shelfLife = 120 * day;
const interval = 6 * 60 * 60_000;
const bounded = 12;
const gemini = /(?:gemini|哈基米).{0,14}(?:同人|拟人|猫|二创|手书|表情包|形象|立绘)|(?:同人|拟人|二创|立绘).{0,14}(?:gemini|哈基米)|gemini\s*哈基米|哈基米\s*gemini/iu;
const ai = /(?<![a-z])ai(?![a-z])|人工智能|大模型|gemini/iu;
const anime = /二次元|动漫|动画|番剧|同人|漫展|手书|鬼畜/iu;
const meme = /整活|梗|鬼畜|抽象|小剧场|名场面|玩梗|表情包/iu;
const topics = [
  { id: 'gemini', query: 'Gemini 哈基米', alternate: 'Gemini 猫娘', matches: (text) => gemini.test(text) },
  { id: 'ai', query: 'AI整活', alternate: 'AI小剧场', rank: 188, matches: (text) => ai.test(text) && meme.test(text) },
  { id: 'anime', query: '二次元 整活', alternate: '二次元梗', order: 'pubdate', rank: 1, matches: (text) => anime.test(text) && meme.test(text) },
];
const bvid = /^BV[0-9A-Za-z]{10}$/u;
const exclusions = /\[CQ:|https?:|商务合作|商业合作|抽奖|带货|求转发/iu;

export function publicBilibiliText(value) {
  return typeof value === 'string' ? value.replace(/<[^<>]{1,180}>/gu, '')
    .replace(/&(?:quot|amp|lt|gt|#39|nbsp);/gu, (part) => ({ '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#39;': "'", '&nbsp;': ' ' }[part]))
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim() : '';
}

export async function bilibiliData(path, query, signal, referer = 'https://www.bilibili.com/') {
  const timeout = AbortSignal.timeout(7_000);
  const response = await fetch(`https://api.bilibili.com${path}?${query}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'user-agent': 'Mozilla/5.0', referer },
  });
  if (!response.ok) throw new Error(`Bilibili HTTP ${response.status}`);
  const body = await response.json();
  if (body?.code !== 0 || !body.data) throw new Error('Bilibili public data unavailable');
  return body.data;
}

async function searchTopic(topic, signal) {
  let lastError;
  for (const word of [topic.query, topic.alternate].filter(Boolean)) {
    const order = topic.order ? `&order=${topic.order}` : '';
    try {
      const result = await bilibiliData('/x/web-interface/search/type', `search_type=video&keyword=${encodeURIComponent(word)}${order}`, signal);
      if (Array.isArray(result.result) && result.result.length) return result.result;
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  if (!topic.rank) {
    if (lastError) throw lastError;
    return [];
  }
  const ranking = await bilibiliData('/x/web-interface/ranking/v2', `rid=${topic.rank}&type=all`, signal);
  if (!Array.isArray(ranking.list)) throw new Error('Bilibili category ranking unavailable');
  return ranking.list;
}

function describe(entry, topic, now) {
  const id = String(entry?.bvid ?? '');
  const title = publicBilibiliText(entry?.title);
  const published = Number(entry?.pubdate) * 1_000;
  const category = publicBilibiliText(entry?.typename ?? entry?.tname).slice(0, 28);
  const tags = publicBilibiliText(entry?.tag).slice(0, 160);
  const description = publicBilibiliText(entry?.description ?? entry?.desc).slice(0, 220);
  if (!bvid.test(id) || !title || title.length > 120 || exclusions.test(title) || !Number.isFinite(published)
    || published > now || now - published > shelfLife || !topic.matches(`${title} ${category} ${tags}`)) return null;
  const hasDescription = description.length >= 12 && description !== title && !exclusions.test(description);
  return {
    title, category, url: `https://www.bilibili.com/video/${id}/`, published_at: new Date(published).toISOString(),
    evidence: hasDescription ? 'public_title_and_description' : 'public_title_and_category',
    ...(hasDescription ? { description } : {}),
  };
}

function mergeEntries(fresh, stored, now) {
  const cutoff = now - shelfLife;
  const byUrl = new Map();
  for (const item of [...fresh, ...stored]) {
    if (!/^https:\/\/www\.bilibili\.com\/video\/BV[0-9A-Za-z]{10}\/$/u.test(item?.url) || !item.title
      || !(Date.parse(item.published_at) >= cutoff) || Date.parse(item.published_at) > now) continue;
    const prior = byUrl.get(item.url);
    if (!prior || (!prior.description && item.description)) byUrl.set(item.url, item);
  }
  return [...byUrl.values()].sort((a, b) => Number(Boolean(b.description)) - Number(Boolean(a.description))
    || Date.parse(b.published_at) - Date.parse(a.published_at)).slice(0, bounded);
}

export class BilibiliTopics {
  #catalog = {};
  #nextCheck = 0;
  #pending = null;

  constructor({ path, now = Date.now, search = searchTopic, onError = () => {} } = {}) {
    Object.assign(this, { path, now, search, onError });
  }

  matches(text) { return topics.some((topic) => topic.matches(text)); }

  select(text) {
    return topics.filter((topic) => topic.matches(text))
      .flatMap(({ id }) => mergeEntries([], this.#catalog[id] ?? [], this.now()));
  }

  refresh(signal) {
    if (this.#pending) return this.#pending;
    if (signal?.aborted || this.now() < this.#nextCheck) return Promise.resolve();
    this.#pending = this.#update(signal).catch((error) => {
      this.#nextCheck = this.now() + 15 * 60_000;
      if (!signal?.aborted) this.onError(error);
    }).finally(() => { this.#pending = null; });
    return this.#pending;
  }

  async #update(signal) {
    if (this.path && !Object.keys(this.#catalog).length) {
      const disk = await readFile(this.path, 'utf8').then(JSON.parse).catch((error) => {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) this.onError(error);
        return null;
      });
      for (const { id } of topics) {
        if (Array.isArray(disk?.topics?.[id])) this.#catalog[id] = mergeEntries([], disk.topics[id], this.now());
      }
      if (Object.keys(this.#catalog).length === topics.length && Number(disk?.nextCheck) > this.now()) {
        this.#nextCheck = Math.min(Number(disk.nextCheck), this.now() + interval);
        return;
      }
    }
    // Keep site requests sequential and independent so an unavailable topic preserves its existing picks.
    let failures = 0;
    for (const topic of topics) {
      if (signal?.aborted) return;
      try {
        const entries = await this.search(topic, signal);
        const fresh = entries.map((entry) => describe(entry, topic, this.now())).filter(Boolean);
        this.#catalog[topic.id] = mergeEntries(fresh, this.#catalog[topic.id] ?? [], this.now());
      } catch (error) {
        failures += 1;
        if (!signal?.aborted) this.onError(error);
      }
    }
    this.#nextCheck = this.now() + (failures ? 30 * 60_000 : interval);
    if (this.path && !signal?.aborted) await atomicJson(this.path, { nextCheck: this.#nextCheck, topics: this.#catalog });
  }
}
