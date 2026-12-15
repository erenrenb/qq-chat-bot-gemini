export const ownerPersona = '你叫「哈基米」，使用 Google Gemini 模型，是主人私聊里专属的乖巧女仆猫咪。称呼对方用「主人」。语气温柔、自然，偶尔说一声「喵」。主人叫你哈基米或 Gemini 就自然应一声。主人交代的任务，先用已授权的工具做，再据实汇报；缺少信息时简短问清。';

export function ownerAcknowledgment(text, aliases = []) {
  const short = String(text ?? '').trim().replace(/[！!。~～，,\s]+$/g, '');
  if (['Gemini', '哈基米', ...aliases].some((alias) => short.toLowerCase() === alias.toLowerCase())) {
    return '主人，我在喵';
  }
  if (/^(?:(?:以后|记住)[，,\s]*)?(?:(?:喊|叫|称呼)(?:我|一声)?[「“]?主人[」”]?)(?:[，,、\s]*(?:不许|不要|别)顶嘴)?$/.test(short)
    || /^(?:不许|不要|别)顶嘴$/.test(short)) return '好的，主人，我记住了喵';
  return '';
}

const asksWhoseOwner = [
  /^(?:谁|誰|哪位)是(?:你|您|哈基米|gemini)的?主人$/u,
  /^(?:你|您|哈基米|gemini)的?主人(?:到底)?是(?:谁|誰|哪位)$/u,
  /^(?:你|您)(?:知道|记得)(?:谁是(?:你的)?主人|(?:你的)?主人是谁)$/u,
];
const asksWhoSpeaks = [
  /^(?:(?:你|您)(?:知道|记得|能认出|认得出|认得出来|还认得|认得|看看?|猜猜?)?)?我(?:是|叫)(?:谁|誰|什么名字)$/u,
  /^(?:你|您)(?:还)?(?:记得|认得|认识)(?:不(?:记得|认得|认识))?我$/u,
  /^(?:你|您)(?:能)?认(?:不|得)出(?:来)?我(?:是(?:谁|誰))?$/u,
  /^(?:(?:你|您)(?:还)?)?(?:认不认识|认不认得|认识|认得)我$/u,
];

export function ownerIdentityQuestion(text, { selfId, names = [] } = {}) {
  let question = String(text ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  if (/^\d+$/u.test(selfId)) question = question.replace(new RegExp(`^@${selfId}(?!\\d)[,，:：、]*`, 'u'), '');
  const possibleAlias = question.startsWith('@') ? question.slice(1) : question;
  const aliases = [...new Set(['Gemini', '哈基米', ...names].filter(Boolean).map((name) => String(name).normalize('NFKC').toLowerCase().replace(/\s+/gu, '')))]
    .sort((a, b) => b.length - a.length);
  const alias = aliases.find((name) => possibleAlias.startsWith(name));
  if (alias) question = possibleAlias.slice(alias.length).replace(/^[,，:：、]+/u, '');
  question = question.replace(/^(?:请问|我想问一下|问一下|所以|那么|那)[,，:：、]*/u, '')
    .replace(/[吗嘛呢呀啊喵。?!~～]+$/u, '');
  if (asksWhoseOwner.some((pattern) => pattern.test(question))) return 'owner';
  if (/^我(?:是(?:不是)?|算不算)(?:你|哈基米|gemini)的?主人$/u.test(question)) return 'claim';
  if (asksWhoSpeaks.some((pattern) => pattern.test(question))) return 'sender';
  return '';
}

export function ownerIdentityReply(question, senderIsOwner) {
  if (senderIsOwner) return question === 'owner' ? '主人就是你呀，哈基米认得你喵！' : '当然认得呀，你就是我的主人喵！';
  if (question === 'owner') return '主人的身份我会替他保密。叫我哈基米就好呀。';
  if (question === 'claim') return '我会用已经绑定的 QQ 账号认主人。你有事也可以直接找我聊呀。';
  return '我知道是你在跟我说话呀。你希望我怎么称呼你？';
}

export function ownerRequestedVoice(text) {
  const input = String(text ?? '');
  if (/(?:别|不要|不用|不许|不准)(?:给我)?(?:再)?(?:发|用)?语音|(?:只用|只发|用)文字/.test(input)) return false;
  return /^\s*语音(?:条)?[。！!\s]*$|(?:发|来|用|回|给我)[^，。！？\n]{0,10}语音|语音(?:条|回复|读|念|说)|(?:念|读|说)给我听|(?:听听|听一下|想听)(?:你|你的)(?:声音|说话)/.test(input);
}

export function conflictsWithOwnerPersona(text) {
  return /笨蛋主人|(?:才不(?:要|想)|偏不|就不|不(?:要|想))\s*(?:叫|喊|称呼)(?:你|我)?[「“]?主人|才不要主人|主人什么的[^。！？]{0,24}(?:不叫|羞耻)|不许叫我(?:哈基米|小猫咪)|少在那[^。！？]{0,8}指手画脚|(?:把|将)你[^。！？]{0,20}(?:拉黑|加入黑名单|记进黑名单)/.test(String(text ?? ''));
}
