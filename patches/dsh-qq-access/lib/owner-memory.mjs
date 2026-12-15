import { assert } from './util.mjs';

const maxRows = 8;
const ordinalPattern = '[0-9]{1,2}|[一二三四五六七八九十]';
const selected = `(?:第\\s*(${ordinalPattern})\\s*条|这条)(?:记忆)?`;
const forgetPattern = new RegExp(`^(?:忘掉|忘记|删掉|删除)\\s*${selected}(?:吧)?$`, 'u');
const revisePattern = new RegExp(`^(?:把|将)?\\s*${selected}(?:\\s*记错了[，,]?)?\\s*(?:改成|更正为|纠正为)\\s*[:：]?\\s*([\\s\\S]+)$`, 'u');
const clarifyPattern = new RegExp(`^${selected}(?:你)?记错了$`, 'u');

function ordinal(digits) {
  if (!digits) return null;
  return /^\d/.test(digits) ? Number(digits) : ' 一二三四五六七八九十'.indexOf(digits);
}

export function ownerMemoryCommand(text) {
  const input = String(text ?? '').trim().replace(/^(?:Gemini|哈基米)[，,：:\s]*/iu, '')
    .replace(/^(?:请|麻烦)\s*/u, '');
  const short = input.replace(/[。！!？?\s]+$/u, '');
  if (/^(?:你)?(?:还)?记得我什么$|^(?:看看|查看|查)(?:一下)?(?:我的|你对我的)?记忆$/u.test(short)) return { action: 'list' };
  const search = /^(?:查|查看|搜索)(?:我的)?记忆[：:\s]+(.+)$/u.exec(short);
  if (search) return { action: 'list', query: search[1].trim() };
  const remember = /^(?:记住|保存)(?:我的)?(?:聊天)?偏好\s*[:：]\s*([\s\S]+)$/u.exec(input);
  if (remember) return { action: 'remember', text: remember[1].trim() };
  const revise = revisePattern.exec(input);
  if (revise) return { action: 'revise', ordinal: ordinal(revise[1]), text: revise[2].trim() };
  if (clarifyPattern.test(short)) return { action: 'clarify' };
  // Asking whether a memory should be removed is not an instruction to remove it.
  if (/[？?吗]$/u.test(input)) return null;
  const forget = forgetPattern.exec(short);
  if (forget) return { action: 'forget', ordinal: ordinal(forget[1]) };
  return null;
}

function rowText(text) {
  const words = [...String(text ?? '').replace(/\s+/gu, ' ').trim()];
  return words.length > 140 ? `${words.slice(0, 140).join('')}…` : words.join('');
}

export class OwnerMemoryCommands {
  #shown;

  constructor(runtime) { this.runtime = runtime; }

  #send(origin, text, key, signal) {
    return this.runtime.send('private', origin.peerId, text, key, signal, [], 0, { plainText: true, memoryManagement: true });
  }

  async #show(origin, store, query, key, signal) {
    const matches = store.list(origin.peerId).filter((memory) => !memory.supersededBy
      && (!query || String(memory.text).toLowerCase().includes(query.toLowerCase())))
      .sort((a, b) => Number(b.kind === 'fact') - Number(a.kind === 'fact'));
    const entries = matches.slice(0, maxRows);
    this.#shown = undefined;
    if (!entries.length) {
      await this.#send(origin, query ? '主人，长期记忆里没有找到这项。' : '主人，你的长期记忆还是空的。可以说「记住我的偏好：……」。', key, signal);
      return;
    }
    const lines = entries.map(({ text, kind }, index) => `${index + 1}. ${kind === 'fact' ? '［长期］' : '［片段］'} ${rowText(text)}`);
    const more = matches.length > entries.length ? `\n还有 ${matches.length - entries.length} 条，可以用「查记忆 关键词」看看。` : '';
    const output = `主人，这是我为你保留的长期记忆。\n${lines.join('\n')}${more}\n可以说「忘掉第 1 条」或「把第 1 条改成……」。`;
    const receipt = await this.#send(origin, output, key, signal);
    const messageId = receipt?.result?.messageId;
    if (messageId) this.#shown = { ownerId: origin.peerId, messageId: String(messageId), at: Date.now(), entries: entries.map(({ id, text }) => ({ id, text })) };
  }

  async #change(origin, store, command) {
    const who = origin.peerId;
    if (command.text !== undefined && (!command.text || command.text.length > 400)) {
      return '主人，请把要记住的内容写成 400 字以内的一段话。';
    }
    if (command.action === 'remember') {
      const saved = await store.remember(who, { text: command.text, kind: 'fact', importance: 3, source: 'owner-preference', explicitId: `m-owner-${origin.messageId}` });
      return saved?.duplicate ? '主人，这条偏好已经记住了。' : '主人，已把这条偏好记进长期记忆。';
    }
    const shown = this.#shown;
    if (!shown || shown.ownerId !== who || (origin.replyId && origin.replyId !== shown.messageId)
      || !Number.isFinite(origin.time) || origin.time < Math.floor(shown.at / 1000)) {
      return '主人，请先说「你记得我什么」，我会给你当前的记忆列表。';
    }
    const index = command.ordinal === null && shown.entries.length === 1 ? 0 : (command.ordinal ?? 0) - 1;
    const entry = shown.entries[index];
    if (!entry) return '主人，请告诉我是刚才列表里的第几条。';
    const revised = command.action === 'revise';
    const applied = revised
      ? await store.revise(who, entry.id, entry.text, command.text)
      : await store.forget(who, entry.id, entry.text);
    if (!applied) return '主人，那条记忆已经变动了，请再说一次「你记得我什么」。';
    shown.entries[index] = revised ? { ...entry, text: command.text } : null;
    return revised ? '主人，这条长期记忆已经改好了。' : '主人，这条长期记忆已经删掉了。';
  }

  async handle(origin, command, signal) {
    const { access, memory, ledger, config } = this.runtime;
    assert(access.isOwner(origin), '只有主人私聊可以管理本人的记忆');
    const key = `owner-memory:${origin.peerId}:${origin.messageId}`;
    if (!memory || config.memory?.enabled !== true) {
      return this.#send(origin, '主人，长期记忆目前关着。', `${key}:reply`, signal);
    }
    await memory.init();
    if (command.action === 'list') return this.#show(origin, memory, command.query, `${key}:list`, signal);
    if (command.action === 'clarify') return this.#send(origin, '主人，请告诉我第几条记错了，以及正确的内容。比如「把第 1 条改成……」。', `${key}:reply`, signal);
    // Recovery can reread an old chat archive. Mutations require a freshly received QQ message.
    if (!Number.isFinite(origin.receivedAt)) {
      return this.#send(origin, '主人，请在这里重新发一次这条记忆指令。', `${key}:reply`, signal);
    }
    const receipt = await ledger.run(`${key}:change`, { action: 'owner-memory', command }, async () => ({
      text: await this.#change(origin, memory, command),
    }));
    return this.#send(origin, receipt.result?.text ?? '主人，请先查看当前记忆，再决定要改哪条。', `${key}:reply`, signal);
  }
}
