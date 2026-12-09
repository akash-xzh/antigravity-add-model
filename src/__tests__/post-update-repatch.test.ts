import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  hasPendingLinuxUpdate,
  hasPendingWindowsUpdate,
  isNeedsRepatch,
  parsePostUpdateArgs,
} from '../../scripts/post-update-repatch.mjs';
import {
  buildLinuxDesktopEntry,
  buildSilentVbsLauncher,
  defaultWindowsShortcutTargets,
} from '../../scripts/install-shortcut.mjs';

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-post-update-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('post-update-repatch', () => {
  it('parses CLI arguments for launch, watch-update, and passthrough app args', () => {
    expect(parsePostUpdateArgs([])).toEqual({
      mode: 'launch',
      resources: undefined,
      prevHash: undefined,
      timeoutMs: 240_000,
      appArgs: [],
    });

    expect(
      parsePostUpdateArgs([
        '--watch-update',
        '--resources',
        'C:\\Apps\\Antigravity\\resources',
        '--prev-hash',
        'abc123',
        '--timeout-ms',
        '90000',
      ]),
    ).toEqual({
      mode: 'watch-update',
      resources: 'C:\\Apps\\Antigravity\\resources',
      prevHash: 'abc123',
      timeoutMs: 90_000,
      appArgs: [],
    });

    expect(
      parsePostUpdateArgs(['--launch', '--resources', '/opt/Antigravity/resources', '--', '/tmp/project', '--flag']),
    ).toEqual({
      mode: 'launch',
      resources: '/opt/Antigravity/resources',
      prevHash: undefined,
      timeoutMs: 240_000,
      appArgs: ['/tmp/project', '--flag'],
    });

    expect(parsePostUpdateArgs(['--launch', '--timeout-ms', '100']).timeoutMs).toBe(240_000);
    expect(parsePostUpdateArgs(['--launch', '--timeout-ms', '9999999']).timeoutMs).toBe(240_000);
  });

  it('detects pending Windows updates only when updater pending dir has exe or json files', () => {
    const base = makeTempDir();
    expect(hasPendingWindowsUpdate({ LOCALAPPDATA: base })).toBe(false);

    const pendingDir = path.join(base, 'antigravity-updater', 'pending');
    fs.mkdirSync(pendingDir, { recursive: true });
    expect(hasPendingWindowsUpdate({ LOCALAPPDATA: base })).toBe(false);

    fs.writeFileSync(path.join(pendingDir, 'temp.tmp'), 'partial');
    expect(hasPendingWindowsUpdate({ LOCALAPPDATA: base })).toBe(false);

    fs.writeFileSync(path.join(pendingDir, 'update-info.json'), '{"fileName":"Antigravity-x64.exe"}');
    expect(hasPendingWindowsUpdate({ LOCALAPPDATA: base })).toBe(true);

    fs.rmSync(path.join(pendingDir, 'update-info.json'));
    fs.writeFileSync(path.join(pendingDir, 'Antigravity-x64-2.39.0.exe'), 'installer');
    expect(hasPendingWindowsUpdate({ LOCALAPPDATA: base })).toBe(true);
  });

  it('detects pending Linux updates when updater pending dir has AppImage, deb, rpm, tar.gz, or json files', () => {
    const base = makeTempDir();
    expect(hasPendingLinuxUpdate({ XDG_CACHE_HOME: base })).toBe(false);

    const pendingDir = path.join(base, 'antigravity-updater', 'pending');
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(path.join(pendingDir, 'download.part'), 'partial');
    expect(hasPendingLinuxUpdate({ XDG_CACHE_HOME: base })).toBe(false);

    fs.writeFileSync(path.join(pendingDir, 'Antigravity-2.39.0.AppImage'), 'installer');
    expect(hasPendingLinuxUpdate({ XDG_CACHE_HOME: base })).toBe(true);
  });

  it('builds a silent WScript.Shell VBS launcher with escaped quotes and arguments', () => {
    const vbs = buildSilentVbsLauncher(
      'C:\\Program Files\\nodejs\\node.exe',
      'C:\\repo\\scripts\\post-update-repatch.mjs',
      'C:\\Users\\Test User\\AppData\\Local\\Programs\\antigravity\\resources',
    );
    expect(vbs).toContain('Option Explicit\r\n');
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain(
      'sh.Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\repo\\scripts\\post-update-repatch.mjs"" --launch --resources ""C:\\Users\\Test User\\AppData\\Local\\Programs\\antigravity\\resources""", 0, False',
    );
  });

  it('builds a Linux .desktop entry keeping exact Antigravity name, icon, and %U forwarding', () => {
    const desktop = buildLinuxDesktopEntry({
      nodePath: '/usr/bin/node',
      scriptPath: '/home/user/my repo/scripts/post-update-repatch.mjs',
      resources: '/opt/Antigravity/resources',
      icon: '/opt/Antigravity/icon.png',
    });
    expect(desktop).toContain('Name=Antigravity\n');
    expect(desktop).toContain('Icon=/opt/Antigravity/icon.png\n');
    expect(desktop).toContain(
      'Exec=/usr/bin/node "/home/user/my repo/scripts/post-update-repatch.mjs" --launch --resources /opt/Antigravity/resources -- %U\n',
    );
    expect(desktop).toContain('Terminal=false\n');
  });

  it('recognizes unmanaged and RESTORE_REFUSED states from inspectForUpdate as needing repatch', () => {
    expect(isNeedsRepatch('/app/resources', () => ({ status: 'managed', version: '2.39.0' }))).toEqual({
      needsRepatch: false,
      version: '2.39.0',
    });
    expect(isNeedsRepatch('/app/resources', () => ({ status: 'unmanaged', version: '2.39.0' }))).toEqual({
      needsRepatch: true,
      version: '2.39.0',
    });
    expect(
      isNeedsRepatch('/app/resources', () => {
        const err = new Error('RESTORE_REFUSED') as Error & { code?: string };
        err.code = 'RESTORE_REFUSED';
        throw err;
      }),
    ).toEqual({
      needsRepatch: true,
      version: undefined,
    });
    expect(() =>
      isNeedsRepatch('/app/resources', () => {
        throw new Error('ENOENT');
      }),
    ).toThrow('ENOENT');
  });

  it('includes OneDrive Desktop and Start Menu subfolder in Windows shortcut targets', () => {
    const targets = defaultWindowsShortcutTargets(
      {
        OneDrive: 'C:\\Users\\Alice\\OneDrive',
        APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
      },
      'C:\\Users\\Alice',
    );
    expect(targets).toContain(path.resolve('C:\\Users\\Alice\\Desktop\\Antigravity.lnk'));
    expect(targets).toContain(path.resolve('C:\\Users\\Alice\\OneDrive\\Desktop\\Antigravity.lnk'));
    expect(targets).toContain(
      path.resolve('C:\\Users\\Alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity.lnk'),
    );
    expect(targets).toContain(
      path.resolve(
        'C:\\Users\\Alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity\\Antigravity.lnk',
      ),
    );
  });
});
