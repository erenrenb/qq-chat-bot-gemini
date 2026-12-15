import { createHash } from 'node:crypto';

export function qzoneReviewCommand(text) {
  const input = String(text ?? '').trim().replace(/^(?:Gemini|哈基米)[，,：:\s]*/iu, '')
    .replace(/^(?:请|麻烦|你)\s*/u, '').replace(/[\s。！!？?]+$/u, '');
  if (/^(?:给我看看|让我看看|看看)?今天(?:你)?(?:想|准备)(?:发|发到空间)什么$|^(?:查看|看看|给我看看|预览)(?:一下)?(?:QQ)?空间(?:的)?草稿$/iu.test(input)) return 'preview';
  if (/^(?:换(?:一条|个)(?:QQ)?空间草稿|换一条(?:空间)?草稿|重做(?:这条|一条)空间草稿)$/iu.test(input)) return 'replace';
  // Questions about publishing must never trigger the write.
  if (/[？?]|吗\s*[。！!]*$/u.test(String(text ?? ''))) return null;
  if (/^(?:发布|发)(?:这条|刚才那条)(?:空间)?草稿(?:吧)?$|^把(?:这条|刚才那条)草稿发(?:到)?(?:QQ)?空间(?:吧)?$/iu.test(input)) return 'publish';
  return null;
}

export function draftImageDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function renderQzoneDraft(draft) {
  const source = /\nhttps:\/\/www\.bilibili\.com\/video\/BV[0-9A-Za-z]{10}\/$/u.test(draft.text)
    ? '出处是 B 站热门，链接在正文末尾。'
    : draft.text.startsWith('【猫咪小剧场】') ? '出处是哈基米原创小剧场。' : '出处是哈基米的原创角色内容。';
  const image = draft.imageDigest ? '配图是下方这张哈基米立绘。' : '这条草稿是纯文字。';
  return ['主人，这条空间草稿给你过目。', draft.text, `${source}${image}`,
    '满意就回「发布这条草稿」，想看别的就说「换一条空间草稿」。'].join('\n\n');
}
