/**
 * Cloud process supervisor:
 * 1. Launches NapCat (base image entrypoint) so WebUI on :6099 is immediately available for QR login.
 * 2. Polls OneBot HTTP API (127.0.0.1:3000/get_login_info) until QQ is logged in.
 * 3. Waits for the intended account before allowing automated QQ replies.
 * 4. Launches DSH (dsh --profile web --port 3090 --no-open) and auto-restarts it if it exits.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const DATA_DIR = process.env.HAKIMI_DATA_DIR || '/data';
const SECRETS = JSON.parse(readFileSync(`${DATA_DIR}/.hakimi-secrets.json`, 'utf8'));
const QQ_CFG_PATH = `${DATA_DIR}/dsh-home/qq-access/config.json`;
const SELF_ID = JSON.parse(readFileSync(QQ_CFG_PATH, 'utf8')).selfId;

let napcatProc = null;
let dshProc = null;
let shuttingDown = false;

function findNapcatEntrypoint() {
  if (process.env.HAKIMI_NAPCAT_ENTRYPOINT) return process.env.HAKIMI_NAPCAT_ENTRYPOINT;
  for (const p of ['/app/entrypoint.sh', '/entrypoint.sh', '/usr/src/app/entrypoint.sh']) {
    if (existsSync(p)) return p;
  }
  return '/app/entrypoint.sh';
}

function startNapcat() {
  const entry = findNapcatEntrypoint();
  console.log(`[hakimi-supervisor] Starting NapCat via ${entry} ...`);
  const env = {
    ...process.env,
    ACCOUNT: SELF_ID,
    NAPCAT_UID: '0',
    NAPCAT_GID: '0',
  };
  napcatProc = spawn('/bin/bash', [entry], { stdio: 'inherit', cwd: process.env.HAKIMI_NAPCAT_CWD || '/app', env });
  napcatProc.on('error', (error) => {
    console.error('[hakimi-supervisor] NapCat could not start:', error.message);
    shutdown(1);
  });
  napcatProc.on('exit', (code, signal) => {
    console.error(`[hakimi-supervisor] NapCat exited (code=${code}, signal=${signal})`);
    if (!shuttingDown) {
      // Exit supervisor so Kubernetes / ClawCloud Run cleanly restarts the container
      shutdown(code || 1);
    }
  });
}

async function queryLoggedInUin() {
  try {
    const res = await fetch('http://127.0.0.1:3000/get_login_info', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SECRETS.onebotToken}`,
      },
      body: '{}',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return '';
    const json = await res.json();
    const uid = String(json?.data?.user_id ?? '').trim();
    return /^\d{5,15}$/.test(uid) ? uid : '';
  } catch {
    return '';
  }
}

function startDsh() {
  if (shuttingDown) return;
  console.log('[hakimi-supervisor] Launching DSH (Hakimi Gemini Agent) ...');
  const env = {
    ...process.env,
    ...parseEnv(readFileSync(`${DATA_DIR}/dsh-home/.env`, 'utf8')),
    DSH_HOME: `${DATA_DIR}/dsh-home`,
    DSH_QQ_CONFIG: QQ_CFG_PATH,
    DSH_DOUYIN_HOME: `${DATA_DIR}/dsh-home/douyin-duty`,
    PLAYWRIGHT_BROWSERS_PATH: `${process.env.HAKIMI_APP_DIR || '/opt/hakimi'}/playwright`,
    HAKIMI_PYTHON: process.env.HAKIMI_PYTHON || '/opt/hakimi-venv/bin/python',
    NODE_USE_ENV_PROXY: '1',
    NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=384',
  };
  dshProc = spawn('xvfb-run', ['-a', 'dsh', '--profile', 'web', '--host', '127.0.0.1', '--port', '3090', '--no-open'], {
    stdio: 'inherit',
    cwd: DATA_DIR,
    env,
    detached: true,
  });
  dshProc.on('error', (error) => {
    console.error('[hakimi-supervisor] DSH could not start:', error.message);
    shutdown(1);
  });
  dshProc.on('exit', (code, signal) => {
    dshProc = null;
    if (shuttingDown) return;
    console.warn(`[hakimi-supervisor] DSH exited (code=${code}, signal=${signal}); restarting in 5s...`);
    setTimeout(() => {
      if (!shuttingDown) waitAndStartDsh();
    }, 5000);
  });
}

async function waitAndStartDsh() {
  let warned = false;
  let warnedMismatch = false;
  while (!shuttingDown) {
    const uid = await queryLoggedInUin();
    if (uid === SELF_ID) {
      console.log('[hakimi-supervisor] Bot QQ logged in. Starting Gemini assistant.');
      startDsh();
      return;
    }
    if (uid && !warnedMismatch) {
      console.warn('[hakimi-supervisor] An unexpected QQ was scanned. Log in with the configured bot account.');
      warnedMismatch = true;
    }
    if (!warned) {
      console.log('------------------------------------------------------------');
      console.log('[hakimi-supervisor] Waiting for QQ login...');
      if (process.env.HAKIMI_NAPCAT_WEBUI_DISABLED === '1') {
        console.log('[hakimi-supervisor] Scan the QQ QR code in the NapCat logs.');
      } else {
        console.log('[hakimi-supervisor] Open NapCat WebUI on port 6099 (/webui),');
        console.log('[hakimi-supervisor] enter your NAPCAT_WEBUI_TOKEN and scan the QQ QR code.');
      }
      console.log('------------------------------------------------------------');
      warned = true;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('[hakimi-supervisor] Shutting down cleanly...');
  try { if (dshProc?.pid) process.kill(-dshProc.pid, 'SIGTERM'); } catch {}
  try { napcatProc?.kill('SIGTERM'); } catch {}
  setTimeout(() => process.exit(exitCode), 2500).unref();
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

startNapcat();
waitAndStartDsh();
