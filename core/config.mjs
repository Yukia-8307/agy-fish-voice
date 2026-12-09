import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA_DIR = path.join(os.homedir(), '.gemini', 'agy-fish-voice');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const STATE_PATH = path.join(DATA_DIR, 'state.json');
export const LAST_PLAY_PATH = path.join(DATA_DIR, 'last-play.json');
export const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
export const PLAYER_PID_PATH = path.join(DATA_DIR, 'player.pid');
export const WIDGET_POS_PATH = path.join(DATA_DIR, 'widget-pos.json');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const JOBS_DIR = path.join(DATA_DIR, 'jobs');
export const MAX_HISTORY_ITEMS = 100;

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  apiKey: '',
  baseUrl: 'https://api.fish.audio',
  model: 's3.1-pro-free',
  referenceId: '',
  voiceName: '',
  savedVoices: [],
  format: 'mp3',
  mp3Bitrate: 128,
  latency: 'balanced',
  speed: 1.0,
  volume: 0.9,
  maxChars: 400,
  skipCodeBlocks: true,
  proxy: 'auto',
  interruptPrevious: true,
  floatingSpeaker: true,
  hotkey: 'Alt+S',
  hotkeyAction: 'pause',
  readSelectionHotkey: 'Alt+R',
  autoEmotionTags: true,
});

export function normalizeSavedVoices(list) {
  if (!Array.isArray(list)) return [];
  const map = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || item.referenceId || '').trim();
    if (!id) continue;
    const name = String(item.name || '').trim() || `音色 ${id.slice(0, 8)}`;
    const useCount = Number.isFinite(Number(item.useCount)) ? Math.max(0, Math.round(Number(item.useCount))) : 0;
    const lastUsedAt = typeof item.lastUsedAt === 'string' && item.lastUsedAt ? item.lastUsedAt : '';
    const existing = map.get(id);
    if (!existing) {
      map.set(id, { id, name, useCount, lastUsedAt });
    } else {
      map.set(id, {
        id,
        name: item.name ? name : existing.name,
        useCount: Math.max(existing.useCount, useCount),
        lastUsedAt: lastUsedAt > existing.lastUsedAt ? lastUsedAt : existing.lastUsedAt,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || ''));
}

export function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
  fs.mkdirSync(JOBS_DIR, { recursive: true });
}

export function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const format = String(src.format || DEFAULT_CONFIG.format).toLowerCase();
  const validFormat = ['mp3', 'wav', 'opus'].includes(format) ? format : 'mp3';
  const latency = String(src.latency || DEFAULT_CONFIG.latency).toLowerCase();
  const validLatency = ['normal', 'balanced'].includes(latency) ? latency : 'balanced';

  const speedNum = Number(src.speed);
  const volumeNum = Number(src.volume);
  const maxCharsNum = Number(src.maxChars);
  const bitrateNum = Number(src.mp3Bitrate);

  const savedVoices = normalizeSavedVoices(src.savedVoices);
  const referenceId = String(src.referenceId ?? '').trim();
  const matchedVoice = referenceId ? savedVoices.find((v) => v.id === referenceId) : null;

  return {
    enabled: src.enabled !== false,
    apiKey: String(src.apiKey ?? DEFAULT_CONFIG.apiKey).trim(),
    baseUrl: (String(src.baseUrl ?? DEFAULT_CONFIG.baseUrl).trim() || DEFAULT_CONFIG.baseUrl).replace(/\/+$/, ''),
    model: String(src.model ?? DEFAULT_CONFIG.model).trim() || DEFAULT_CONFIG.model,
    referenceId,
    voiceName: String(src.voiceName ?? matchedVoice?.name ?? '').trim(),
    savedVoices,
    format: validFormat,
    mp3Bitrate: [64, 128, 192].includes(bitrateNum) ? bitrateNum : DEFAULT_CONFIG.mp3Bitrate,
    latency: validLatency,
    speed: Number.isFinite(speedNum) ? Math.min(2.0, Math.max(0.5, speedNum)) : DEFAULT_CONFIG.speed,
    volume: Number.isFinite(volumeNum) ? Math.min(1.0, Math.max(0.0, volumeNum)) : DEFAULT_CONFIG.volume,
    maxChars: Number.isFinite(maxCharsNum) ? Math.min(2000, Math.max(30, Math.round(maxCharsNum))) : DEFAULT_CONFIG.maxChars,
    skipCodeBlocks: src.skipCodeBlocks !== false,
    proxy: String(src.proxy ?? DEFAULT_CONFIG.proxy).trim() || 'auto',
    interruptPrevious: src.interruptPrevious !== false,
    floatingSpeaker: src.floatingSpeaker !== false,
    hotkey: String(src.hotkey ?? DEFAULT_CONFIG.hotkey).trim() || 'Alt+S',
    hotkeyAction: String(src.hotkeyAction || 'pause').toLowerCase() === 'stop' ? 'stop' : 'pause',
    readSelectionHotkey: String(src.readSelectionHotkey ?? DEFAULT_CONFIG.readSelectionHotkey).trim() || 'Alt+R',
    autoEmotionTags: src.autoEmotionTags !== false,
  };
}

