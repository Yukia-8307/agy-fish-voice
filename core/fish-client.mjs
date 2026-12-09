import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { annotateEmotionTags } from './emotion-tagger.mjs';

const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

function parseProxyServerString(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  let picked = trimmed;
  if (trimmed.includes('=')) {
    const parts = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    const map = {};
    for (const part of parts) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        map[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
      }
    }
    picked = map.https || map.http || '';
  }
  if (!picked) return null;
  if (/^socks/i.test(picked)) return null;
  if (!/^https?:\/\//i.test(picked)) {
    picked = `http://${picked}`;
  }
  try {
    const u = new URL(picked);
    return u.href;
  } catch {
    return null;
  }
}

export function detectWindowsSystemProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const enableOut = execFileSync('reg.exe', ['query', key, '/v', 'ProxyEnable'], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
    });
    if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(enableOut)) {
      return null;
    }
    const serverOut = execFileSync('reg.exe', ['query', key, '/v', 'ProxyServer'], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
    });
    const m = /ProxyServer\s+REG_SZ\s+(.+)$/im.exec(serverOut);
    if (!m) return null;
    return parseProxyServerString(m[1]);
  } catch {
    return null;
  }
}

export function resolveProxyUrl(proxySetting = 'auto') {
  const mode = String(proxySetting || 'auto').trim();
  if (!mode || mode.toLowerCase() === 'none' || mode.toLowerCase() === 'direct' || mode.toLowerCase() === 'off') {
    return { url: null, source: 'disabled' };
  }
  if (mode.toLowerCase() !== 'auto') {
    const parsed = parseProxyServerString(mode);
    return { url: parsed, source: parsed ? 'config' : 'invalid' };
  }
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (envProxy) {
    const parsed = parseProxyServerString(envProxy);
    if (parsed) return { url: parsed, source: 'env' };
  }
  const winProxy = detectWindowsSystemProxy();
  if (winProxy) {
    return { url: winProxy, source: 'windows-registry' };
  }
  return { url: null, source: 'direct' };
}

