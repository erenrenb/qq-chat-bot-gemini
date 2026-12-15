import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const plugin = join(root, 'plugins', 'dsh-douyin-life');
const manifest = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'));
const staging = mkdtempSync(join(tmpdir(), 'gemini-qq-release-'));
const packageDir = join(staging, 'package');
const bundleName = 'dsh-douyin-life.tgz';
const makeNative = process.argv.includes('--native');

try {
  mkdirSync(packageDir);
  for (const entry of ['package.json', ...manifest.files]) {
    const target = join(packageDir, entry);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(plugin, entry), target, { recursive: true });
  }
  const pluginArchive = join(staging, bundleName);
  execFileSync('tar', ['-czf', pluginArchive, '-C', staging, 'package'], { stdio: 'inherit' });
  const templateArchive = join(root, 'templates', bundleName);
  cpSync(pluginArchive, templateArchive);
  console.log(templateArchive);

  if (makeNative) {
    const payload = join(staging, 'qq-native-payload.tgz');
    execFileSync('tar', ['-czf', payload, '-C', root, 'native', 'scripts', 'templates', 'patches', '.env.example'], { stdio: 'inherit' });
    const launcher = readFileSync(join(root, 'native', 'extract.sh'), 'utf8').replace(/\r\n/g, '\n');
    const dist = join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    const target = join(dist, 'qq-linux.run');
    const temporary = join(dist, `qq-linux.run.tmp-${process.pid}`);
    writeFileSync(temporary, Buffer.concat([Buffer.from(launcher), readFileSync(payload)]), { mode: 0o755 });
    renameSync(temporary, target);
    console.log(target);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
