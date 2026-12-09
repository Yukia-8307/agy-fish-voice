import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  JOBS_DIR,
  STATE_PATH,
  ensureDataDirs,
  readConfig,
  readJsonSafe,
  writeJsonSafe,
} from '../core/config.mjs';
import { cleanMarkdownForSpeech } from '../core/text-cleaner.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(THIS_DIR, '..', 'core', 'worker.mjs');

function parseJsonLines(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {}
  }
  return rows;
}

function findFullContent(transcriptPath, stepIndex) {
  try {
    const dir = path.dirname(transcriptPath);
    const fullPath = path.join(dir, 'transcript_full.jsonl');
    if (!fs.existsSync(fullPath)) return null;
    const rows = parseJsonLines(fullPath);
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i]?.step_index === stepIndex && typeof rows[i]?.content === 'string') {
        return rows[i].content;
      }
    }
  } catch {}
  return null;
}

function extractLatestAssistantReply(transcriptPath) {
  const rows = parseJsonLines(transcriptPath);
  if (rows.length === 0) return null;

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.type === 'USER_INPUT') {
      break;
    }
    if (row?.source === 'MODEL' && row?.type === 'PLANNER_RESPONSE' && typeof row?.content === 'string' && row.content.trim()) {
      let content = row.content;
      if (Array.isArray(row.truncated_fields) && row.truncated_fields.includes('content')) {
        const full = findFullContent(transcriptPath, row.step_index);
        if (full) content = full;
      }
      return {
        stepIndex: row.step_index ?? i,
        content,
      };
    }
  }
  return null;
}

function runStopHook(payload) {
  try {
    if (!payload || typeof payload !== 'object') return {};
    if (payload.terminationReason !== 'NO_TOOL_CALL' || Boolean(payload.continuationActive)) {
      return {};
    }

    const config = readConfig();
    if (!config.enabled || !config.apiKey) {
      return {};
    }

    const transcriptPath = String(payload.transcriptPath || '').trim();
    if (!transcriptPath) return {};

    const reply = extractLatestAssistantReply(transcriptPath);
    if (!reply) return {};

    const convId = String(payload.conversationId || 'unknown').trim();
    const dedupKey = `${convId}:${reply.stepIndex}`;
    const state = readJsonSafe(STATE_PATH, {});
    if (state.lastPlayedKey === dedupKey) {
      return {};
    }

    const speechText = cleanMarkdownForSpeech(reply.content, {
      maxChars: config.maxChars,
      skipCodeBlocks: config.skipCodeBlocks,
    });
    if (!speechText) {
      return {};
    }

    ensureDataDirs();
    writeJsonSafe(STATE_PATH, {
      ...state,
      lastPlayedKey: dedupKey,
      updatedAt: new Date().toISOString(),
    });

    const jobFile = path.join(JOBS_DIR, `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.json`);
    fs.writeFileSync(
      jobFile,
      JSON.stringify({
        text: speechText,
        conversationId: convId,
        stepIndex: reply.stepIndex,
        source: 'stop-hook',
      }),
      'utf8',
    );

    const child = spawn(process.execPath, [WORKER_PATH, '--file', jobFile], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    return {};
  } catch {
    // 严格 fail-open，绝不阻塞 Antigravity 对话循环
    return {};
  }
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  try {
    const raw = await readStdin();
    if (raw && raw.trim()) {
      const payload = JSON.parse(raw);
      runStopHook(payload);
    }
  } catch {}
  process.stdout.write('{}\n');
  process.exit(0);
}

main();