function sendHttpRequest({ url, method = 'GET', headers = {}, body = null, proxyUrl = null, timeoutMs = 45000 }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const isHttps = target.protocol === 'https:';
    const targetPort = Number(target.port) || (isHttps ? 443 : 80);
    const bodyBuf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));

    const reqHeaders = { ...headers };
    if (bodyBuf && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = String(bodyBuf.length);
    }

    let settled = false;
    const done = (err, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(res);
    };

    const timer = setTimeout(() => {
      done(new Error(`Fish Audio 请求超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    const readResponse = (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          res.destroy();
          done(new Error(`Fish Audio 响应体超过限制 (${MAX_RESPONSE_BYTES} 字节)`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        done(null, {
          status: res.statusCode || 0,
          headers: res.headers || {},
          body: Buffer.concat(chunks),
        });
      });
      res.on('error', (err) => done(err));
    };

    const doDirect = () => {
      const lib = isHttps ? https : http;
      const req = lib.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method,
          headers: reqHeaders,
        },
        readResponse,
      );
      req.on('error', (err) => done(err));
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    };

    if (!proxyUrl) {
      doDirect();
      return;
    }

    let proxy;
    try {
      proxy = new URL(proxyUrl);
    } catch {
      doDirect();
      return;
    }
    const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80);
    const proxyHeaders = { Host: `${target.hostname}:${targetPort}` };
    if (proxy.username || proxy.password) {
      const creds = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64');
      proxyHeaders['Proxy-Authorization'] = `Basic ${creds}`;
    }

    if (!isHttps) {
      const req = http.request(
        {
          hostname: proxy.hostname,
          port: proxyPort,
          path: target.href,
          method,
          headers: { ...reqHeaders, Host: target.host, ...(proxyHeaders['Proxy-Authorization'] ? { 'Proxy-Authorization': proxyHeaders['Proxy-Authorization'] } : {}) },
        },
        readResponse,
      );
      req.on('error', (err) => done(err));
      if (bodyBuf) req.write(bodyBuf);
      req.end();
      return;
    }

    const connectReq = http.request({
      hostname: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: proxyHeaders,
    });

    connectReq.on('connect', (proxyRes, socket) => {
      if (proxyRes.statusCode !== 200) {
        socket.destroy();
        done(new Error(`代理 CONNECT 握手失败 (HTTP ${proxyRes.statusCode})`));
        return;
      }
      const tunnelAgent = new https.Agent({ keepAlive: false });
      let tlsSocket = null;
      tunnelAgent.createConnection = () => {
        tlsSocket = tls.connect({
          socket,
          servername: target.hostname,
        });
        tlsSocket.on('error', (err) => done(err));
        return tlsSocket;
      };
      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method,
          headers: reqHeaders,
          agent: tunnelAgent,
        },
        readResponse,
      );
      req.on('error', (err) => {
        try { tlsSocket?.destroy(); } catch {}
        try { socket.destroy(); } catch {}
        done(err);
      });
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });

    connectReq.on('error', (err) => done(err));
    connectReq.end();
  });
}

async function requestWithAutoProxyFallback(opts, proxySetting = 'auto') {
  const resolved = resolveProxyUrl(proxySetting);
  try {
    const res = await sendHttpRequest({ ...opts, proxyUrl: resolved.url });
    return { ...res, proxyUsed: resolved.url || 'direct' };
  } catch (err) {
    const isAuto = String(proxySetting || 'auto').trim().toLowerCase() === 'auto';
    if (isAuto && resolved.url && /ECONNREFUSED|ECONNRESET|ENOTFOUND|CONNECT/i.test(String(err?.code || err?.message || ''))) {
      const res = await sendHttpRequest({ ...opts, proxyUrl: null });
      return { ...res, proxyUsed: 'direct (proxy fallback)' };
    }
    throw err;
  }
}

export async function synthesizeFishSpeech({ text, config }) {
  const apiKey = String(config?.apiKey || '').trim();
  if (!apiKey) {
    throw new Error('Fish Audio API Key 尚未配置');
  }
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('合成文本为空');
  }
  const annotated = annotateEmotionTags(cleanText, {
    enabled: config?.autoEmotionTags !== false,
    maxTags: 2,
  });
  const spokenText = annotated.text || cleanText;
  const baseUrl = (String(config?.baseUrl || 'https://api.fish.audio').trim() || 'https://api.fish.audio').replace(/\/+$/, '');
  const endpoint = /\/v1\/tts$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1/tts`;
  const model = String(config?.model || 's3.1-pro-free').trim() || 's3.1-pro-free';
  const format = String(config?.format || 'mp3').trim().toLowerCase();
  const payload = {
    text: spokenText,
    format,
    latency: String(config?.latency || 'balanced'),
  };
  if (format === 'mp3' && Number.isFinite(Number(config?.mp3Bitrate))) {
    payload.mp3_bitrate = Number(config.mp3Bitrate);
  }
  const referenceId = String(config?.referenceId || '').trim();
  if (referenceId) {
    payload.reference_id = referenceId;
  }

  const res = await requestWithAutoProxyFallback(
    {
      url: endpoint,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model,
      },
      body: JSON.stringify(payload),
      timeoutMs: 45000,
    },
    config?.proxy || 'auto',
  );

  if (res.status < 200 || res.status >= 300) {
    const errSnippet = res.body.toString('utf8').slice(0, 300);
    throw new Error(`Fish Audio TTS 请求失败 (HTTP ${res.status}): ${errSnippet}`);
  }
  if (!res.body || res.body.length < 128) {
    throw new Error('Fish Audio 返回的音频数据过短');
  }
  const ct = String(res.headers['content-type'] || '').toLowerCase();
  if (ct.includes('application/json') || ct.includes('text/html')) {
    throw new Error(`Fish Audio 返回了非音频内容 (${ct}): ${res.body.toString('utf8').slice(0, 200)}`);
  }

  const ext = format === 'wav' ? '.wav' : (format === 'opus' ? '.opus' : '.mp3');
  return {
    buffer: res.body,
    ext,
    contentType: ct || 'audio/mpeg',
    bytes: res.body.length,
    model,
    referenceId,
    proxyUsed: res.proxyUsed,
    spokenText,
    emotionTags: annotated.tags,
  };
}

export async function searchFishVoices({ query = '', language = 'zh', pageSize = 8, sortBy = 'task_count', config }) {
  const apiKey = String(config?.apiKey || '').trim();
  if (!apiKey) {
    throw new Error('Fish Audio API Key 尚未配置');
  }
  const baseUrl = (String(config?.baseUrl || 'https://api.fish.audio').trim() || 'https://api.fish.audio').replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('page_size', String(Math.min(20, Math.max(1, Number(pageSize) || 8))));
  if (query && String(query).trim()) params.set('title', String(query).trim());
  if (language && String(language).trim()) params.set('language', String(language).trim());
  if (sortBy && String(sortBy).trim()) params.set('sort_by', String(sortBy).trim());

  const res = await requestWithAutoProxyFallback(
    {
      url: `${baseUrl}/model?${params.toString()}`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs: 20000,
    },
    config?.proxy || 'auto',
  );

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Fish Audio 音色搜索失败 (HTTP ${res.status}): ${res.body.toString('utf8').slice(0, 200)}`);
  }
  const json = JSON.parse(res.body.toString('utf8'));
  const items = Array.isArray(json?.items) ? json.items : [];
  return items.map((item) => ({
    id: item._id,
    title: item.title || '(未命名)',
    description: String(item.description || '').slice(0, 120),
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 8) : [],
    languages: Array.isArray(item.languages) ? item.languages : [],
    likeCount: item.like_count || 0,
    taskCount: item.task_count || 0,
  }));
}
