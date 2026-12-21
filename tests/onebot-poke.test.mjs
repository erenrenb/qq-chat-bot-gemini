import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizePoke } from '../patches/dsh-qq-access/lib/onebot.mjs';

const SELF = '1000000001';
const USER_A = '2000000002';
const USER_B = '1111111111';
const GROUP_ID = '3000000003';

test('normalizePoke 识别标准 OneBot v11 私聊 notify/poke 拍一拍事件', () => {
  const msg = normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'poke',
    self_id: SELF,
    user_id: USER_A,
    target_id: SELF,
    time: 1700000000,
  }, SELF);

  assert.ok(msg);
  assert.equal(msg.kind, 'private');
  assert.equal(msg.peerId, USER_A);
  assert.equal(msg.senderId, USER_A);
  assert.equal(msg.mentioned, true);
  assert.equal(msg.isPoke, true);
  assert.match(msg.messageId, /^poke:/);
});

test('normalizePoke 识别标准 OneBot v11 群聊 notify/poke 并过滤拍他人与自拍', () => {
  const grp = normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'poke',
    self_id: SELF,
    user_id: USER_A,
    group_id: GROUP_ID,
    target_id: SELF,
  }, SELF);

  assert.ok(grp);
  assert.equal(grp.kind, 'group');
  assert.equal(grp.peerId, GROUP_ID);
  assert.equal(grp.senderId, USER_A);

  assert.equal(normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'poke',
    self_id: SELF,
    user_id: USER_A,
    group_id: GROUP_ID,
    target_id: USER_B,
  }, SELF), null);

  assert.equal(normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'poke',
    self_id: SELF,
    user_id: SELF,
    group_id: GROUP_ID,
    target_id: SELF,
  }, SELF), null);
});

test('normalizePoke 兼容旧式 notice_type=poke 并拒绝其它 notify 子类型', () => {
  const legacy = normalizePoke({
    post_type: 'notice',
    notice_type: 'poke',
    self_id: SELF,
    user_id: USER_A,
  }, SELF);
  assert.ok(legacy);
  assert.equal(legacy.kind, 'private');

  assert.equal(normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'lucky_king',
    self_id: SELF,
    user_id: USER_A,
    group_id: GROUP_ID,
    target_id: SELF,
  }, SELF), null);

  assert.equal(normalizePoke({
    post_type: 'notice',
    notice_type: 'notify',
    self_id: SELF,
    user_id: USER_A,
  }, SELF), null);
});
