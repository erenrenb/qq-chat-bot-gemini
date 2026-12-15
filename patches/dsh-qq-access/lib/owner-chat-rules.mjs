import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from './store.mjs';
import { Mutex } from './util.mjs';

const idPattern = /^[1-9]\d{4,11}$/u;
const mediaNames = new Map([['语音', 'voice'], ['图片', 'image'], ['图', 'image'], ['表情包', 'sticker'],
  ['表情', 'sticker'], ['视频', 'video'], ['小视频', 'video'], ['链接', 'link'], ['原链接', 'link']]);
export const mediaLabels = { voice: '语音', image: '图片', sticker: '表情包', video: '视频', link: '链接' };
const prohibit = /^(?:以后)?(?:不许|不要|不准|禁止|别|暂停)\s*/u;
const permit = /^(?:以后)?(?:允许|可以|恢复|继续)\s*/u;
const empty = () => ({ users: [], global: asGroup(), groups: {} });
const users = (value) => Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && idPattern.test(id)))] : [];
const asGroup = (group) => ({
  silent: group?.silent === true,
  users: users(group?.users),
  media: Array.isArray(group?.media) ? [...new Set(group.media.filter((key) => Object.hasOwn(mediaLabels, key)))] : [],
  phrases: Array.isArray(group?.phrases) ? [...new Set(group.phrases.filter((item) => typeof item === 'string' && item.length >= 1 && item.length <= 80))] : [],
  note: typeof group?.note === 'string' ? group.note.slice(0, 300) : '',
});

export function ownerChatCommand(input, { selfId, names = [], group = false } = {}) {
  let text = String(input ?? '').normalize('NFKC').trim();
  if (/^\d+$/u.test(selfId)) text = text.replace(new RegExp(`^@${selfId}(?!\\d)[\\s,，、:：]*`, 'u'), '');
  const alias = ['Gemini', '哈基米', ...names].sort((a, b) => b.length - a.length)
    .find((name) => name && text.toLowerCase().startsWith(name.toLowerCase()));
  if (alias) text = text.slice(alias.length).replace(/^[\s,，、:：]+/u, '');
  text = text.replace(/^你\s*/u, '');
  const say = text.match(/^(?:替我|帮我|给我)?(?:(?:发|说)一句[\s:：]*|(?:发|说)\s*[「“:：])(.+)$/u);
  if (say) return { action: 'say', message: say[1].replace(/[」”]$/u, '').trim().slice(0, 800) };
  const voice = text.match(/^(?:用语音(?:说|念)|发(?:一|个)?条?语音(?:说|念))\s*[:：]?[「“]?(.+)$/u);
  if (voice) return { action: 'voice', message: voice[1].replace(/[」”]$/u, '').trim().slice(0, 300) };
  const mediaFile = group && text.match(/^发(?:一)?(?:个|张|段)?(图片|视频|表情包)\s*[:：]?\s*[「“]?([^「“」”\/\\:]+\.(?:png|jpe?g|gif|webp|mp4))[」”]?$/iu);
  if (mediaFile) return { action: 'file', media: mediaNames.get(mediaFile[1]), filename: mediaFile[2].trim() };
  text = text.replace(/[。!！]+$/u, '').trim();
  if (/^(?:查看|列出|看看)(?:当前)?(?:本群|群聊|聊天)?(?:规则|限制)$/u.test(text)) return { action: 'list' };
  if (group) {
    if (/^(?:本群(?:安静|静默|别说话)|(?:暂停|禁止|不许|不要|别)(?:在)?(?:本群|群里|群内|这群|这个群)(?:里)?(?:发言|说话|回复|发消息))$/u.test(text)) return { action: 'silence', blocked: true };
    if (/^(?:本群恢复|解除本群静默|(?:恢复|可以)(?:在)?(?:本群|群里|群内|这群|这个群)(?:里)?(?:发言|说话|回复|发消息))$/u.test(text)) return { action: 'silence', blocked: false };
    if (/^(?:清除|取消)(?:本群|群聊)规则$/u.test(text)) return { action: 'note', note: '' };
    const note = text.match(/^(?:补充|设置)?(?:本群|群聊)规则\s*:\s*(.{1,300})$/u);
    if (note) return { action: 'note', note: note[1] };
  }
  const local = /^(?:仅限|只在)?(?:在)?本群(?:里|内)?[\s,，:：]*/u;
  const localOnly = local.test(text);
  if (localOnly && !group) return null;
  const global = !group || /^全局[\s,，:：]*/u.test(text);
  text = text.replace(local, '').replace(/^全局[\s,，:：]*/u, '');
  const blocked = prohibit.test(text);
  if (!blocked && !permit.test(text)) return null;
  const content = text.replace(blocked ? prohibit : permit, '').replace(/^再\s*/u, '');
  const talking = content.match(/^(?:跟|和|与)\s*(.+?)\s*(?:聊天|说话|对话)$/u);
  const responding = content.match(/^(?:回复|理)\s*(.+)$/u);
  const target = (talking?.[1] ?? responding?.[1] ?? '').trim();
  if (target && !/^(?:这|那|上)[一条个]*消息$/u.test(target)) return { action: 'person', blocked, target, localOnly };
  const media = mediaNames.get(content.replace(/^(?:发送|发)\s*(?:任何|所有)?\s*/u, ''));
  if (media) return { action: 'media', blocked, media, global };
  const phrase = content.match(/^(?:发|发送)(?:含有|带有|包含)?\s*[「“]([^「“」”]{1,80})[」”](?:的(?:消息|文字|内容))?$/u)?.[1].trim();
  if (phrase) return { action: 'phrase', blocked, phrase: phrase.toLowerCase(), global };
  return null;
}

