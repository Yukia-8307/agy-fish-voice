import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CACHE_DIR,
  LAST_PLAY_PATH,
  appendHistory,
  ensureDataDirs,
  pruneCache,
  readConfig,
  rememberSavedVoice,
  writeJsonSafe,
} from './config.mjs';
import { synthesizeFishSpeech } from './fish-client.mjs';
import { playAudioFile } from './player.mjs';

async function runJob(job) {
  ensureDataDirs();
  const config = readConfig();
  const text = String(job?.text || '').trim();
  if (!text) return;

  const startedAt = new Date().toISOString();
  try {
    const synth = await synthesizeFishSpeech({ text, config });
    if (synth.referenceId) {
      try {
        rememberSavedVoice(synth.referenceId, {
          name: config.voiceName || '',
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
        text,
        audioPath,
        model: synth.model,
        referenceId: synth.referenceId || '',
        voiceName: config.voiceName || '',
        bytes: synth.bytes,
        source: job?.source || 'hook',
      });
    } catch {}

    writeJsonSafe(LAST_PLAY_PATH, {
      status: 'playing',
      startedAt,
      model: synth.model,
      referenceId: synth.referenceId || '(默认音色)',
      proxyUsed: synth.proxyUsed,
      bytes: synth.bytes,
      audioPath,
      emotionTags: synth.emotionTags || [],
      textPreview: (synth.spokenText || text).slice(0, 120),
      source: job?.source || 'hook',
    });

    const playRes = await playAudioFile(audioPath, {
      volume: config.volume,
      speed: config.speed,
      interruptPrevious: config.interruptPrevious,
      floatingSpeaker: config.floatingSpeaker,
      hotkey: config.hotkey,
      hotkeyAction: config.hotkeyAction,
    });

    writeJsonSafe(LAST_PLAY_PATH, {
      status: playRes.ok ? 'played' : 'interrupted',
      startedAt,
      finishedAt: new Date().toISOString(),
      model: synth.model,
      referenceId: synth.referenceId || '(默认音色)',
      proxyUsed: synth.proxyUsed,
      bytes: synth.bytes,
      audioPath,
      emotionTags: synth.emotionTags || [],
      textPreview: (synth.spokenText || text).slice(0, 120),
      source: job?.source || 'hook',
    });
  } catch (err) {
    writeJsonSafe(LAST_PLAY_PATH, {
      status: 'error',
      startedAt,
      finishedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : String(err),
      textPreview: text.slice(0, 120),
      source: job?.source || 'hook',
    });
    process.exitCode = 1;
  }
}

async function main() {
  const idx = process.argv.indexOf('--file');
  const jobFile = idx >= 0 ? process.argv[idx + 1] : '';
  if (!jobFile || !fs.existsSync(jobFile)) {
    process.exit(0);
  }
  let job = null;
  try {
    job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  } finally {
    try { fs.unlinkSync(jobFile); } catch {}
  }
  if (job) {
    await runJob(job);
  }
}

main().catch(() => process.exit(1));
