import { bilibiliData, publicBilibiliText } from './bilibili-topics.mjs';

const popularPage = 'https://www.bilibili.com/v/popular/all';
const maxVideoAge = 7 * 86_400_000;
const refreshInterval = 15 * 60_000;
const retryInterval = 5 * 60_000;
const maxFeedAge = 2 * 60 * 60_000;

const platform = /(?<![a-z])(?:b\s*站|哔哩哔哩|bilibili)(?![a-z])/iu;
const browseRequest = /热门|热榜|推荐(?:一下|几个|点)?视频|刷到(?:了)?(?:什么|啥)|有(?:什么|啥)好看|最近在火/u;
const wantsLink = /(?:链接|地址|原视频)(?:吗|呢|在哪|发我)?[。?!？！\s]*$/u;
const topics = [
  [/gemini|哈基米/iu, /gemini|哈基米/iu, 5],
  [/二次元|动漫|动画|番剧|同人|手书|漫展|cosplay/iu, /二次元|动漫|动画|番剧|同人|手书|漫展|cosplay/iu, 3],
  [/\bai\b|大模型|生图|人工智能|提示词/iu, /\bai\b|大模型|生图|人工智能|提示词/iu, 3],
  [/小猫|猫猫|猫咪|猫片|养猫|猫梗/u, /小猫|猫猫|猫咪|猫片|养猫|猫梗/u, 3],
  [/网络梗|新梗|鬼畜|表情包|整活|抽象/u, /网络梗|新梗|鬼畜|表情包|整活|抽象/u, 2],
  [/游戏整活|游戏实况|游戏攻略|游戏视频/u, /游戏/u, 2],
];
const skipTitle = /https?:|\[CQ:|抽奖|求转发|商务合作|商业合作|带货/iu;

export async function loadBilibiliPopular(signal) {
  const data = await bilibiliData('/x/web-interface/popular', 'ps=50&pn=1', signal, popularPage);
  if (!Array.isArray(data.list)) throw new Error('Bilibili popular feed unavailable');
  return data.list;
}

function normalizeEntries(items, now) {
  const result = new Map();
  for (const item of items) {
    const id = String(item?.bvid ?? '');
    const title = publicBilibiliText(item?.title);
    const published = Number(item?.pubdate) * 1_000;
    if (!/^BV[0-9A-Za-z]{10}$/.test(id) || !title || title.length > 120 || skipTitle.test(title)
      || !Number.isFinite(published) || published > now || now - published > maxVideoAge || result.has(id)) continue;
    const description = publicBilibiliText(item?.desc).slice(0, 220);
    const hasDescription = description.length >= 12 && description !== title && !skipTitle.test(description);
    result.set(id, {
      title,
      category: publicBilibiliText(item?.tname).slice(0, 28),
      url: `https://www.bilibili.com/video/${id}/`,
      published_at: new Date(published).toISOString(),
      evidence: hasDescription ? 'public_title_and_description' : 'public_title_and_category',
      ...(hasDescription ? { description } : {}),
    });
  }
  return [...result.values()];
}

export function mentionsBilibili(text) {
  return platform.test(text);
}

export function bilibiliBrowseCommand(text) {
  return /^(?:(?:帮我|给我)\s*)?(?:(?:去)?刷(?:一轮|一下|一会儿|刷)?\s*(?:b\s*站|哔哩哔哩|bilibili)(?:\s*热门)?|看看\s*(?:b\s*站|哔哩哔哩|bilibili)\s*热门)[。?!？！\s]*$/iu.test(text.trim());
}

function topicScore(video, activeTopics) {
  return activeTopics.reduce((score, [, match, weight]) => score + (match.test(`${video.title} ${video.category}`) ? weight : 0), 0);
}

export class BilibiliFeed {
  #snapshot = null;
  #retryAt = 0;
  #pending = null;

  constructor({ getPopular = loadBilibiliPopular, themes, now = Date.now, onError = () => {} } = {}) {
    Object.assign(this, { getPopular, themes, now, onError });
  }

  refresh(signal) {
    void this.themes?.refresh(signal);
    if (this.#pending) return this.#pending;
    if (signal?.aborted || this.now() < this.#retryAt) return Promise.resolve();
    this.#pending = Promise.resolve().then(() => this.getPopular(signal)).then((items) => {
      const fetchedAt = this.now();
      this.#snapshot = { entries: normalizeEntries(items, fetchedAt), fetchedAt };
      this.#retryAt = fetchedAt + refreshInterval;
    }).catch((error) => {
      this.#retryAt = this.now() + retryInterval;
      if (!signal?.aborted) this.onError(error);
    }).finally(() => { this.#pending = null; });
    return this.#pending;
  }

  #current() {
    const snapshot = this.#snapshot;
    return snapshot && this.now() - snapshot.fetchedAt <= maxFeedAge ? snapshot : null;
  }

  async browseReply(signal) {
    await this.refresh(signal);
    const snapshot = this.#current();
    if (!snapshot) return '主人，我暂时没读到 B 站热门榜，过会儿再试喵';
    const picks = snapshot.entries.slice(0, 2);
    if (!picks.length) return '主人，这次 B 站榜单里没筛到近期视频';
    const age = this.now() - snapshot.fetchedAt;
    const header = age < refreshInterval ? '主人，B 站热门有这两条' : '主人，上次读到的 B 站热门有这些';
    return [picks.length === 1 ? header.replace('这两条', '这一条') : header,
      ...picks.map(({ title, url }) => `《${title}》\n${url}`)].join('\n');
  }

  async context(text, { recent = [], signal, feedSignal = signal } = {}) {
    const activeTopics = topics.filter(([match]) => match.test(text));
    const browsing = mentionsBilibili(text) && browseRequest.test(text);
    const themed = this.themes?.matches(text);
    if (!activeTopics.length && !browsing && !themed) return [];
    const refresh = this.refresh(feedSignal);
    // Ordinary QQ replies use the cache. An explicit request can wait briefly for the feed.
    const explicitTheme = themed && mentionsBilibili(text);
    const awaitingTheme = explicitTheme && !this.themes.select(text).length;
    if (((browsing && !this.#current()) || awaitingTheme) && !signal?.aborted) {
      const waitSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(1_500)]) : AbortSignal.timeout(1_500);
      let stopWaiting;
      const timeout = new Promise((resolve) => {
        stopWaiting = resolve;
        if (waitSignal.aborted) resolve();
        else waitSignal.addEventListener('abort', stopWaiting, { once: true });
      });
      const ready = awaitingTheme ? this.themes.refresh(feedSignal) : refresh;
      await Promise.race([ready, timeout]).finally(() => waitSignal.removeEventListener('abort', stopWaiting));
    }
    const repeatAllowed = wantsLink.test(text);
    const fresh = /今天|这两天|本周|最近|刚出/u.test(text);
    const unseen = (video) => repeatAllowed || !recent.some((reply) => reply.includes(video.url.replace(/\/$/u, '')) || reply.includes(video.title));
    const topicEntry = (this.themes?.select(text) ?? []).find((video) =>
      unseen(video) && (!fresh || this.now() - Date.parse(video.published_at) <= maxVideoAge));
    if (topicEntry) return [topicEntry];
    const candidates = (this.#current()?.entries ?? []).filter(unseen);
    const ranked = candidates.map((video) => ({ video, score: topicScore(video, activeTopics) }))
      .filter(({ score }) => score > 0 || (browsing && !activeTopics.length))
      .sort((first, second) => second.score - first.score || Number(Boolean(second.video.description)) - Number(Boolean(first.video.description)));
    return ranked.length ? [ranked[0].video] : [];
  }
}