export function readConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
    const text = fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
    return normalizeConfig(JSON.parse(text));
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(partial = {}) {
  ensureDataDirs();
  const current = readConfig();
  const merged = { ...current, ...partial };
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'referenceId')) {
    const refId = String(partial.referenceId ?? '').trim();
    if (refId) {
      const list = normalizeSavedVoices(merged.savedVoices);
      const idx = list.findIndex((v) => v.id === refId);
      const explicitName = String(partial.voiceName ?? '').trim();
      const nowIso = new Date().toISOString();
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          name: explicitName || list[idx].name,
          lastUsedAt: nowIso,
        };
        merged.voiceName = list[idx].name;
      } else {
        const finalName = explicitName || `音色 ${refId.slice(0, 8)}`;
        list.unshift({ id: refId, name: finalName, useCount: 0, lastUsedAt: nowIso });
        merged.voiceName = finalName;
      }
      merged.savedVoices = list;
    } else if (!Object.prototype.hasOwnProperty.call(partial, 'voiceName')) {
      merged.voiceName = '';
    }
  }
  const next = normalizeConfig(merged);
  const tmpPath = `${CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, CONFIG_PATH);
  return next;
}

export function rememberSavedVoice(id, { name = '', incrementUse = false, select = false } = {}) {
  const refId = String(id || '').trim();
  if (!refId) return readConfig();
  const current = readConfig();
  const list = normalizeSavedVoices(current.savedVoices);
  const idx = list.findIndex((v) => v.id === refId);
  const cleanName = String(name || '').trim();
  const nowIso = new Date().toISOString();
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      name: cleanName || list[idx].name,
      useCount: list[idx].useCount + (incrementUse ? 1 : 0),
      lastUsedAt: nowIso,
    };
  } else {
    list.unshift({
      id: refId,
      name: cleanName || `音色 ${refId.slice(0, 8)}`,
      useCount: incrementUse ? 1 : 0,
      lastUsedAt: nowIso,
    });
  }
  const patch = { savedVoices: list };
  if (select) {
    const picked = list.find((v) => v.id === refId);
    patch.referenceId = refId;
    patch.voiceName = picked?.name || '';
  } else if (current.referenceId === refId && cleanName) {
    patch.voiceName = cleanName;
  }
  return writeConfig(patch);
}

export function renameSavedVoice(id, newName) {
  const refId = String(id || '').trim();
  const cleanName = String(newName || '').trim();
  if (!refId || !cleanName) return readConfig();
  return rememberSavedVoice(refId, { name: cleanName, incrementUse: false, select: false });
}

export function deleteSavedVoice(id) {
  const refId = String(id || '').trim();
  if (!refId) return readConfig();
  const current = readConfig();
  const list = normalizeSavedVoices(current.savedVoices).filter((v) => v.id !== refId);
  const patch = { savedVoices: list };
  if (current.referenceId === refId) {
    patch.voiceName = '';
  }
  return writeConfig(patch);
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '(未配置)';
  if (s.length <= 12) return `${s.slice(0, 4)}***`;
  return `${s.slice(0, 8)}...${s.slice(-4)}`;
}

export function readJsonSafe(filePath, fallback = {}) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function writeJsonSafe(filePath, data) {
  ensureDataDirs();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function pruneCache(maxFiles = MAX_HISTORY_ITEMS, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  try {
    if (!fs.existsSync(CACHE_DIR)) return;
    const cap = Math.min(MAX_HISTORY_ITEMS, Math.max(1, Number(maxFiles) || MAX_HISTORY_ITEMS));
    const now = Date.now();
    const files = fs.readdirSync(CACHE_DIR)
      .filter((name) => /^tts_.*\.(?:mp3|wav|opus)$/i.test(name))
      .map((name) => {
        const full = path.join(CACHE_DIR, name);
        const st = fs.statSync(full);
        return { full, mtimeMs: st.mtimeMs || 0 };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = 0; i < files.length; i += 1) {
      if (i >= cap || (now - files[i].mtimeMs) > maxAgeMs) {
        try { fs.unlinkSync(files[i].full); } catch {}
      }
    }
  } catch {}
}

export function readHistory(maxItems = MAX_HISTORY_ITEMS) {
  const cap = Math.min(MAX_HISTORY_ITEMS, Math.max(1, Number(maxItems) || MAX_HISTORY_ITEMS));
  const raw = readJsonSafe(HISTORY_PATH, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === 'object' && typeof item.text === 'string' && item.text.trim())
    .slice(0, cap)
    .map((item) => ({
      id: String(item.id || ''),
      createdAt: String(item.createdAt || ''),
      text: String(item.text || ''),
      audioPath: String(item.audioPath || ''),
      hasAudio: Boolean(item.audioPath && fs.existsSync(item.audioPath)),
      model: String(item.model || ''),
      referenceId: String(item.referenceId || ''),
      voiceName: String(item.voiceName || ''),
      bytes: Number(item.bytes) || 0,
      source: String(item.source || ''),
    }));
}

export function appendHistory(entry, maxItems = MAX_HISTORY_ITEMS) {
  ensureDataDirs();
  const cap = Math.min(MAX_HISTORY_ITEMS, Math.max(1, Number(maxItems) || MAX_HISTORY_ITEMS));
  const list = readJsonSafe(HISTORY_PATH, []);
  const arr = Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : [];
  const item = {
    id: entry.id || `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: entry.createdAt || new Date().toISOString(),
    text: String(entry.text || '').trim(),
    audioPath: String(entry.audioPath || ''),
    model: String(entry.model || ''),
    referenceId: String(entry.referenceId || ''),
    voiceName: String(entry.voiceName || ''),
    bytes: Number(entry.bytes) || 0,
    source: String(entry.source || 'hook'),
  };
  if (!item.text) return null;
  arr.unshift(item);
  const dropped = arr.slice(cap);
  for (const old of dropped) {
    if (old?.audioPath && old.audioPath.startsWith(CACHE_DIR)) {
      try { fs.unlinkSync(old.audioPath); } catch {}
    }
  }
  const trimmed = arr.slice(0, cap);
  writeJsonSafe(HISTORY_PATH, trimmed);
  return item;
}

