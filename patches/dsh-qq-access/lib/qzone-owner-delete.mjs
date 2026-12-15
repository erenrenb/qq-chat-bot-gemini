import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assert, checkSignal, isoDate } from './util.mjs';

export function ownerDeletionCommand(text) {
  const value = String(text ?? '').trim().replace(/^(?:Gemini|哈基米)[，,：:\s]*/i, '')
    .replace(/^(?:(?:你(?:帮我|给我)?|帮我|给我|请|麻烦)\s*)+/u, '')
    .replace(/[。！!\s]+$/g, '').replace(/(?:吧|一下)$/u, '').trim();
  if (!value || /[？?吗]$/u.test(value)) return null;
  if (/^确认删除[：:\s]*\d{6}$/u.test(value)) return { action: 'help' };
  if (/^(?:取消删除|不删了)$/.test(value)) return { action: 'cancel' };
  const compact = value.replace(/\s+/g, '');
  if (/^(?:列出|列|看看|查看|找出)(?:一下)?(?:你(?:自己)?的|QQ空间(?:的)?|空间(?:的)?)*(?:最近的?|旧的?|之前的)?说说$/iu.test(compact)) {
    return { action: 'list', scope: /旧|之前/u.test(compact) ? 'legacy' : 'all' };
  }
  if (/^(?:确定|确认)?(?:全删了|全删掉|全删除|全部删掉|全部删除)$/u.test(compact)) return { action: 'delete', scope: 'listed' };
  const target = /^(?:删除|删掉|清理|清空|删)\s*[:：]?\s*(.+)$/u.exec(value)?.[1]
    ?? /^(?:把|将)\s*(.+?)\s*(?:给我)?(?:删了|删掉|删除|清理|清空)$/u.exec(value)?.[1];
  if (!target) return null;
  const named = target.replace(/\s+/g, '').replace(/^(?:你(?:自己)?的|(?:QQ)?空间(?:里)?(?:的)?)+/iu, '');
  if (/^(?:所有|全部)?(?:旧的?|以前(?:发)?的|之前(?:发)?的)说说(?:全|都|全部)?$/u.test(named)) return { action: 'delete', scope: 'legacy' };
  if (/^(?:所有|全部)说说(?:都|全)?$/u.test(named) || (/^清空/u.test(value) && named === '说说')) return { action: 'delete', scope: 'all' };
  if (/^(?:刚才(?:列(?:出来)?的)?|列(?:出来)?的)?(?:这些|这几条|这两条|那几条|那两条)(?:说说)?(?:都|全)?$/u.test(named)) return { action: 'delete', scope: 'listed' };
  if (/^(?:最新|刚发的)(?:一条|那条)(?:说说)?$/u.test(named)) return { action: 'delete', scope: 'latest' };
  const number = /^(?:说说)?第([0-9]{1,2}|[一二三四五六七八九]|十[一二]?)条(?:说说)?$/u.exec(named)?.[1];
  if (number) {
    const ordinal = /^\d/u.test(number) ? Number(number) : ' 一二三四五六七八九十'.indexOf(number[0]) + (number.length === 2 ? ' 一二'.indexOf(number[1]) : 0);
    return { action: 'delete', scope: 'index', ordinal };
  }
  const ids = /^说说\s*[:：]?\s*(.+)$/u.exec(target)?.[1].split(/(?:\s*(?:和|及|、|[,，])\s*|\s+)/u);
  if (ids?.every((id) => /^[a-f0-9]{16,128}$/i.test(id))) return { action: 'delete', scope: 'ids', ids: [...new Set(ids)] };
  const query = /^(?:QQ空间)?说说\s*[:：]?\s*(.+)$/iu.exec(target)?.[1]
    ?? /^(?:关于)?(.+?)(?:的)?(?:那一条|那条|这一条|这条)(?:说说)?$/u.exec(target)?.[1]
    ?? /^(?:「([^」]+)」|“([^”]+)”)(?:说说)?$/u.exec(target)?.slice(1).find(Boolean)
    ?? /^(?:关于)?(.+?)(?:的)?说说$/u.exec(target)?.[1];
  if (query) return { action: 'delete', scope: 'text', query: query.replace(/^[「“"']|[」”"']$/gu, '').trim() };
  if (/^(?:说说|那条说说|这条说说)$/u.test(named)) return { action: 'list', scope: 'all' };
  return null;
}

const validTid = (value) => /^[A-Za-z0-9_-]{5,128}$/.test(value);
const compareText = (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');

function postSummary(feed) {
  return String(feed.content ?? '').replace(/https?:\/\/\S+/gi, '（链接）')
    .replaceAll('[', '［').replaceAll(']', '］').replace(/\s+/gu, ' ').trim().slice(0, 52) || '图片或无正文';
}

export class QzoneOwnerDeletion {
  #shown;
  #startedAt;
  constructor(runtime, now = Date.now) {
    this.runtime = runtime;
    this.now = now;
    this.#startedAt = Math.ceil(now() / 1000);
  }

  async #listOwn(signal) {
    const { config, qzone, client } = this.runtime;
    await client.verifyIdentity(config.selfId, signal);
    const context = await qzone.context();
    assert(String(context.uin) === config.selfId, '空间登录账号与机器人账号不匹配');
    const feeds = new Map();
    for (let offset = 0; ; ) {
      checkSignal(signal);
      const result = await qzone.list({ uin: config.selfId, offset, limit: 40, replyNum: 0, verifyComplete: true, signal });
      assert(String(result.uin) === config.selfId, '读取的不是机器人自己的空间');
      const before = feeds.size;
      for (const feed of result.feeds) {
        assert(String(feed.hostUin) === config.selfId && validTid(feed.tid), '空间返回了无法确认归属的说说');
        feeds.set(feed.tid, feed);
      }
      offset += result.feeds.length;
      if (feeds.size === result.total && offset === result.total) return feeds;
      assert(offset < result.total, '空间条目数在读取期间发生变化');
      assert(feeds.size > before, '空间分页没有返回新条目，无法确认完整清单');
    }
  }

  #show(origin, feeds, heading) {
    const visible = feeds.slice(0, 12);
    if (!visible.length) {
      this.#shown = undefined;
      return ['主人，没找到符合范围的说说。'];
    }
    const rows = visible.map((feed, index) => {
      const date = Number(feed.created) > 0 ? isoDate(new Date(feed.created * 1000)) : '日期不明';
      return `${index + 1}. ${date} ${postSummary(feed)}`;
    });
    const footer = feeds.length > visible.length ? '只列了最近 12 条。更早的可以告诉我文案里的关键词。' : '告诉我「删第几条」就可以。';
    const text = [heading, ...rows, footer].join('\n');
    this.#shown = { owner: origin.peerId, tids: visible.map((feed) => feed.tid), expiresAt: this.now() + 15 * 60_000, text };
    return [text];
  }

  noteListDelivery(origin, text, messageId) {
    if (messageId && this.#shown?.owner === origin.peerId && this.#shown.text === text) {
      this.#shown.messageId = String(messageId);
    }
  }

  async #select(origin, command, signal) {
    const own = await this.#listOwn(signal);
    const entries = [...own.values()].sort((a, b) => Number(b.created) - Number(a.created));
    if (command.scope === 'legacy') {
      const path = join(this.runtime.config.dataDir, 'qzone-proactive', 'legacy-posts.json');
      const legacy = new Set(JSON.parse(await readFile(path, 'utf8')).tids);
      return { feeds: entries.filter((feed) => legacy.has(feed.tid)) };
    }
    if (command.scope === 'all') return { feeds: entries };
    if (command.scope === 'latest') return { feeds: entries.slice(0, 1) };
    if (command.scope === 'text') {
      const query = compareText(command.query);
      const matches = query ? entries.filter((feed) => compareText(feed.content).includes(query)) : [];
      return matches.length <= 1 ? { feeds: matches } : { responses: this.#show(origin, matches, '主人，这段文字匹配到多条说说。') };
    }
    if (command.scope === 'ids') {
      if (command.ids.some((id) => !own.has(id))) return { responses: ['主人，有指定的说说在我空间里找不到，请按正文或列表序号指定。'] };
      return { feeds: command.ids.map((id) => own.get(id)) };
    }
    const list = this.#shown;
    if (!list?.messageId || list.owner !== origin.peerId || list.expiresAt <= this.now()) {
      return { responses: this.#show(origin, entries, '主人，我刚列了这些说说。') };
    }
    if (origin.replyId && origin.replyId !== list.messageId) {
      return { responses: ['主人，你引用的是另一条消息。请说出要删除的说说里的文字，或先发「列一下说说」。'] };
    }
    if (command.scope === 'listed') return { feeds: list.tids.map((id) => own.get(id)).filter(Boolean) };
    const tid = list.tids[command.ordinal - 1];
    if (!tid) return { responses: ['主人，刚才的列表没有这个序号。你可以说「列一下说说」重新查看。'] };
    const feed = own.get(tid);
    return feed ? { feeds: [feed] } : { responses: ['主人，列表里的这条说说已经不在空间里了。'] };
  }

  async #delete(origin, feeds, signal) {
    const { access, client, rate } = this.runtime;
    const attempted = new Set();
    for (const { tid } of feeds) {
      try {
        await rate.wait('qzone:delete', signal);
        checkSignal(signal);
      } catch (error) {
        if (!attempted.size) throw error;
        break;
      }
      if (!access.isOwner(origin)) break;
      attempted.add(tid);
      try { await client.call('delete_qzone_msg', { tid }, signal); }
      catch { if (signal?.aborted) break; }
    }
    if (!attempted.size) return ['主人，权限已变化，这次没有删除。'];
    try {
      const after = await this.#listOwn(signal);
      const removed = feeds.filter(({ tid }) => attempted.has(tid) && !after.has(tid));
      if (feeds.length === 1 && removed.length === 1) return [`主人，已删除「${postSummary(removed[0])}」。`];
      const remaining = feeds.length - removed.length;
      return [`主人，回查确认删除了 ${removed.length} 条${remaining ? `，其余 ${remaining} 条还没确认删除` : ''}。`];
    } catch {
      return [`主人，已提交 ${attempted.size} 条删除请求，QQ 空间暂时无法回读，我还不能确认删掉了几条。`];
    }
  }

  async handle(origin, command, signal) {
    const { access, config, ledger } = this.runtime;
    assert(access.isOwner(origin), '只有主人私聊能清理说说');
    if (command.action === 'cancel') {
      this.#shown = undefined;
      return ['主人，已清空刚才的选择。'];
    }
    if (command.action === 'help') return ['主人，现在直接说要删哪条就可以。比如「删掉聚餐那条说说」，或者先发「列一下说说」。'];
    if (config.qzone?.enabled === false) return ['主人，QQ 空间接入已关闭'];
    if (command.action === 'list') {
      const { feeds } = await this.#select(origin, command, signal);
      return this.#show(origin, feeds, '主人，这些是我空间里的说说。');
    }
    assert(command.action === 'delete', '无效的空间清理指令');
    // Do not apply the new direct-delete behavior to messages replayed after a restart.
    if (!Number.isFinite(origin.time) || origin.time < this.#startedAt) return ['主人，请重新发一次你要删除哪条说说。'];
    assert(typeof origin.messageId === 'string' && origin.messageId, '缺少删除指令的 QQ 消息编号');
    const key = `qzone-delete-action:${origin.peerId}:${origin.messageId}`;
    const receipt = await ledger.run(key, { action: 'qzone-delete', command }, async () => {
      const { feeds, responses } = await this.#select(origin, command, signal);
      const result = responses ?? (feeds.length ? await this.#delete(origin, feeds, signal) : ['主人，没找到符合范围的说说。']);
      return { responses: result };
    });
    return receipt.result?.responses ?? ['主人，这条指令已受理，暂时还没核实删除结果。'];
  }
}
