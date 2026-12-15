import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';

const IMAGE_LIMIT = 8 * 1024 * 1024;
const VIDEO_LIMIT = 30 * 1024 * 1024;
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const windowsDeviceName = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

function mediaKind(name) {
  if (typeof name !== 'string'
    || name.length === 0
    || name.length > 180
    || name !== name.trim()
    || /[\\/:*?"<>|\x00-\x1f\x7f]/u.test(name)
    || windowsDeviceName.test(name)) return '';
  const ext = extname(name).toLowerCase();
  if (ext === '.mp4') return 'video';
  return imageExtensions.has(ext) ? 'image' : '';
}

async function statIfPresent(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function groupFolder(dataDir, groupId) {
  if (!/^[1-9]\d{4,11}$/u.test(String(groupId))) throw new Error('群号无效');
  const configuredRoot = resolve(dataDir);
  const rootStat = await statIfPresent(configuredRoot);
  if (!rootStat) return null;
  let folder = await realpath(configuredRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || relative(configuredRoot, folder) !== '') {
    throw new Error('群媒体的存储根目录必须是普通目录');
  }
  for (const part of ['group-media', String(groupId)]) {
    const expected = join(folder, part);
    const stat = await statIfPresent(expected);
    if (!stat) return null;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('群媒体目录必须是普通目录');
    folder = await realpath(expected);
    if (relative(expected, folder) !== '') throw new Error('群媒体目录不能通过链接访问');
  }
  return folder;
}

async function describeMedia(folder, name) {
  const kind = mediaKind(name);
  if (!kind) return null;
  const path = join(folder, name);
  const info = await statIfPresent(path);
  const maxBytes = kind === 'video' ? VIDEO_LIMIT : IMAGE_LIMIT;
  if (!info?.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size === 0 || info.size > maxBytes) return null;
  const resolved = await realpath(path);
  if (relative(path, resolved) !== '') return null;
  const file = await open(resolved, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (!matchesSignature(header.subarray(0, bytesRead), name)) return null;
  } finally {
    await file.close();
  }
  return { name, kind, bytes: info.size, path: resolved };
}

export async function listGroupMedia(dataDir, groupId) {
  const folder = await groupFolder(dataDir, groupId);
  if (!folder) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  const media = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
    if (!entry.isFile()) continue;
    const asset = await describeMedia(folder, entry.name);
    if (asset) media.push({ file_name: asset.name, kind: asset.kind, bytes: asset.bytes });
    if (media.length >= 60) break;
  }
  return media;
}

function matchesSignature(header, name) {
  switch (extname(name).toLowerCase()) {
    case '.mp4': return header.subarray(4, 8).toString('ascii') === 'ftyp';
    case '.jpg':
    case '.jpeg': return header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case '.png': return header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case '.gif': return ['GIF87a', 'GIF89a'].includes(header.subarray(0, 6).toString('ascii'));
    case '.webp': return header.subarray(0, 4).toString('ascii') === 'RIFF' && header.subarray(8, 12).toString('ascii') === 'WEBP';
    default: return false;
  }
}

export async function getGroupMedia(dataDir, groupId, name) {
  const errorMessage = '请从当前群媒体库选择一个文件名';
  if (!mediaKind(name)) throw new Error(errorMessage);
  const folder = await groupFolder(dataDir, groupId);
  if (!folder) throw new Error('当前群媒体库为空');
  const entries = await readdir(folder, { withFileTypes: true });
  if (!entries.some(entry => entry.isFile() && entry.name === name)) throw new Error(errorMessage);
  const asset = await describeMedia(folder, name);
  if (!asset) throw new Error('文件不可发送，请检查类型、内容、链接或大小');
  return asset;
}
