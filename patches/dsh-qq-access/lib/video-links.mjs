const recentWindowMs = 5 * 60_000;
const videoUrl = /https?:\/\/(?:www\.)?(?:bilibili\.com\/video\/(?<bv>BV[a-z\d]{10})|douyin\.com\/video\/(?<aweme>\d{10,24}))(?![a-z\d_%]|\/[a-z\d])/giu;
const ordinal = /第([一二三123两])[条个部]/u;
const number = { 一: 1, 二: 2, 两: 2, 三: 3 };
const platforms = /^(?:B站|哔哩哔哩|bilibili|抖音|douyin)/iu;
const opening = /^(?:能不能|有没有|可以|麻烦|请|帮我|给我|能|把|来个|来条|有|要|我想要|我想看){0,3}(?:发(?:我|给我|一下|下|个|来)?|找(?:一下|下|到)?)?/u;
const relative = /^(?:(?:你)?(?:刚刚|刚才|上一条|上面|前面)(?:说的|提的|发的)?(?:那[个条部])?|那[个条部]|这[个条部])/u;
const selector = /^第[一二三123两][条个部]/u;
const linkWords = /^(?:的|那条|那个)?(?:原视频|视频)?(?:的)?(?:链接|地址|原视频)$/u;
const closing = /(?:发(?:一下|下|给我|我|来|过来)|在哪(?:里)?|是什么|可以吗|呢|吗)$/u;

export function videoLinkRequest(text) {
  const compact = String(text ?? '').normalize('NFKC').trim().replace(/[\s，,。！？?!~～]+/gu, '');
  const body = compact.replace(opening, '').replace(closing, '');
  const linked = body.replace(relative, '').replace(selector, '').replace(platforms, '').replace(selector, '');
  if (!linkWords.test(linked) && !/^第[一二三123两][条个部]$/u.test(body)
    && !(relative.test(body) && linked === '视频')) return null;
  const digit = compact.match(ordinal)?.[1];
  const platform = /b站|哔哩哔哩|bilibili/iu.test(compact) ? 'bilibili' : /抖音|douyin/iu.test(compact) ? 'douyin' : '';
  return { platform, index: digit ? number[digit] ?? Number(digit) : 0 };
}

const fold = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');

function linksIn(text) {
  text = String(text ?? '');
  return Array.from(text.matchAll(videoUrl), ({ index, groups: { bv, aweme } }) => ({
    position: fold(text.slice(0, index)).length,
    platform: bv ? 'bilibili' : 'douyin',
    url: bv ? `https://www.bilibili.com/video/${bv}/` : `https://www.douyin.com/video/${aweme}`,
    title: text.slice(Math.max(0, index - 160), index).match(/《([^《》]+)》\s*$/u)?.[1],
  }));
}

export function mentionedVideoLinks(text, candidates = []) {
  const matches = linksIn(text);
  const folded = fold(text);
  for (const candidate of candidates) {
    const [source] = linksIn(candidate?.url);
    const title = String(candidate?.title ?? '').trim();
    if (!source || !title) continue;
    const existing = matches.find((link) => link.url === source.url);
    if (existing) existing.title = title;
    else {
      const label = fold(title);
      const position = folded.indexOf(label.length >= 4 ? label : `《${label}》`);
      if (position >= 0) matches.push({ ...source, position, title });
    }
  }
  const unique = new Map();
  for (const { position, ...link } of matches.sort((a, b) => a.position - b.position)) {
    if (!unique.has(link.url)) unique.set(link.url, link);
  }
  return [...unique.values()];
}

const received = (row) => Number(row.receivedAt) || Number(row.time) * 1_000;

export function recentVideoLinks(history, message, selfId) {
  const outbound = history.filter((row) => row.kind === message.kind && row.peerId === message.peerId
    && row.direction === 'out' && row.senderId === selfId && received(row) <= received(message));
  const normalText = (row) => row.videoLinks?.length || String(row.text ?? '').replace(/\[[^\]]+\]/gu, '').trim();
  const target = message.replyId
    ? outbound.find((row) => row.messageId === message.replyId)
    : outbound.findLast((row) => (message.kind === 'private' || row.videoTurn?.requesterId === message.senderId) && normalText(row));
  if (!target || (!message.replyId && received(message) - received(target) > recentWindowMs)) return [];
  const storedLinks = (row) => row.videoLinks ?? mentionedVideoLinks(row.text);
  if (message.replyId && storedLinks(target).length) return storedLinks(target);
  const turn = target.videoTurn;
  const rows = turn
    ? outbound.filter((row) => row.videoTurn?.triggerId === turn.triggerId && row.videoTurn?.requesterId === turn.requesterId)
    : [target];
  const distinct = new Map();
  for (const link of rows.flatMap(storedLinks)) if (!distinct.has(link.url)) distinct.set(link.url, link);
  return [...distinct.values()];
}

export function selectVideoLinks(links, request) {
  const requested = request.index ? links.slice(request.index - 1, request.index) : links;
  return request.platform ? requested.filter(({ platform }) => platform === request.platform) : requested;
}
