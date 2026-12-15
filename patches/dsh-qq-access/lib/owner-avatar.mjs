const canonicalAvatarCommand = /^(?:哈基米|Gemini)[，,、：:\s]*/i;

export function requestsCanonicalAvatar(text) {
  const command = String(text ?? '').trim().replace(canonicalAvatarCommand, '')
    .replace(/^(?:请|帮我)(?:帮我)?/, '').replace(/[！!。\s]+$/g, '');
  return /^(?:(?:把|用)(?:你(?:自己)?的(?:默认)?(?:立绘|形象(?:图)?)|(?:刚才|刚发的)?(?:这|那)?(?:一)?张(?:图|立绘|形象图)?)(?:来|去)?)?(?:换成|换作|设为|设置成|设置为|当(?:作)?|做)(?:你(?:自己)?的|你的)?(?:QQ\s*)?头像$/i.test(command)
    || /^(?:换|设置)(?:一下)?(?:你的|你自己的)(?:QQ\s*)?头像$/i.test(command);
}

export function avatarResultText(status) {
  if (status === 'sent') return '主人，已经把这张 Gemini 立绘换成我的 QQ 头像了';
  if (status === 'failed') return 'QQ 拒绝了这次换头像，头像没有确认更新';
  return 'QQ 还没确认头像是否更新，等资料页刷新后再看一眼';
}
