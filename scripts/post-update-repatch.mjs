#!/usr/bin/env node
/**
 * Post-update auto-repatcher & shortcut launcher for standalone Antigravity (Windows & Linux).
 *
 * Modes:
 *   --launch         Fast check before launching Antigravity; auto-repatches if unpatched.
 *   --watch-update   Short-lived detached helper spawned on quit when an in-app update is pending.
 *                    Waits for the installer to finish writing the new app.asar, verifies compatibility,
 *                    closes the unpatched auto-launched app, applies the patch, restores the
 *                    shortcut, relaunches Antigravity patched, and exits.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deploy, inspectForUpdate, preflight, resolveResources } from './deploy.mjs';
import { installShortcuts } from './install-shortcut.mjs';

const SELF = fileURLToPath(import.meta.url);
const PROJECT = path.resolve(path.dirname(SELF), '..');
const DEFAULT_TIMEOUT_MS = 4 * 60 * 1000;
const POLL_INTERVAL_MS = 1500;
const LOCK_PATH = path.join(os.tmpdir(), 'agy-post-update-repatch.lock');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logFile() {
  const dir =
    process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Antigravity', 'logs')
      : path.join(os.homedir(), '.gemini', 'antigravity');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return path.join(dir, 'post-update-repatch.log');
}

function logLine(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    fs.appendFileSync(logFile(), line, 'utf8');
  } catch {}
}

export function parsePostUpdateArgs(argv) {
  const opts = {
    mode: 'launch',
    resources: undefined,
    prevHash: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    appArgs: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      opts.appArgs = argv.slice(i + 1);
      break;
    }
    if (arg === '--launch') opts.mode = 'launch';
    else if (arg === '--watch-update') opts.mode = 'watch-update';
    else if (arg === '--resources' && argv[i + 1]) opts.resources = argv[++i];
    else if (arg === '--prev-hash' && argv[i + 1]) opts.prevHash = argv[++i];
    else if (arg === '--timeout-ms' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 5000 && n <= 600_000) opts.timeoutMs = Math.round(n);
    }
  }
  return opts;
}

export function hasPendingWindowsUpdate(env = process.env) {
  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pendingDir = path.join(localAppData, 'antigravity-updater', 'pending');
  try {
    if (!fs.existsSync(pendingDir)) return false;
    const entries = fs.readdirSync(pendingDir);
    return entries.some((name) => /\.(?:exe|json)$/i.test(name));
  } catch {
    return false;
  }
}

export function hasPendingLinuxUpdate(env = process.env) {
  const cacheHome = env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const pendingDir = path.join(cacheHome, 'antigravity-updater', 'pending');
  try {
    if (!fs.existsSync(pendingDir)) return false;
    const entries = fs.readdirSync(pendingDir);
    return entries.some((name) => /\.(?:AppImage|deb|rpm|tar\.gz|json)$/i.test(name));
  } catch {
    return false;
  }
}

export function isNeedsRepatch(resources, inspectFn = inspectForUpdate) {
  try {
    const info = inspectFn({ resources });
    return { needsRepatch: info.status === 'unmanaged', version: info.version };
  } catch (err) {
    if (err?.code === 'RESTORE_REFUSED') {
      return { needsRepatch: true, version: undefined };
    }
    throw err;
  }
}

function resolveAppExe(resources) {
  const installDir = path.dirname(resources);
  const candidates =
    process.platform === 'win32'
      ? [path.join(installDir, 'Antigravity.exe')]
      : [path.join(installDir, 'antigravity'), path.join(installDir, 'Antigravity')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function isWritableDir(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function launchAntigravity(resources, appArgs = []) {
  const exe = resolveAppExe(resources);
  if (!exe) {
    logLine(`Cannot launch Antigravity executable — not found near ${resources}`);
    return false;
  }
  try {
    const child = spawn(exe, appArgs, {
      cwd: path.dirname(exe),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    logLine(`Launched ${exe}`);
    return true;
  } catch (err) {
    logLine(`Failed to launch ${exe}: ${err?.message || String(err)}`);
    return false;
  }
}

function isInstallerRunning() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    return /^"(?:antigravity-(?:x64|arm64)[^"]*|Uninstall Antigravity)\.exe"/im.test(out);
  } catch {
    return false;
  }
}

function isAntigravityRunning() {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      return /"Antigravity\.exe"/i.test(out);
    } catch {
      return false;
    }
  }
  if (process.platform === 'linux') {
    try {
      execFileSync('pgrep', ['-x', 'antigravity'], { stdio: 'ignore', timeout: 3000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function closeAntigravityForPatch() {
  if (!isAntigravityRunning()) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/IM', 'Antigravity.exe', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      });
    } catch {}
    try {
      execFileSync('taskkill.exe', ['/IM', 'language_server.exe', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      });
    } catch {}
  } else if (process.platform === 'linux') {
    try {
      execFileSync('pkill', ['-TERM', '-x', 'antigravity'], { stdio: 'ignore', timeout: 3000 });
    } catch {}
    try {
      execFileSync('pkill', ['-TERM', '-x', 'language_server'], { stdio: 'ignore', timeout: 3000 });
    } catch {}
  }
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline && isAntigravityRunning()) {
    await sleep(250);
  }
  await sleep(500);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function acquireWatchLock() {
  try {
    if (fs.existsSync(LOCK_PATH)) {
      const raw = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
      const age = Date.now() - Number(raw?.at || 0);
      if (age < 10 * 60 * 1000 && isPidAlive(Number(raw?.pid))) {
        return false;
      }
      fs.rmSync(LOCK_PATH, { force: true });
    }
    fs.writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

function releaseWatchLock() {
  try {
    fs.rmSync(LOCK_PATH, { force: true });
  } catch {}
}

async function runLaunchMode(opts) {
  const resources = resolveResources(opts.resources);
  try {
    const status = isNeedsRepatch(resources);
    if (status.needsRepatch) {
      if (!isWritableDir(resources)) {
        logLine(`Skipping auto-repatch: ${resources} is not writable by current user.`);
      } else {
        logLine(`Launch check detected unpatched Antigravity ${status.version || ''}; auto-repatching before launch...`.trim());
        await closeAntigravityForPatch();
        preflight({ resources, dist: path.join(PROJECT, 'dist') });
        const res = await deploy({ resources, dist: path.join(PROJECT, 'dist') });
        logLine(`Auto-repatch succeeded (${res.action} v${res.version})`);
        try {
          installShortcuts({ resources, quiet: true });
        } catch {}
      }
    }
  } catch (err) {
    logLine(`Launch auto-repatch skipped/failed (launching unpatched safely): ${err?.message || String(err)}`);
  }
  launchAntigravity(resources, opts.appArgs);
}

async function runWatchUpdateMode(opts) {
  if (!acquireWatchLock()) {
    logLine('Another post-update watcher is already active; exiting.');
    return;
  }
  try {
    const resources = resolveResources(opts.resources);
    const asarPath = path.join(resources, 'app.asar');
    const deadline = Date.now() + opts.timeoutMs;
    logLine(`Post-update watcher started (resources=${resources}, timeoutMs=${opts.timeoutMs})`);

    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      if (!fs.existsSync(asarPath)) continue;
      if (isInstallerRunning()) continue;

      let status;
      try {
        status = isNeedsRepatch(resources);
      } catch {
        continue;
      }

      if (!status.needsRepatch) continue;

      if (!isWritableDir(resources)) {
        logLine(`Detected new unpatched Antigravity ${status.version || ''}, but ${resources} is not writable; exiting.`);
        return;
      }

      // Installer wrote a fresh unpatched app.asar; wait briefly for unpacked files to settle.
      logLine(`Detected new unpatched Antigravity ${status.version || ''}; verifying compatibility...`);
      await sleep(1500);
      if (isInstallerRunning()) continue;

      try {
        preflight({ resources, dist: path.join(PROJECT, 'dist') });
      } catch (err) {
        logLine(`New version ${status.version || 'unknown'} failed preflight; leaving app untouched: ${err?.message || String(err)}`);
        return;
      }

      const wasRunning = isAntigravityRunning();
      if (wasRunning) {
        logLine('Closing unpatched auto-launched Antigravity to apply patch...');
        await closeAntigravityForPatch();
      }

      try {
        const result = await deploy({ resources, dist: path.join(PROJECT, 'dist') });
        logLine(`Post-update patch applied successfully: standalone ${result.version}`);
        try {
          installShortcuts({ resources, quiet: true });
        } catch (err) {
          logLine(`Shortcut refresh warning: ${err?.message || String(err)}`);
        }
        launchAntigravity(resources);
      } catch (err) {
        logLine(`Post-update deploy failed: ${err?.message || String(err)}`);
        if (wasRunning) launchAntigravity(resources);
      }
      return;
    }
    logLine('Post-update watcher timed out without detecting a new unpatched app.asar; exiting cleanly.');
  } finally {
    releaseWatchLock();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parsePostUpdateArgs(process.argv.slice(2));
  const run = opts.mode === 'watch-update' ? runWatchUpdateMode(opts) : runLaunchMode(opts);
  run.catch((err) => {
    logLine(`Fatal error: ${err?.message || String(err)}`);
    process.exitCode = 1;
  });
}
