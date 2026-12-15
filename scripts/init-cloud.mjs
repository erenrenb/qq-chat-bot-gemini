/**
 * Cloud bootstrap script:
 * - Generates persistent internal tokens for OneBot HTTP API & event callback
 * - Pre-configures NapCat WebUI (0.0.0.0:6099) and OneBot11 (127.0.0.1:3000 <-> 127.0.0.1:5701)
 * - Initializes /data/dsh-home with Hakimi's multi-model Gemini config & persona without
 *   overwriting user's future persona/memory edits on restart
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, lstatSync, unlinkSync, symlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const DATA_DIR = process.env.HAKIMI_DATA_DIR || '/data';
const APP_DIR = process.env.HAKIMI_APP_DIR || '/opt/hakimi';
const DSH_HOME = join(DATA_DIR, 'dsh-home');
const NAPCAT_CFG_DIR = process.env.HAKIMI_NAPCAT_CONFIG_DIR || '/app/napcat/config';
const SECRETS_PATH = join(DATA_DIR, '.hakimi-secrets.json');

function loadJson(path, fallback = {}) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function saveJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}

// 1. Load or generate persistent internal tokens
const selfId = String(process.env.QQ_SELF_ID || '').trim();
const ownerIds = String(process.env.QQ_OWNER_ID || '').trim().split(/[\s,，]+/);
if (!/^\d{5,15}$/.test(selfId) || !ownerIds.every((id) => /^\d{5,15}$/.test(id)) || ownerIds.includes(selfId)) {
  throw new Error('Set QQ_SELF_ID and QQ_OWNER_ID to the correct, distinct QQ accounts');
}
if (!process.env.GEMINI_API_KEY?.trim() || /your-gemini/i.test(process.env.GEMINI_API_KEY)) {
  throw new Error('Set GEMINI_API_KEY in the server .env');
}
const openaiImageKey = (process.env.OPENAI_IMAGE_API_KEY || '').trim();
const openaiImageBase = (process.env.OPENAI_IMAGE_BASE_URL || '').trim();
const openaiImageModel = (process.env.OPENAI_IMAGE_MODEL || '').trim() || 'gpt-image-1';
if (openaiImageKey && (!openaiImageBase || /[\r\n]/.test(openaiImageKey + openaiImageBase + openaiImageModel))) {
  throw new Error('Set OPENAI_IMAGE_BASE_URL and keep the GPT image settings on single lines');
}
const minimaxKey = (process.env.MINIMAX_API_KEY || '').trim();
const minimaxRegion = (process.env.MINIMAX_API_REGION || '').trim().toLowerCase() || 'cn';
if (!['cn', 'intl'].includes(minimaxRegion)) throw new Error('Set MINIMAX_API_REGION to cn or intl');
if (/[\r\n]/.test(minimaxKey)) throw new Error('Set MINIMAX_API_KEY to a single line');
const siliconflowKey = (process.env.SILICONFLOW_API_KEY || '').trim();
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
const secrets = loadJson(SECRETS_PATH, {});
const onebotToken = (process.env.ONEBOT_TOKEN || secrets.onebotToken || randomBytes(24).toString('hex')).trim();
const eventsSecret = (process.env.EVENTS_SECRET || secrets.eventsSecret || randomBytes(24).toString('hex')).trim();
const webuiToken = (process.env.NAPCAT_WEBUI_TOKEN || secrets.webuiToken || randomBytes(12).toString('hex')).trim();

saveJson(SECRETS_PATH, { onebotToken, eventsSecret, webuiToken });

// 2. Listen inside the container. Compose publishes the panel only on host loopback.
mkdirSync(NAPCAT_CFG_DIR, { recursive: true });
const webuiPath = join(NAPCAT_CFG_DIR, 'webui.json');
const prevWebui = loadJson(webuiPath, {});
saveJson(webuiPath, {
  ...prevWebui,
  host: process.env.HAKIMI_NAPCAT_WEBUI_HOST || '0.0.0.0',
  port: 6099,
  token: webuiToken,
  loginRate: 10,
  autoLoginAccount: selfId,
  disableWebUI: process.env.HAKIMI_NAPCAT_WEBUI_DISABLED === '1',
  enableXForwardedFor: false,
});

// 3. Write NapCat OneBot11 config (both per-account and default fallback so API always starts on 127.0.0.1:3000)
function buildOneBotConfig(prev = {}) {
  const network = prev.network ?? {};
  const httpServers = (Array.isArray(network.httpServers) ? network.httpServers : [])
    .filter((s) => s?.name !== 'dsh-qq-api');
  httpServers.push({
    name: 'dsh-qq-api',
    enable: true,
    host: '127.0.0.1',
    port: 3000,
    enableCors: false,
    enableWebsocket: false,
    messagePostFormat: 'array',
    token: onebotToken,
    debug: false,
  });

  const httpClients = (Array.isArray(network.httpClients) ? network.httpClients : [])
    .filter((c) => c?.name !== 'dsh-qq-events');
  httpClients.push({
    name: 'dsh-qq-events',
    enable: true,
    url: 'http://127.0.0.1:5701/onebot',
    messagePostFormat: 'array',
    reportSelfMessage: false,
    token: eventsSecret,
    debug: false,
  });

  return {
    ...prev,
    network: {
      httpServers,
      httpSseServers: Array.isArray(network.httpSseServers) ? network.httpSseServers : [],
      httpClients,
      websocketServers: Array.isArray(network.websocketServers) ? network.websocketServers : [],
      websocketClients: Array.isArray(network.websocketClients) ? network.websocketClients : [],
      plugins: Array.isArray(network.plugins) ? network.plugins : [],
    },
    musicSignUrl: prev.musicSignUrl ?? '',
    enableLocalFile2Url: false,
    parseMultMsg: false,
  };
}

for (const fileName of ['onebot11.json', ...(selfId ? [`onebot11_${selfId}.json`] : [])]) {
  const p = join(NAPCAT_CFG_DIR, fileName);
  saveJson(p, buildOneBotConfig(loadJson(p, {})));
}

// 4. Prepare DSH profile directory & symlink image-bundled node_modules (always gets latest patches!)
const webProfileDir = join(DSH_HOME, 'profiles', 'web');
mkdirSync(webProfileDir, { recursive: true });
const templatesDir = join(APP_DIR, 'templates');
copyFileSync(join(templatesDir, 'package.json'), join(webProfileDir, 'package.json'));
copyFileSync(join(templatesDir, 'cordis.patch.yml'), join(webProfileDir, 'cordis.patch.yml'));
const douyinPackage = 'dsh-douyin-life.tgz';
if (existsSync(join(templatesDir, douyinPackage))) {
  copyFileSync(join(templatesDir, douyinPackage), join(webProfileDir, douyinPackage));
}
const headlessDir = join(DSH_HOME, 'profiles', 'headless');
mkdirSync(headlessDir, { recursive: true });
const headlessManifest = join(headlessDir, 'package.json');
const headlessPatch = join(headlessDir, 'cordis.patch.yml');
if (!existsSync(headlessManifest)) saveJson(headlessManifest, {
  name: 'dsh-profile-headless', private: true, dependencies: {},
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'] } },
});
if (!existsSync(headlessPatch)) {
  const providerPatch = readFileSync(join(templatesDir, 'cordis.patch.yml'), 'utf8').split(/^- id: qq-access\s*$/m)[0];
  writeFileSync(headlessPatch, providerPatch, { mode: 0o600 });
}

const nmLink = join(webProfileDir, 'node_modules');
try {
  const st = lstatSync(nmLink);
  if (!st.isSymbolicLink()) throw new Error('Unexpected existing DSH profile node_modules directory');
  unlinkSync(nmLink);
} catch (error) { if (error.code !== 'ENOENT') throw error; }
symlinkSync(join(APP_DIR, 'dsh-profile', 'node_modules'), nmLink, process.platform === 'win32' ? 'junction' : 'dir');

// 5. Write /data/dsh-home/.env from container environment variables (never baked into image)
const envLines = [
  `GEMINI_API_KEY=${(process.env.GEMINI_API_KEY || '').trim()}`,
  `OPENAI_IMAGE_API_KEY=${openaiImageKey}`,
  `OPENAI_IMAGE_BASE_URL=${openaiImageBase}`,
  `OPENAI_IMAGE_MODEL=${openaiImageModel}`,
  `MINIMAX_API_KEY=${minimaxKey}`,
  `MINIMAX_API_REGION=${minimaxRegion}`,
  `SILICONFLOW_API_KEY=${siliconflowKey}`,
];
if (process.env.HTTPS_PROXY) envLines.push(`HTTPS_PROXY=${process.env.HTTPS_PROXY.trim()}`);
if (process.env.HTTP_PROXY) envLines.push(`HTTP_PROXY=${process.env.HTTP_PROXY.trim()}`);
if (process.env.NO_PROXY) envLines.push(`NO_PROXY=${process.env.NO_PROXY.trim()}`);
writeFileSync(join(DSH_HOME, '.env'), envLines.join('\n') + '\n', { mode: 0o600 });

// 6. Initialize or sync qq-access/config.json (preserving existing user persona/memory customizations!)
const qqDir = join(DSH_HOME, 'qq-access');
mkdirSync(join(qqDir, 'data'), { recursive: true });
const qqCfgPath = join(qqDir, 'config.json');
const bilibiliCache = 'bilibili-public-topics.json';
const bilibiliSeed = loadJson(join(templatesDir, bilibiliCache), null);
const bilibiliState = join(qqDir, 'data', bilibiliCache);
if (bilibiliSeed && !existsSync(bilibiliState)) saveJson(bilibiliState, bilibiliSeed);

const douyinSeed = loadJson(join(templatesDir, 'douyin-public-picks.json'), null);
const douyinDir = join(DSH_HOME, 'douyin-duty');
const douyinConfig = join(douyinDir, 'config.json');
if (!existsSync(douyinConfig)) {
  mkdirSync(douyinDir, { recursive: true, mode: 0o700 });
  saveJson(douyinConfig, {
    ...loadJson(join(templatesDir, 'douyin-config.json'), {}),
    pythonPath: process.env.HAKIMI_PYTHON || '/opt/hakimi-venv/bin/python',
    dshBin: process.env.HAKIMI_DSH_CLI || '/usr/local/lib/node_modules/@deepseek-ai/dsh/lib/bin.js',
  });
}
const douyinLedger = join(douyinDir, 'ledger.json');
if (douyinSeed && !existsSync(douyinLedger)) {
  mkdirSync(douyinDir, { recursive: true, mode: 0o700 });
  saveJson(douyinLedger, douyinSeed);
}

const portraitDir = join(qqDir, 'data', 'gemini-character');
const portrait = join(portraitDir, 'portrait.png');
if (!existsSync(portrait) && existsSync(join(templatesDir, 'portrait.png'))) {
  mkdirSync(portraitDir, { recursive: true });
  copyFileSync(join(templatesDir, 'portrait.png'), portrait);
}
const reactionTemplates = join(templatesDir, 'reactions-v1');
if (existsSync(reactionTemplates)) {
  const reactions = join(portraitDir, 'reactions-v1');
  mkdirSync(reactions, { recursive: true });
  for (const file of readdirSync(reactionTemplates, { withFileTypes: true })) {
    const destination = join(reactions, file.name);
    if (file.isFile() && file.name.endsWith('.png') && !existsSync(destination)) {
      copyFileSync(join(reactionTemplates, file.name), destination);
    }
  }
}

const admissionsPath = join(qqDir, 'data', 'owner-invited-groups.json');
const seedAdmissions = loadJson(join(templatesDir, 'owner-invited-groups.json'), null);
if (seedAdmissions?.version === 1 && !existsSync(admissionsPath)) {
  const groups = seedAdmissions.groups.filter((entry) => ownerIds.includes(entry.ownerId));
  if (groups.length) saveJson(admissionsPath, { version: 1, groups, approvals: [] });
}
const templateCfg = loadJson(join(templatesDir, 'qq-access-config.json'), {});
const existingCfg = existsSync(qqCfgPath) ? loadJson(qqCfgPath, {}) : null;
const image = { ...templateCfg.image, ...existingCfg?.image };
if (openaiImageKey) {
  Object.assign(image, { provider: 'openai', model: openaiImageModel, enabled: true });
} else if (minimaxKey) {
  if (image.provider !== 'minimax' || !image.model) image.model = 'image-01';
  image.provider = 'minimax';
  image.enabled = true;
} else if (siliconflowKey && (!image.provider || ['auto', 'openai', 'minimax', 'siliconflow'].includes(image.provider))) {
  if (!['auto', 'siliconflow'].includes(image.provider) || !image.model) image.model = 'Kwai-Kolors/Kolors';
  image.provider = 'siliconflow';
  image.enabled = true;
} else if (['auto', 'openai', 'minimax', 'siliconflow'].includes(image.provider)) {
  image.enabled = false;
}

const mergedCfg = existingCfg
  ? {
      ...templateCfg,
      ...existingCfg,
      selfId: selfId || existingCfg.selfId || templateCfg.selfId,
      ownerIds: ownerIds.length ? ownerIds : (existingCfg.ownerIds || templateCfg.ownerIds),
      onebot: {
        ...(templateCfg.onebot || {}),
        ...(existingCfg.onebot || {}),
        apiUrl: 'http://127.0.0.1:3000',
        token: onebotToken,
      },
      events: {
        ...(templateCfg.events || {}),
        ...(existingCfg.events || {}),
        port: 5701,
        secret: eventsSecret,
      },
      napcat: {
        ...(templateCfg.napcat || {}),
        ...(existingCfg.napcat || {}),
        mode: 'external',
        autoInstall: false,
        autoOpenLogin: false,
        webuiPort: 6099,
        webuiToken,
      },
      image,
      loginPending: false,
    }
  : {
      ...templateCfg,
      selfId,
      ownerIds,
      onebot: { ...(templateCfg.onebot || {}), apiUrl: 'http://127.0.0.1:3000', token: onebotToken },
      events: { ...(templateCfg.events || {}), port: 5701, secret: eventsSecret },
      napcat: {
        ...(templateCfg.napcat || {}),
        mode: 'external',
        autoInstall: false,
        autoOpenLogin: false,
        webuiPort: 6099,
        webuiToken,
      },
      image,
      loginPending: false,
    };

saveJson(qqCfgPath, mergedCfg);

console.log('[hakimi-init] QQ and Gemini configuration initialized.');