export function explicitRuleTarget(text) {
  return String(text ?? '').match(/^(?:@|QQ\s*(?:号)?\s*)?([1-9]\d{4,11})$/iu)?.[1] ?? '';
}

export function stripGroupLinks(text) {
  return String(text ?? '').replace(/(?:https?:\/\/|www\.|\b(?:b23\.tv|v\.douyin\.com|bilibili\.com|douyin\.com)\/)[^\s<>，。！？；、）】》]+/giu, '').trim();
}

export class OwnerChatRules {
  #state = empty();
  #mutex = new Mutex();

  constructor(directory) { this.path = join(directory, 'owner-chat-rules.json'); }

  async init() {
    const raw = await readFile(this.path, 'utf8').then(JSON.parse).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (raw) this.#state = {
      users: users(raw.users),
      global: asGroup(raw.global),
      groups: Object.fromEntries(Object.entries(raw.groups ?? {}).filter(([id]) => idPattern.test(id))
        .map(([id, group]) => [id, asGroup(group)])),
    };
  }

  ignored(kind, peerId, senderId) {
    return this.#state.users.includes(senderId)
      || (kind === 'group' && (this.#state.groups[peerId]?.users.includes(senderId) ?? false));
  }

  group(peerId) { return asGroup(this.#state.groups[peerId]); }

  limits(kind, peerId) {
    const local = kind === 'group' ? this.group(peerId) : asGroup();
    return { ...local, media: [...new Set([...this.#state.global.media, ...local.media])],
      phrases: [...new Set([...this.#state.global.phrases, ...local.phrases])] };
  }

  summary(peerId) {
    const group = peerId ? this.group(peerId) : null;
    const lines = [`全 QQ 不回复的人：${this.#state.users.length ? this.#state.users.length + ' 位' : '无'}`,
      `全 QQ 暂停发送：${this.#state.global.media.map((key) => mediaLabels[key]).join('、') || '无'}`];
    if (group) lines.push(`本群状态：${group.silent ? '静默' : '正常聊天'}`,
      `本群不回复的人：${group.users.length ? group.users.length + ' 位' : '无'}`,
      `本群暂停发送：${group.media.map((key) => mediaLabels[key]).join('、') || '无'}`);
    if (group?.note) lines.push(`本群补充规则：${group.note}`);
    return lines.join('\n');
  }

  apply(command, peerId, target) {
    return this.#mutex.run(async () => {
      const state = structuredClone(this.#state);
      const toggle = (items, key) => command.blocked ? [...new Set([...items, key])] : items.filter((id) => id !== key);
      if (command.action === 'person' && !command.localOnly) state.users = toggle(state.users, target);
      else {
        const group = command.global ? state.global : (state.groups[peerId] ?? asGroup());
        if (command.action === 'person') group.users = toggle(group.users, target);
        if (command.action === 'silence') group.silent = command.blocked;
        if (command.action === 'media') group.media = toggle(group.media, command.media);
        if (command.action === 'phrase') group.phrases = toggle(group.phrases, command.phrase);
        if (command.action === 'note') group.note = command.note;
        if (!command.global) state.groups[peerId] = group;
      }
      await atomicJson(this.path, state);
      this.#state = state;
    });
  }
}
