export function pendingGroupInvitations(systemMessages, selfId) {
  const requests = systemMessages?.invited_requests ?? systemMessages?.InvitedRequest;
  if (!Array.isArray(requests)) throw new Error('QQ 未返回可读取的群邀请列表');
  return requests.flatMap((row) => {
    const groupId = String(row?.group_id ?? '');
    const inviter = String(row?.invitor_uin ?? '');
    const actor = String(row?.actor ?? '');
    const flag = row?.request_id;
    const usableFlag = typeof flag === 'number' ? Number.isSafeInteger(flag) && flag > 0 : /^[1-9]\d{0,29}$/.test(flag ?? '');
    if (row?.checked !== false || !/^[1-9]\d{4,11}$/.test(groupId)) return [];
    // NapCat can put our account in user1 and the inviter in user2.
    const inviterId = inviter === selfId ? actor : inviter;
    return [{ groupId, inviterId, name: String(row.group_name ?? '').replace(/https?:\/\/\S+/gi, '').replace(/\[/g, '［')
      .replace(/\s/g, ' ').trim().slice(0, 80), flag: usableFlag ? String(flag) : '' }];
  });
}

export function groupInviteCommand(text) {
  const input = String(text ?? '').trim().replace(/[！!。\s]+$/g, '');
  if (/^(?:帮我)?(?:查看|看一下|查一下|查|看看)(?:待处理的)?(?:加群邀请|群邀请|进群邀请)$/.test(input)) return { action: 'list' };
  const match = /^(?:请|帮我)?(?:同意|接受)(?:我邀请你(?:的)?|我发给你的|我的|这条)?(?:加群请求|加群邀请|群邀请|进群邀请|入群邀请)(?:[，,：:\s]*(?:群号[：:\s]*)?([1-9]\d{4,11}))?$/.exec(input);
  if (match) return { action: 'approve', groupId: match[1] ?? '' };
  return null;
}

export function groupInviteReply(result) {
  if (result.status === 'joined') return `主人，已经加入「${result.name || result.groupId}」（${result.groupId}）${result.replyEnabled ? '，群聊回复已开启。' : '。'}`;
  if (result.status === 'accepted') return `主人，已同意「${result.name || result.groupId}」的邀请，QQ 确认入群后会按群聊设置自动启用。`;
  if (result.status === 'unsafe_flag') return '主人，找到了邀请，但 QQ 返回的请求编号有问题，请重新发一次邀请';
  if (!result.invites?.length) return '主人，QQ 目前没有待你同意的群邀请。';
  const groups = result.invites.map(({ groupId, name, inviterId }) => `${name || '群聊'}（${groupId}）${/^[1-9]\d{4,11}$/u.test(inviterId) ? `，邀请人 ${inviterId}` : ''}`).join('\n');
  const heading = result.status === 'ambiguous' ? '主人，有多条邀请，请说「同意加群邀请」加上群号。' : '主人，这些邀请在等你同意。';
  return `${heading}\n${groups}`;
}
