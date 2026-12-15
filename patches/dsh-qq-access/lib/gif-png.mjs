import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PY_SCRIPT = `
import io, sys
from PIL import Image
raw = sys.stdin.buffer.read()
im = Image.open(io.BytesIO(raw))
im.seek(0)
if im.mode not in ('RGB', 'RGBA'):
    im = im.convert('RGBA')
if max(im.size) > 768:
    im.thumbnail((768, 768))
out = io.BytesIO()
im.save(out, format='PNG', optimize=True)
sys.stdout.buffer.write(out.getvalue())
`.trim();

function findPython() {
  const candidates = [
    process.env.HAKIMI_PYTHON || '',
    process.platform === 'win32'
      ? (process.env.DSH_DOUYIN_HOME ? join(process.env.DSH_DOUYIN_HOME, '.venv', 'Scripts', 'python.exe') : '')
      : (process.env.DSH_DOUYIN_HOME ? join(process.env.DSH_DOUYIN_HOME, '.venv', 'bin', 'python') : ''),
    '/opt/hakimi-venv/bin/python',
    process.platform === 'win32' ? 'python' : 'python3',
    'python',
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === 'python' || p === 'python3' || existsSync(p)) return p;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

/**
 * Convert GIF bytes (first frame) to PNG bytes so vision models like Gemini
 * (which only accept PNG/JPEG/WebP inline) can see animated stickers clearly.
 * Non-GIF images pass through untouched.
 */
export async function normalizeImageForVision(bytes, mediaType) {
  if (!bytes || mediaType !== 'image/gif') {
    return { bytes, mediaType };
  }
  const py = findPython();
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return new Promise((resolve) => {
    const child = execFile(
      py,
      ['-c', PY_SCRIPT],
      { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024, timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout || stdout.length < 64) {
          resolve({ bytes: input, mediaType });
          return;
        }
        resolve({ bytes: stdout, mediaType: 'image/png' });
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