export function findCachedHistoryByText(text, referenceId = '') {
  const norm = String(text || '').trim().replace(/\s+/g, ' ');
  if (!norm) return null;
  const targetRef = String(referenceId || '').trim();
  const list = readHistory(MAX_HISTORY_ITEMS);
  return list.find((item) => {
    if (!item.hasAudio) return false;
    const itemNorm = item.text.trim().replace(/\s+/g, ' ');
    if (itemNorm !== norm) return false;
    if (targetRef && item.referenceId && item.referenceId !== targetRef) return false;
    return true;
  }) || null;
}

export function deleteHistoryItem(id) {
  const target = String(id || '').trim();
  if (!target) return readHistory(MAX_HISTORY_ITEMS);
  const raw = readJsonSafe(HISTORY_PATH, []);
  const arr = Array.isArray(raw) ? raw : [];
  const removed = arr.find((x) => x && x.id === target);
  if (removed?.audioPath && removed.audioPath.startsWith(CACHE_DIR)) {
    try { fs.unlinkSync(removed.audioPath); } catch {}
  }
  const next = arr.filter((x) => x && x.id !== target).slice(0, MAX_HISTORY_ITEMS);
  writeJsonSafe(HISTORY_PATH, next);
  return readHistory(MAX_HISTORY_ITEMS);
}

export function clearHistory() {
  const raw = readJsonSafe(HISTORY_PATH, []);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item?.audioPath && item.audioPath.startsWith(CACHE_DIR)) {
        try { fs.unlinkSync(item.audioPath); } catch {}
      }
    }
  }
  writeJsonSafe(HISTORY_PATH, []);
  return [];
}
