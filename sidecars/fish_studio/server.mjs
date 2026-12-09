#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CACHE_DIR,
  CONFIG_PATH,
  DEFAULT_CONFIG,
  LAST_PLAY_PATH,
  deleteSavedVoice,
  ensureDataDirs,
  maskApiKey,
  pruneCache,
  readConfig,
  readJsonSafe,
  rememberSavedVoice,
  renameSavedVoice,
  writeConfig,
  writeJsonSafe,
} from '../../core/config.mjs';
import { resolveProxyUrl, searchFishVoices, synthesizeFishSpeech } from '../../core/fish-client.mjs';
import { playAudioFile, stopActivePlayback } from '../../core/player.mjs';
import { cleanMarkdownForSpeech } from '../../core/text-cleaner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(__dirname, 'web');
const INDEX_HTML_PATH = path.join(WEB_DIR, 'index.html');

const PORT = parseInt(
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || '18799',
  10,
);
const TOKEN = (
  process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN
  || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN
  || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN
  || ''
).trim();

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function isAllowedLocalOrigin(req) {
  const origin = String(req.headers?.origin || '').trim();
  if (!origin) return true;
  if (origin === 'null') return false;
  try {
    const u = new URL(origin);
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

function safeTokenEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function checkAuth(req, url) {
  if (!isAllowedLocalOrigin(req)) return false;
  if (!TOKEN) {
    const method = String(req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      const xrw = String(req.headers['x-requested-with'] || '').trim();
      if (!ct.includes('application/json') && !xrw) return false;
    }
    return true;
  }
  const hdr = req.headers['x-codeium-sidecar-token'] || req.headers['x-sidecar-token'];
  const q = url.searchParams.get('token');
  return safeTokenEqual(hdr, TOKEN) || safeTokenEqual(q, TOKEN);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        req.resume();
        const err = new Error('请求体过大');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error('JSON 格式无效');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function buildState() {
  const cfg = readConfig();
  const proxyInfo = resolveProxyUrl(cfg.proxy);
  const lastPlay = readJsonSafe(LAST_PLAY_PATH, null);
  const { apiKey, ...safeCfg } = cfg;
  return {
    configPath: CONFIG_PATH,
    defaultBaseUrl: DEFAULT_CONFIG.baseUrl,
    defaultModel: DEFAULT_CONFIG.model,
    config: {
      ...safeCfg,
      apiKeyMasked: maskApiKey(apiKey),
      hasApiKey: Boolean(apiKey),
    },
    resolvedProxy: proxyInfo,
    lastPlay,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname;

  if (pathname === '/health' || pathname === '/healthz') {
    sendJson(res, 200, { ok: true, service: 'agy-fish-voice' });
    return;
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    try {
      const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Failed to load UI: ${err?.message || err}`);
    }
    return;
  }

  if (pathname.startsWith('/api/')) {
    if (!checkAuth(req, url)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        const allowed = [
          'enabled',
          'baseUrl',
          'apiKey',
          'model',
          'referenceId',
          'voiceName',
          'speed',
          'volume',
          'maxChars',
          'skipCodeBlocks',
          'interruptPrevious',
          'proxy',
        ];
        const patch = {};
        for (const key of allowed) {
          if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
            patch[key] = body[key];
          }
        }
        // 空 baseUrl 时恢复默认官方地址
        if (Object.prototype.hasOwnProperty.call(patch, 'baseUrl') && !String(patch.baseUrl || '').trim()) {
          patch.baseUrl = DEFAULT_CONFIG.baseUrl;
        }
        writeConfig(patch);
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/voices/save') {
        const body = await readJsonBody(req);
        const id = String(body.id || body.referenceId || '').trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: '音色 ID 不能为空' });
          return;
        }
        rememberSavedVoice(id, {
          name: String(body.name || '').trim(),
          incrementUse: false,
          select: Boolean(body.select),
        });
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/voices/rename') {
        const body = await readJsonBody(req);
        const id = String(body.id || '').trim();
        const name = String(body.name || '').trim();
        if (!id || !name) {
          sendJson(res, 400, { ok: false, error: '音色 ID 与新名称均不能为空' });
          return;
        }
        renameSavedVoice(id, name);
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/voices/delete') {
        const body = await readJsonBody(req);
        const id = String(body.id || '').trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: '音色 ID 不能为空' });
          return;
        }
        deleteSavedVoice(id);
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/voices/search') {
        const cfg = readConfig();
        const q = String(url.searchParams.get('q') || '').trim();
        const lang = String(url.searchParams.get('lang') || 'zh').trim();
        const pageSize = Number(url.searchParams.get('limit')) || 8;
        const voices = await searchFishVoices({
          query: q,
          language: lang,
          pageSize,
          config: cfg,
        });
        sendJson(res, 200, { ok: true, voices });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/speak') {
        const body = await readJsonBody(req);
        const current = readConfig();
        const cfg = {
          ...current,
          ...(body.baseUrl && String(body.baseUrl).trim() ? { baseUrl: String(body.baseUrl).trim() } : {}),
          ...(body.apiKey && String(body.apiKey).trim() ? { apiKey: String(body.apiKey).trim() } : {}),
          ...(body.model && String(body.model).trim() ? { model: String(body.model).trim() } : {}),
          ...(body.referenceId !== undefined ? { referenceId: String(body.referenceId).trim() } : {}),
          ...(body.proxy && String(body.proxy).trim() ? { proxy: String(body.proxy).trim() } : {}),
          ...(Number.isFinite(Number(body.volume)) ? { volume: Math.min(1, Math.max(0, Number(body.volume))) } : {}),
          ...(Number.isFinite(Number(body.speed)) ? { speed: Math.min(2, Math.max(0.5, Number(body.speed))) } : {}),
        };
        const rawText = String(body.text || '').trim() || '主人好呀，这是 Fish Voice 面板的语音试听测试~';
        const cleaned = cleanMarkdownForSpeech(rawText, { maxChars: 600, skipCodeBlocks: false });
        if (!cleaned) {
          sendJson(res, 400, { ok: false, error: '试听文本为空' });
          return;
        }

        ensureDataDirs();
        const synth = await synthesizeFishSpeech({ text: cleaned, config: cfg });
        if (synth.referenceId) {
          rememberSavedVoice(synth.referenceId, {
            name: String(body.voiceName || '').trim(),
            incrementUse: true,
            select: false,
          });
        }
        pruneCache(30);
        const fileName = `tts_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}${synth.ext}`;
        const audioPath = path.join(CACHE_DIR, fileName);
        fs.writeFileSync(audioPath, synth.buffer);

        const startedAt = new Date().toISOString();
        writeJsonSafe(LAST_PLAY_PATH, {
          status: 'playing',
          startedAt,
          model: synth.model,
          referenceId: synth.referenceId || '(默认音色)',
          proxyUsed: synth.proxyUsed,
          bytes: synth.bytes,
          audioPath,
          textPreview: cleaned.slice(0, 120),
          source: 'studio-panel',
        });

        playAudioFile(audioPath, {
          volume: cfg.volume,
          speed: cfg.speed,
          interruptPrevious: cfg.interruptPrevious,
        })
          .then((playRes) => {
            writeJsonSafe(LAST_PLAY_PATH, {
              status: playRes.ok ? 'played' : 'interrupted',
              startedAt,
              finishedAt: new Date().toISOString(),
              model: synth.model,
              referenceId: synth.referenceId || '(默认音色)',
              proxyUsed: synth.proxyUsed,
              bytes: synth.bytes,
              audioPath,
              textPreview: cleaned.slice(0, 120),
              source: 'studio-panel',
            });
          })
          .catch(() => {});

        sendJson(res, 200, {
          ok: true,
          bytes: synth.bytes,
          model: synth.model,
          referenceId: synth.referenceId || '(默认音色)',
          proxyUsed: synth.proxyUsed,
          state: buildState(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/stop') {
        await readJsonBody(req).catch(() => ({}));
        const result = stopActivePlayback();
        sendJson(res, 200, { ok: true, result, state: buildState() });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'API route not found' });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      sendJson(res, status, { ok: false, error: err?.message || String(err) });
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, '127.0.0.1', () => {
  const addr = server.address();
  const actualPort = addr && typeof addr === 'object' ? addr.port : PORT;
  console.log(`[agy-fish-voice studio] listening on http://127.0.0.1:${actualPort}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
