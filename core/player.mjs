import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { ensureDataDirs, PLAYER_PID_PATH, WIDGET_POS_PATH } from './config.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WIN_PLAYER_SCRIPT = path.join(THIS_DIR, 'play-audio.ps1');

export function stopActivePlayback() {
  try {
    if (!fs.existsSync(PLAYER_PID_PATH)) return { stopped: false };
    const raw = fs.readFileSync(PLAYER_PID_PATH, 'utf8').trim();
    const pid = Number(raw);
    try { fs.unlinkSync(PLAYER_PID_PATH); } catch {}
    if (!Number.isInteger(pid) || pid <= 0) return { stopped: false };
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          timeout: 3000,
          windowsHide: true,
        });
        return { stopped: true, pid };
      } catch {
        return { stopped: false, pid };
      }
    }
    try {
      process.kill(pid, 'SIGTERM');
      return { stopped: true, pid };
    } catch {
      return { stopped: false, pid };
    }
  } catch {
    return { stopped: false };
  }
}

export function playAudioFile(
  filePath,
  {
    volume = 0.9,
    speed = 1.0,
    interruptPrevious = true,
    floatingSpeaker = true,
    hotkey = 'Alt+S',
    hotkeyAction = 'pause',
  } = {},
) {
  return new Promise((resolve, reject) => {
    ensureDataDirs();
    if (interruptPrevious) {
      stopActivePlayback();
    }

    let cmd;
    let args;
    if (process.platform === 'win32') {
      cmd = 'powershell.exe';
      args = [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-STA',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        WIN_PLAYER_SCRIPT,
        '-FilePath',
        filePath,
        '-Volume',
        String(volume),
        '-Speed',
        String(speed),
        '-ShowWidget',
        floatingSpeaker === false ? '0' : '1',
        '-Hotkey',
        String(hotkey || 'none'),
        '-HotkeyAction',
        hotkeyAction === 'stop' ? 'stop' : 'pause',
        '-PosFile',
        WIDGET_POS_PATH,
      ];
    } else if (process.platform === 'darwin') {
      cmd = 'afplay';
      args = ['-v', String(volume), '-r', String(speed), filePath];
    } else {
      cmd = 'ffplay';
      args = ['-nodisp', '-autoexit', '-loglevel', 'quiet', filePath];
    }

    const child = spawn(cmd, args, {
      stdio: 'ignore',
      windowsHide: true,
    });

    if (child.pid) {
      try { fs.writeFileSync(PLAYER_PID_PATH, `${child.pid}\n`, 'utf8'); } catch {}
    }

    child.on('error', (err) => {
      reject(err);
    });

    child.on('close', (code) => {
      try {
        if (fs.existsSync(PLAYER_PID_PATH)) {
          const cur = Number(fs.readFileSync(PLAYER_PID_PATH, 'utf8').trim());
          if (cur === child.pid) fs.unlinkSync(PLAYER_PID_PATH);
        }
      } catch {}
      if (code === 0 || code === null) {
        resolve({ ok: true, pid: child.pid });
      } else {
        // 被新的播放打断时 taskkill 会返回非 0，不视为致命错误
        resolve({ ok: false, interruptedOrFailed: true, code, pid: child.pid });
      }
    });
  });
}
