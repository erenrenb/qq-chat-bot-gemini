import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from './store.mjs';
import { checkSignal, Mutex } from './util.mjs';

const validId = (id) => /^[1-9]\d{4,11}$/u.test(id);

function validJoinTime(value) {
  return Number.isSafeInteger(value) && value > 1_000_000_000;
}

export function isOwnMembershipNotice(event, selfId) {
  return event?.post_type === 'notice' && ['group_increase', 'group_decrease'].includes(event.notice_type)
    && String(event.self_id) === selfId && String(event.user_id) === selfId && validId(String(event.group_id));
}

export function latestCheckedGroupInvite(system, groupId, joinedAt) {
  const rows = system?.invited_requests ?? system?.InvitedRequest;
  if (!Array.isArray(rows)) return null;
  let latest = null;
  for (const row of rows) {
    if (String(row.group_id) !== groupId || row.checked !== true) continue;
    // This NapCat build exposes the notification creation time in microseconds as request_id.
    // A later invitation must not be used to authorize an earlier membership.
    const id = Number(row.request_id);
    const created = Math.floor(id / 1_000_000);
    if (!Number.isSafeInteger(id) || !validJoinTime(created) || created > joinedAt + 5) continue;
    if (!latest || id > latest.id) latest = { id, created, inviter: String(row.invitor_uin), actor: String(row.actor) };
  }
  return latest;
}

export class OwnerInvitedGroups {
  #mutex = new Mutex();
  #loaded = false;
  #records = new Map();
  #approvals = new Map();
  #lastRefresh = 0;

  constructor(config, client) {
    this.config = config;
    this.client = client;
    this.file = join(config.dataDir, 'owner-invited-groups.json');
    this.active = new Map();
    config.ownerInvitedGroups = this.active;
  }

  enabled() {
    return this.config.access.groupMode === 'allowlist' && this.config.access.autoAllowOwnerInvites === true;
  }

