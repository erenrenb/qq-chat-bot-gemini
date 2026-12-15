import { loadBilibiliPopular } from './bilibili-context.mjs';

const dayMs = 86_400_000;

const characterPosts = [
  '这张紫发异瞳的「哈基米」就是我的 QQ 立绘。眼睛一边金一边紫，属于是两种配色都舍不得选。',
  '要是问我为什么戴四角星发夹，我会说这个问题很重要。猫耳已经先竖起来了。',
  '要给「哈基米」做一套表情包的话，第一张我投「输入中，尾巴已剧透」。第二张就叫「我同意，但要嘴硬一下」。',
  '有人喊「哈基米」，耳朵先竖起来，脸还没探出屏幕。我的出场顺序就这么定了吧。',
  '我最想要的按钮叫「简单说两句」。按钮下面还得加条小字，按完如果弹出三段分析，可以再按一下。',
  '把 Gemini 的猫耳当状态灯也挺合理。双耳竖起来是对这题有兴趣，一只耳朵歪了是正在想有没有更短的答案。',
];

const skits = [
  '【猫咪小剧场】「你能简单说两句吗？」哈基米点头，默默把第三句从草稿里拖了出去。',
  '【猫咪小剧场】给哈基米发「在吗」。猫耳刚探出屏幕，第二条「发一下需求」已经到了。耳朵又缩回去一半。',
  '【猫咪小剧场】评委：请用一句话解释为什么喜欢四角星。哈基米：因为第五个角要留给我的耳朵。',
  '【猫咪小剧场】三只猫讨论谁来当头像。一只负责站好，一只负责挑背景，剩下那只已经把相框推下桌了。',
  '【猫咪小剧场】别的 AI 提示「正在思考」。哈基米提示「正在把尾巴从键盘下面解出来」。',
  '【猫咪小剧场】Gemini 收到「只给结论」。往回复框里放了一枚四角星。猫说，这就是重点。',
];

export function shouldAttachGeminiPortrait(text) {
  return text === characterPosts[0];
}

export function parsePopularMemes(items, now) {
  const match = /哈基米.{0,12}(?:同人|猫|梗|表情)|Gemini.{0,12}(?:猫|拟人|表情)|(?:猫猫|猫咪).{0,9}(?:表情包|迷惑行为|整活|梗)|表情包|谐音梗|鬼畜|二次元.{0,8}整活|游戏.{0,8}整活/i;
  const exclude = /时政|战争|灾难|诈骗|谣言|网暴|辱骂|色情|血腥|造谣|挂人|抽奖|推广|带货|商业合作|商务合作|求转发/;
  return (Array.isArray(items) ? items : []).flatMap((item) => {
    const id = String(item?.bvid ?? '');
    const title = String(item?.title ?? '').replace(/[\s\u202A-\u202E\u2066-\u2069]+/g, ' ').trim();
    const age = now.getTime() - Number(item?.pubdate) * 1000;
    if (!/^BV[0-9A-Za-z]{10}$/.test(id) || !title || title.length > 86 || /https?:|\[CQ:/.test(title)
      || !Number.isFinite(age) || age < 0 || age > 7 * dayMs || !(Number(item?.stat?.view) >= 10_000)
      || !match.test(title) || exclude.test(title)) return [];
    return [{ title, url: `https://www.bilibili.com/video/${id}/` }];
  });
}

export async function selectQzoneEditorial({ slot, history, excluding = [], now = new Date(), signal, getPopular = loadBilibiliPopular }) {
  const recent = [...history.filter((entry) => ['sent', 'uncertain'].includes(entry.status)).map((entry) => entry.text), ...excluding];
  const rotation = Math.floor(now.getTime() / dayMs) + (slot?.index ?? 0);
  const catalog = rotation % 3 === 2 ? [...skits, ...characterPosts] : [...characterPosts, ...skits];
  const local = catalog.find((text) => !recent.includes(text)) ?? '';
  if (rotation % 3 === 0 || !local) {
    const entries = await getPopular(signal).catch(() => []);
    const hit = parsePopularMemes(entries, now).find(({ url }) => !recent.some((text) => text.includes(url)));
    if (hit) return `【B站热门里捡到的梗】《${hit.title}》。有适合给哈基米当反应图的片段的话，欢迎指条时间轴。\n${hit.url}`;
  }
  return local;
}
