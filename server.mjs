#!/usr/bin/env node
/**
 * agy-fish-voice MCP Server (Zero-dependency Node ESM stdio JSON-RPC)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CACHE_DIR,
  CONFIG_PATH,
  LAST_PLAY_PATH,
  appendHistory,
  ensureDataDirs,
  maskApiKey,
  pruneCache,
  readConfig,
  readJsonSafe,
  rememberSavedVoice,
  writeConfig,
  writeJsonSafe,
} from './core/config.mjs';
import { resolveProxyUrl, searchFishVoices, synthesizeFishSpeech } from './core/fish-client.mjs';
import { playAudioFile, stopActivePlayback } from './core/player.mjs';
import { cleanMarkdownForSpeech } from './core/text-cleaner.mjs';

const TOOLS = [
  {
    name: 'fish_voice_status',
    description: '查看 Fish Voice 聊天自动语音朗读插件的当前配置（API Key 自动脱敏）、代理检测状态以及最近一次播放记录。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'fish_voice_config',
    description: '更新 Fish Voice 配置：开启/关闭自动朗读、切换模型（如 s3.1-pro-free / s3-pro）、设置音色 referenceId、语速 speed、音量 volume、最大字数 maxChars 或代理设置。',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: '是否自动朗读每条聊天回复' },
        model: { type: 'string', description: 'Fish Audio 模型名，例如 s3.1-pro-free、s3-pro' },
        referenceId: { type: 'string', description: 'Fish Audio 音色 reference_id（留空表示使用默认音色）' },
        voiceName: { type: 'string', description: '音色备注名（仅方便展示）' },
        speed: { type: 'number', description: '播放倍速（0.5 ~ 2.0，默认 1.0）' },
        volume: { type: 'number', description: '播放音量（0.0 ~ 1.0，默认 0.9）' },
        maxChars: { type: 'integer', description: '单次自动朗读最大字数（30 ~ 2000，默认 400）' },
        skipCodeBlocks: { type: 'boolean', description: '自动朗读时是否跳过代码块（默认 true）' },
        interruptPrevious: { type: 'boolean', description: '新消息到达时是否打断上一条未播完的语音（默认 true）' },
        floatingSpeaker: { type: 'boolean', description: '播放语音时是否显示桌面迷你悬浮小喇叭控制条（默认 true）' },
        hotkey: { type: 'string', description: '全局快捷键，例如 Alt+S、Alt+M、Ctrl+Shift+S 或 none（禁用）' },
        hotkeyAction: { type: 'string', enum: ['pause', 'stop'], description: '按下全局快捷键时的动作：pause（暂停/继续）或 stop（直接停止）' },
        readSelectionHotkey: { type: 'string', description: '划词朗读全局快捷键，选中任意一段话按此键立即重播/朗读，例如 Alt+R 或 none（禁用）' },
        autoEmotionTags: { type: 'boolean', description: '发送 TTS 前自动分析语境并插入 1~2 个 [emotion] 情绪标签（默认 true）' },
        proxy: { type: 'string', description: '代理设置：auto（自动读取环境变量/Windows 系统代理）、none（直连）或 http://127.0.0.1:7897' },
        apiKey: { type: 'string', description: '更新 Fish Audio API Key' },
        baseUrl: { type: 'string', description: '自定义 API Base URL（默认 https://api.fish.audio）' },
      },
    },
  },
  {
    name: 'fish_voice_speak',
    description: '立即调用 Fish Audio API 将指定文本转为语音并在本机播放（可用于试听音色或重读某段内容）。',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: '要朗读的文本内容' },
        referenceId: { type: 'string', description: '可选，临时覆盖本次试听使用的音色 reference_id' },
        model: { type: 'string', description: '可选，临时覆盖本次使用的模型名' },
      },
    },
  },
  {
    name: 'fish_voice_stop',
    description: '立即停止当前正在播放的 Fish Voice 语音。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'fish_voice_search_voices',
    description: '在 Fish Audio 公开音色库中按关键词和语言搜索可用音色，返回标题、标签和对应的 reference_id。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词，例如 少女、猫娘、御姐、温柔、动漫' },
        language: { type: 'string', description: '语言过滤，默认 zh（可选 en / ja 等）' },
        pageSize: { type: 'integer', description: '返回数量（1~20，默认 8）' },
      },
    },
  },
];

function okText(text) {
  return { content: [{ type: 'text', text }] };
}

function errText(text) {
  return { isError: true, content: [{ type: 'text', text }] };
}

async function handleToolCall(name, args = {}) {
  if (name === 'fish_voice_status') {
    const cfg = readConfig();
    const proxyInfo = resolveProxyUrl(cfg.proxy);
    const lastPlay = readJsonSafe(LAST_PLAY_PATH, null);
    return okText(
      JSON.stringify(
        {
          configPath: CONFIG_PATH,
          enabled: cfg.enabled,
          apiKey: maskApiKey(cfg.apiKey),
          baseUrl: cfg.baseUrl,
          model: cfg.model,
          referenceId: cfg.referenceId || '(默认音色)',
          voiceName: cfg.voiceName || '',
          savedVoices: cfg.savedVoices || [],
          volume: cfg.volume,
          speed: cfg.speed,
          maxChars: cfg.maxChars,
          skipCodeBlocks: cfg.skipCodeBlocks,
          interruptPrevious: cfg.interruptPrevious,
          floatingSpeaker: cfg.floatingSpeaker,
          hotkey: cfg.hotkey,
          hotkeyAction: cfg.hotkeyAction,
          readSelectionHotkey: cfg.readSelectionHotkey,
          autoEmotionTags: cfg.autoEmotionTags,
          proxySetting: cfg.proxy,
          resolvedProxy: proxyInfo,
          lastPlay,
        },
        null,
        2,
      ),
    );
  }

  if (name === 'fish_voice_config') {
    const allowedKeys = [
      'enabled',
      'model',
      'referenceId',
      'voiceName',
      'speed',
      'volume',
      'maxChars',
      'skipCodeBlocks',
      'interruptPrevious',
      'floatingSpeaker',
      'hotkey',
      'hotkeyAction',
      'readSelectionHotkey',
      'autoEmotionTags',
      'proxy',
      'apiKey',
      'baseUrl',
    ];
    const patch = {};
    for (const k of allowedKeys) {
      if (Object.prototype.hasOwnProperty.call(args, k) && args[k] !== undefined) {
        patch[k] = args[k];
      }
    }
    const next = writeConfig(patch);
    return okText(
      JSON.stringify(
        {
          ok: true,
          enabled: next.enabled,
          apiKey: maskApiKey(next.apiKey),
          model: next.model,
          referenceId: next.referenceId || '(默认音色)',
          voiceName: next.voiceName || '',
          volume: next.volume,
          speed: next.speed,
          maxChars: next.maxChars,
          skipCodeBlocks: next.skipCodeBlocks,
          interruptPrevious: next.interruptPrevious,
          floatingSpeaker: next.floatingSpeaker,
          hotkey: next.hotkey,
          hotkeyAction: next.hotkeyAction,
          readSelectionHotkey: next.readSelectionHotkey,
          autoEmotionTags: next.autoEmotionTags,
          proxy: next.proxy,
        },
        null,
        2,
      ),
    );
  }

  if (name === 'fish_voice_stop') {
    const res = stopActivePlayback();
    return okText(res.stopped ? `已停止当前语音播放 (PID ${res.pid})。` : '当前没有正在播放的语音。');
  }

  if (name === 'fish_voice_speak') {
    const baseCfg = readConfig();
    const cfg = {
      ...baseCfg,
      ...(args.referenceId !== undefined ? { referenceId: String(args.referenceId).trim() } : {}),
      ...(args.model ? { model: String(args.model).trim() } : {}),
    };
    const cleaned = cleanMarkdownForSpeech(args.text, {
      maxChars: Math.max(cfg.maxChars, 1000),
      skipCodeBlocks: false,
    });
    if (!cleaned) return errText('朗读文本为空。');

    ensureDataDirs();
    const synth = await synthesizeFishSpeech({ text: cleaned, config: cfg });
    if (synth.referenceId) {
      try {
        rememberSavedVoice(synth.referenceId, {
          name: args.referenceId === undefined ? cfg.voiceName : '',
          incrementUse: true,
        });
      } catch {}
    }
    pruneCache();
    const fileName = `tts_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}${synth.ext}`;
    const audioPath = path.join(CACHE_DIR, fileName);
    fs.writeFileSync(audioPath, synth.buffer);

    try {
      appendHistory({
        text: cleaned,
        audioPath,
        model: synth.model,
        referenceId: synth.referenceId || '',
        voiceName: args.referenceId === undefined ? cfg.voiceName : '',
        bytes: synth.bytes,
        source: 'mcp-speak',
      });
    } catch {}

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
      source: 'mcp-speak',
    });

    // 非阻塞启动播放，避免长语音卡住 MCP 工具返回
    playAudioFile(audioPath, {
      volume: cfg.volume,
      speed: cfg.speed,
      interruptPrevious: cfg.interruptPrevious,
      floatingSpeaker: cfg.floatingSpeaker,
      hotkey: cfg.hotkey,
      hotkeyAction: cfg.hotkeyAction,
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
          source: 'mcp-speak',
        });
      })
      .catch(() => {});

    return okText(
      `已开始播放语音（模型: ${synth.model}，音色: ${synth.referenceId || '默认'}，大小: ${(synth.bytes / 1024).toFixed(1)} KB）。`,
    );
  }

  if (name === 'fish_voice_search_voices') {
    const cfg = readConfig();
    const voices = await searchFishVoices({
      query: args.query || '',
      language: args.language || 'zh',
      pageSize: args.pageSize || 8,
      config: cfg,
    });
    if (voices.length === 0) {
      return okText('未搜索到匹配的 Fish Audio 音色，可以换个关键词试试。');
    }
    const lines = voices.map(
      (v, i) =>
        `${i + 1}. **${v.title}** | reference_id: \`${v.id}\` | 使用数: ${v.taskCount} | 标签: ${v.tags.join(', ') || '无'}`,
    );
    return okText(lines.join('\n'));
  }

  return errText(`Unknown tool: ${name}`);
}

function sendRpc(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  try {
    if (method === 'notifications/initialized' || method === 'initialized') {
      return;
    }
    if (method === 'initialize') {
      const clientProto = params?.protocolVersion || '2024-11-05';
      sendRpc({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: { tools: {} },
          serverInfo: { name: 'agy-fish-voice', version: '0.1.0' },
        },
      });
      return;
    }
    if (method === 'ping') {
      if (hasId) sendRpc({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      if (hasId) sendRpc({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      const res = await handleToolCall(toolName, toolArgs);
      if (hasId) sendRpc({ jsonrpc: '2.0', id, result: res });
      return;
    }
    if (hasId) {
      sendRpc({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (err) {
    if (hasId) {
      sendRpc({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  while (true) {
    const nl = buf.indexOf('\n');
    if (nl === -1) break;
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      void handleRequest(parsed);
    } catch {}
  }
});
process.stdin.on('end', () => {
  const rest = buf.trim();
  if (rest) {
    try {
      void handleRequest(JSON.parse(rest));
    } catch {}
  }
});