  #eligible(groupId) {
    const { access } = this.config;
    return this.enabled() && !access.groupIds.includes(groupId) && !access.blockedGroups.includes(groupId);
  }

  async #load() {
    if (this.#loaded) return;
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      if (saved?.version !== 1 || !Array.isArray(saved.groups)) throw new Error('主人授权群记录格式有误');
      for (const entry of saved.groups) {
        if (validId(entry?.groupId) && validId(entry.ownerId) && validJoinTime(entry.joinedAt)) {
          this.#records.set(entry.groupId, entry);
        }
      }
      for (const entry of saved.approvals ?? []) {
        if (validId(entry?.groupId) && validId(entry.ownerId) && validJoinTime(entry.approvedAt) && /^\d+$/u.test(entry.inviteId)) {
          this.#approvals.set(entry.groupId, entry);
        }
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    this.#loaded = true;
  }

  async #replace(records, signal, approvals = this.#approvals) {
    checkSignal(signal);
    await atomicJson(this.file, { version: 1, groups: [...records.values()], approvals: [...approvals.values()] });
    this.#records = records;
    this.#approvals = approvals;
  }

  initialize() {
    return this.#mutex.run(async () => {
      if (!this.enabled()) return;
      await this.#load();
      for (const [groupId, record] of this.#records) {
        if (!record.leftAt && this.#eligible(groupId) && this.config.ownerIds.includes(record.ownerId)) this.active.set(groupId, record.ownerId);
      }
    });
  }

  recordApproval(groupId, ownerId, inviteId, signal) {
    return this.#mutex.run(async () => {
      if (!this.#eligible(groupId) || !this.config.ownerIds.includes(ownerId)) return;
      await this.#load();
      const approvals = new Map(this.#approvals);
      approvals.set(groupId, { groupId, ownerId, inviteId, approvedAt: Math.floor(Date.now() / 1000) });
      await this.#replace(this.#records, signal, approvals);
    });
  }

  async #joinedAt(groupId, signal) {
    const selfId = this.config.selfId;
    const result = await this.client.call('get_group_member_info', { group_id: groupId, user_id: selfId, no_cache: true }, signal);
    const joinedAt = Number(result?.join_time);
    return String(result?.group_id) === groupId && String(result?.user_id) === selfId && validJoinTime(joinedAt) ? joinedAt : null;
  }

  #verifiedInvite(system, groupId, joinedAt, old, approval) {
    const invite = latestCheckedGroupInvite(system, groupId, joinedAt);
    if (approval && this.config.ownerIds.includes(approval.ownerId) && (!old?.leftAt || approval.approvedAt >= old.leftAt)
      && (String(invite?.id) === approval.inviteId || (!invite && joinedAt + 5 >= approval.approvedAt))) {
      return { ownerId: approval.ownerId, inviteId: invite?.id };
    }
    if (!invite || (old && (invite.id === old.inviteId || invite.created <= old.joinedAt))) return null;
    const ownerId = invite.inviter === this.config.selfId ? invite.actor : invite.inviter;
    return this.config.ownerIds.includes(ownerId) ? { ownerId, inviteId: invite.id } : null;
  }

  async #allowMembership(groupId, joinedAt, authorization, signal) {
    if (!this.#eligible(groupId) || !this.config.ownerIds.includes(authorization.ownerId)) return;
    const records = new Map(this.#records);
    const approvals = new Map(this.#approvals);
    records.set(groupId, { groupId, joinedAt, ...authorization });
    approvals.delete(groupId);
    await this.#replace(records, signal, approvals);
    this.active.set(groupId, authorization.ownerId);
  }

  refresh(signal, { force = false, afterApproval = false, system: knownSystem } = {}) {
    return this.#mutex.run(async () => {
      if (!this.enabled() || (!afterApproval && Date.now() - this.#lastRefresh < (force ? 1_500 : 45_000))) return;
      checkSignal(signal);
      this.#lastRefresh = Date.now();
      await this.#load();
      const list = await this.client.call('get_group_list', { no_cache: true }, signal);
      // QQ's group index can be empty while the account is reconnecting. A signed
      // departure or a populated index can supersede a stored admission.
      if (!Array.isArray(list) || list.length === 0) return;
      const joined = new Set(list.map((group) => String(group.group_id)).filter(validId));
      const next = new Map(this.#records);
      const approvals = new Map(this.#approvals);
      const active = new Map();
      for (const [groupId, old] of next) {
        if (!joined.has(groupId) && !old.leftAt) next.set(groupId, { ...old, leftAt: Math.floor(Date.now() / 1000) });
      }
      const candidates = [...joined].filter((groupId) => this.#eligible(groupId));
      if (candidates.length) {
        const system = knownSystem === undefined ? await this.client.call('get_group_system_msg', { count: 50 }, signal).catch(() => null) : knownSystem;
        for (const groupId of candidates) {
          const old = next.get(groupId);
          const approval = approvals.get(groupId);
          if (!old && !approval && !latestCheckedGroupInvite(system, groupId, Number.MAX_SAFE_INTEGER)) continue;
          const joinedAt = await this.#joinedAt(groupId, signal).catch(() => null);
          if (old && !old.leftAt && this.config.ownerIds.includes(old.ownerId)
            && (!joinedAt || old.joinedAt === joinedAt || (old.eventJoined && joinedAt <= old.joinedAt))) {
            if (joinedAt && old.eventJoined) next.set(groupId, { ...old, eventJoined: false, joinedAt });
            active.set(groupId, old.ownerId);
            continue;
          }
          if (!joinedAt) continue;
          const authorization = this.#verifiedInvite(system, groupId, joinedAt, old, approval);
          if (!authorization) continue;
          next.set(groupId, { groupId, joinedAt, ...authorization });
          approvals.delete(groupId);
          active.set(groupId, authorization.ownerId);
        }
      }
      if (approvals.size !== this.#approvals.size || next.size !== this.#records.size || [...next].some(([groupId, entry]) => entry !== this.#records.get(groupId))) {
        await this.#replace(next, signal, approvals);
      }
      checkSignal(signal);
      this.active.clear();
      for (const [groupId, ownerId] of active) this.active.set(groupId, ownerId);
    });
  }

  async observe(event, signal) {
    if (!this.enabled() || !isOwnMembershipNotice(event, this.config.selfId)) return;
    const groupId = String(event.group_id);
    const ownerId = String(event.operator_id);
    if (event.notice_type === 'group_increase' && !this.#eligible(groupId)) return;
    await this.#mutex.run(async () => {
      checkSignal(signal);
      await this.#load();
      const previous = this.#records.get(groupId);
      const occurredAt = Number(event.time);
      if (!validJoinTime(occurredAt)) return;
      const records = new Map(this.#records);
      if (event.notice_type === 'group_decrease') {
        if (!previous || occurredAt < previous.joinedAt) return;
        this.active.delete(groupId);
        records.set(groupId, { ...previous, leftAt: occurredAt });
        await this.#replace(records, signal);
        return;
      }
      if (!['invite', 'approve'].includes(event.sub_type)) return;
      if (Math.abs(Date.now() / 1000 - occurredAt) > 300 || (previous?.leftAt && occurredAt <= previous.leftAt)) return;
      let authorization;
      if (this.config.ownerIds.includes(ownerId)) authorization = { ownerId };
      else {
        const system = await this.client.call('get_group_system_msg', { count: 50 }, signal).catch(() => null);
        authorization = this.#verifiedInvite(system, groupId, occurredAt, previous, this.#approvals.get(groupId));
      }
      if (authorization) await this.#allowMembership(groupId, occurredAt, { ...authorization, eventJoined: true }, signal);
    });
  }

  authorizeFromPush(message, signal) {
    return this.#mutex.run(async () => {
      const groupId = message.peerId;
      if (!this.#eligible(groupId) || !this.config.ownerIds.includes(message.senderId) || this.active.has(groupId)) return;
      await this.#load();
      const observedAt = Number(message.time);
      if (!validJoinTime(observedAt) || Math.abs(Date.now() / 1000 - observedAt) > 300) return;
      const old = this.#records.get(groupId);
      if (old?.leftAt && observedAt <= old.leftAt) return;
      const system = await this.client.call('get_group_system_msg', { count: 50 }, signal).catch(() => null);
      const authorization = this.#verifiedInvite(system, groupId, observedAt, old, this.#approvals.get(groupId));
      if (authorization) await this.#allowMembership(groupId, observedAt, { ...authorization, eventJoined: true }, signal);
    });
  }

  flush() { return this.#mutex.run(() => {}); }
}
