#!/usr/bin/env node
/**
 * Installs or restores Antigravity launcher shortcuts on Windows (.lnk) and Linux (.desktop)
 * with the exact original Antigravity name and icon, routed through post-update-repatch.mjs
 * --launch so manual updates or reboots auto-repatch BEFORE Antigravity opens.
 *
 * Usage:
 *   node scripts/install-shortcut.mjs [--resources PATH]
 *   node scripts/install-shortcut.mjs --restore [--resources PATH]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveResources } from './deploy.mjs';

const SELF = fileURLToPath(import.meta.url);
const PROJECT = path.resolve(path.dirname(SELF), '..');

function launcherDir(env = process.env) {
  const base = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'antigravity-add-model');
}

export function buildSilentVbsLauncher(nodePath, scriptPath, resources) {
  const esc = (s) => String(s).replace(/"/g, '""');
  const cmd = `""${esc(nodePath)}"" ""${esc(scriptPath)}"" --launch --resources ""${esc(resources)}""`;
  return [
    'Option Explicit',
    'Dim sh',
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "${cmd}", 0, False`,
    '',
  ].join('\r\n');
}

function escapeDesktopExecArg(value) {
  const s = String(value);
  if (/[\s"'`\\$<>~|&;()*?#]/.test(s)) {
    return `"${s.replace(/([\\"`$])/g, '\\$1')}"`;
  }
  return s;
}

export function buildLinuxDesktopEntry({ nodePath, scriptPath, resources, icon = 'antigravity' }) {
  const execLine = [
    escapeDesktopExecArg(nodePath),
    escapeDesktopExecArg(scriptPath),
    '--launch',
    '--resources',
    escapeDesktopExecArg(resources),
    '--',
    '%U',
  ].join(' ');
  return [
    '[Desktop Entry]',
    'Name=Antigravity',
    'Comment=Agentic Desktop Application',
    `Exec=${execLine}`,
    `Icon=${icon}`,
    'Type=Application',
    'Terminal=false',
    'StartupNotify=true',
    'StartupWMClass=antigravity',
    'Categories=Development;IDE;',
    '',
  ].join('\n');
}

export function defaultWindowsShortcutTargets(env = process.env, homeDir = os.homedir()) {
  const candidates = [
    path.join(homeDir, 'Desktop', 'Antigravity.lnk'),
    env.OneDrive ? path.join(env.OneDrive, 'Desktop', 'Antigravity.lnk') : '',
    path.join(homeDir, 'OneDrive', 'Desktop', 'Antigravity.lnk'),
    path.join(
      env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Antigravity.lnk',
    ),
    path.join(
      env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Antigravity',
      'Antigravity.lnk',
    ),
  ].filter(Boolean);
  return [...new Set(candidates.map((p) => path.resolve(p)))];
}

function linuxDesktopEntryPath(env = process.env) {
  const dataHome = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(dataHome, 'applications', 'antigravity.desktop');
}

function detectLinuxIcon(installDir) {
  const systemDesktopPaths = [
    '/usr/share/applications/antigravity.desktop',
    '/usr/local/share/applications/antigravity.desktop',
  ];
  for (const p of systemDesktopPaths) {
    try {
      if (!fs.existsSync(p)) continue;
      const match = fs.readFileSync(p, 'utf8').match(/^Icon=(.+)$/m);
      if (match?.[1]?.trim()) return match[1].trim();
    } catch {}
  }
  const iconCandidates = [
    path.join(installDir, 'resources', 'app', 'resources', 'icon.png'),
    path.join(installDir, 'icon.png'),
  ];
  for (const c of iconCandidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'antigravity';
}

function writeWindowsShortcut({ lnkPath, targetPath, args, workingDir, iconLocation, description }) {
  const psEsc = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const script = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$sc = $ws.CreateShortcut(${psEsc(lnkPath)})`,
    `$sc.TargetPath = ${psEsc(targetPath)}`,
    `$sc.Arguments = ${psEsc(args || '')}`,
    `$sc.WorkingDirectory = ${psEsc(workingDir)}`,
    `$sc.IconLocation = ${psEsc(iconLocation)}`,
    `$sc.Description = ${psEsc(description || 'Antigravity')}`,
    '$sc.Save()',
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    stdio: 'pipe',
  });
}

export function installShortcuts(options = {}) {
  const repatchScript = path.join(PROJECT, 'scripts', 'post-update-repatch.mjs');

  if (process.platform === 'win32') {
    const resources = resolveResources(options.resources);
    const installDir = path.dirname(resources);
    const exePath = path.join(installDir, 'Antigravity.exe');
    if (!fs.existsSync(exePath)) {
      throw new Error(`Antigravity.exe not found at ${exePath}`);
    }
    const dir = launcherDir();
    fs.mkdirSync(dir, { recursive: true });
    const vbsPath = path.join(dir, 'launch-antigravity.vbs');
    fs.writeFileSync(vbsPath, buildSilentVbsLauncher(process.execPath, repatchScript, resources), 'utf8');

    const wscriptPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    const allTargets = defaultWindowsShortcutTargets();
    const existingTargets = allTargets.filter((lnkPath) => fs.existsSync(lnkPath));
    const targetsToUpdate =
      existingTargets.length > 0
        ? existingTargets
        : allTargets.filter((lnkPath) => fs.existsSync(path.dirname(lnkPath)));
    const updated = [];
    for (const lnkPath of targetsToUpdate) {
      writeWindowsShortcut({
        lnkPath,
        targetPath: wscriptPath,
        args: `//B "${vbsPath}"`,
        workingDir: installDir,
        iconLocation: `${exePath},0`,
        description: 'Antigravity',
      });
      updated.push(lnkPath);
    }
    if (!options.quiet) {
      console.log(`Antigravity shortcuts installed (${updated.length}):`);
      for (const p of updated) console.log(`  - ${p}`);
    }
    return { vbsPath, updated };
  }

  if (process.platform === 'linux') {
    const resources = resolveResources(options.resources);
    const installDir = path.dirname(resources);
    const desktopPath = linuxDesktopEntryPath();
    fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
    const content = buildLinuxDesktopEntry({
      nodePath: process.execPath,
      scriptPath: repatchScript,
      resources,
      icon: detectLinuxIcon(installDir),
    });
    fs.writeFileSync(desktopPath, content, { encoding: 'utf8', mode: 0o755 });
    if (!options.quiet) {
      console.log(`Antigravity shortcut installed:\n  - ${desktopPath}`);
    }
    return { desktopPath, updated: [desktopPath] };
  }

  if (!options.quiet) {
    console.log(`Launcher shortcuts are not needed on ${process.platform}; skipped.`);
  }
  return { skipped: true, updated: [] };
}

export function restoreOriginalShortcuts(options = {}) {
  if (process.platform === 'win32') {
    const resources = resolveResources(options.resources);
    const installDir = path.dirname(resources);
    const exePath = path.join(installDir, 'Antigravity.exe');
    const restored = [];
    for (const lnkPath of defaultWindowsShortcutTargets()) {
      if (!fs.existsSync(lnkPath)) continue;
      writeWindowsShortcut({
        lnkPath,
        targetPath: exePath,
        args: '',
        workingDir: installDir,
        iconLocation: `${exePath},0`,
        description: 'Antigravity',
      });
      restored.push(lnkPath);
    }
    if (!options.quiet) {
      console.log(`Restored original Antigravity shortcuts (${restored.length}):`);
      for (const p of restored) console.log(`  - ${p}`);
    }
    return { restored };
  }

  if (process.platform === 'linux') {
    const desktopPath = linuxDesktopEntryPath();
    const restored = [];
    if (fs.existsSync(desktopPath)) {
      try {
        const content = fs.readFileSync(desktopPath, 'utf8');
        if (content.includes('post-update-repatch.mjs')) {
          fs.rmSync(desktopPath, { force: true });
          restored.push(desktopPath);
        }
      } catch {}
    }
    if (!options.quiet && restored.length > 0) {
      console.log(`Restored original Antigravity shortcut (removed override):\n  - ${desktopPath}`);
    }
    return { restored };
  }

  return { skipped: true, restored: [] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let resources;
  let restore = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--restore') restore = true;
    else if (args[i] === '--resources' && args[i + 1]) resources = args[++i];
  }
  if (restore) restoreOriginalShortcuts({ resources });
  else installShortcuts({ resources });
}
