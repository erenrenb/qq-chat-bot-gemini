import { readFile } from 'node:fs/promises';

try {
  const { onebotToken } = JSON.parse(await readFile('/data/.hakimi-secrets.json', 'utf8'));
  const [qq, dsh] = await Promise.all([
    fetch('http://127.0.0.1:3000/get_status', {
      method: 'POST', headers: { Authorization: `Bearer ${onebotToken}`, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(3500),
    }),
    fetch('http://127.0.0.1:3090/dsh-qq/api/state', { signal: AbortSignal.timeout(3500) }),
  ]);
  const [status, runtime] = await Promise.all([qq.json(), dsh.json()]);
  if (!qq.ok || !dsh.ok || status.data?.online !== true || runtime.connected !== true || runtime.runtimeReady !== true) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
