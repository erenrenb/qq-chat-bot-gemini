import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const [cliPath, profilePath] = process.argv.slice(2);
const fromCli = createRequire(resolve(cliPath));
const source = dirname(fromCli.resolve('@deepseek-ai/dsh-llm/package.json'));
const scope = resolve(profilePath, 'node_modules', '@deepseek-ai');
const target = join(scope, 'dsh-llm');

mkdirSync(scope, { recursive: true });
try {
  symlinkSync(source, target, 'junction');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
if (realpathSync(target) !== realpathSync(source)) {
  throw new Error(`Expected ${target} to resolve to the DSH CLI's dsh-llm package`);
}
