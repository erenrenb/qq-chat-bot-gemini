const reactions = [
  { name: '困困', file: 'sleepy.png', aliases: /困困|晚安|想睡|去睡|打哈欠|好梦/u },
  { name: '抱抱', file: 'hug.png', aliases: /抱抱|给你一个拥抱|安慰一下/u },
  { name: '比心', file: 'heart.png', aliases: /比心|爱心|小心心/u },
  { name: '鼓掌', file: 'clap.png', aliases: /鼓掌|拍手|好耶|恭喜|通关了/u },
  { name: '震惊', file: 'shocked.png', aliases: /震惊|惊呆|惊掉下巴|居然还真|吓我一跳/u },
  { name: '无语', file: 'speechless.png', aliases: /无语|一脸黑线|看得我沉默/u },
  { name: '委屈', file: 'sad.png', aliases: /委屈|眼泪汪汪|想哭|哭哭/u },
  { name: '生气', file: 'angry.png', aliases: /气鼓鼓|气呼呼|生气|鼓起腮帮/u },
  { name: '探头', file: 'peek.png', aliases: /探头|冒头|出来冒个泡/u },
  { name: '歪头', file: 'puzzled.png', aliases: /歪头|疑惑|迷惑|挠头|摸不着头脑|一脸问号/u },
  { name: '得意', file: 'smug.png', aliases: /得意|笑死|绷不住|笑疯|太搞了|哈哈哈/u },
  { name: '点头', file: 'nod.png', aliases: /点头|收到|好[的呀]?[，。！!]?主人|明白了|懂啦|好嘞/u },
];

export const reactionNames = reactions.map(({ name }) => name).join('、');

export function requestedReaction(text) {
  const value = String(text ?? '').trim();
  if (/(?:别|不要|不用)(?:给我)?(?:再)?发|吗[？?]?$/u.test(value)
    || !/(?:发|来|看看|给我)[^。！？\n]{0,35}(?:表情包|反应图)/u.test(value)) return null;
  return reactions.find(({ aliases }) => aliases.test(value))?.file
    ?? (/^(?:发|来|给我|让我看看)(?:给我)?[一个张幅只]*(?:你自己的|你的|哈基米的|Gemini的)?(?:表情包|反应图)[。！!吧\s]*$/iu.test(value) ? 'nod.png' : null);
}

export function contextualReaction(text, reply, { group = false } = {}) {
  const incoming = String(text ?? '');
  const outgoing = String(reply ?? '');
  if (!outgoing || /[?？]$|```|https?:|\[CQ:/u.test(outgoing) || /别发图|只[要用发]文字|不要发图/u.test(incoming)) return null;
  if (group && !/笑死|绷不住|太搞了|笑疯|哈哈哈|好耶|通关了|名场面/u.test(incoming)) return null;
  if (!group && /删除|撤回|故障|失败|难过|伤心|求助|出事|生病|教程|代码/u.test(incoming)) return null;
  return reactions.find(({ aliases }) => aliases.test(outgoing))?.file
    ?? (group ? reactions.find(({ aliases }) => aliases.test(incoming))?.file : null);
}

export function requestedVideo(text) {
  const value = String(text ?? '').trim();
  if (/(?:别|不要|不用)(?:给我)?(?:再)?(?:发|放|播)?(?:视频|短片)/u.test(value)) return false;
  return /^(?:视频|短片)[。！!\s]*$|(?:发一[个段条]|(?:^|请|你|帮我|给我)发|发给我|发来|发个|发送|来一[段条个]|给我看|看看|放一[段下]|播放)[^，。！？\n]{0,16}(?:视频|短片)/u.test(value);
}

export function replyBatchDelay(messages, debounceMs, now = Date.now()) {
  const first = messages[0]?.receivedAt;
  const last = messages.at(-1)?.receivedAt;
  if (!Number.isFinite(first) || !Number.isFinite(last)) return 0;
  return Math.max(0, Math.min(first + 3 * debounceMs, last + debounceMs) - now);
}
