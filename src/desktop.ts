/** Custom-model integration installed alongside the current vendor desktop runtime. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, Notification as ElectronNotification, session } from 'electron';
import { registerCustomModelHandlers } from './customIpc';
import {
  getProxyPort,
  getUiMitmToken,
  setCompactionNotifier,
  setLanguageServerPortResolver,
  stopProxy,
} from './proxy';

let installed = false;

export function install(getLanguageServerPort: () => number): void {
  if (installed) return;
  installed = true;
  setLanguageServerPortResolver(getLanguageServerPort);
  if (typeof setCompactionNotifier === 'function') {
    setCompactionNotifier((event) => {
      const label = event.modelName || (event.isCustom ? 'Custom model' : 'Antigravity');
      try {
        const Notif = ElectronNotification as unknown as
          | { isSupported?: () => boolean; new (opts: { title: string; body: string }): { show(): void } }
          | undefined;
        if (Notif && typeof Notif.isSupported === 'function' && Notif.isSupported()) {
          new Notif({
            title: 'Antigravity · Auto-Compacting',
            body: `Summarizing earlier context using ${label}.`,
          }).show();
        }
      } catch {
        /* OS notification may be unavailable in headless sessions. */
      }
      try {
        if (BrowserWindow && typeof BrowserWindow.getAllWindows === 'function') {
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) win.webContents.send('agy:compaction-event', event);
          }
        }
      } catch {
        /* Window broadcast is best-effort. */
      }
    });
  }
  registerCustomModelHandlers();

  // Registered before the vendor's ready callback, without replacing its startup,
  // updater, WSL integration, certificate policy, or window configuration.
  void app.whenReady().then(() => {
    const webRequest = session.defaultSession.webRequest;
    const rawOnBeforeRequest = webRequest.onBeforeRequest.bind(webRequest);
    type OnBeforeRequestDetails = { url: string };
    type OnBeforeRequestCallback = (response: { cancel?: boolean; redirectURL?: string }) => void;
    type OnBeforeRequestListener = (details: OnBeforeRequestDetails, callback: OnBeforeRequestCallback) => void;
    type WebRequestFilter = { urls?: string[] };
    let chainedListener: OnBeforeRequestListener | null = null;
    let chainedFilterUrls: string[] | null = null;

    const matchesFilter = (url: string, patterns: string[] | null): boolean => {
      if (!patterns || patterns.length === 0) return true;
      for (const pattern of patterns) {
        if (pattern === '<all_urls>' || pattern === '*://*/*') return true;
        const regexStr = '^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$';
        if (new RegExp(regexStr).test(url)) return true;
      }
      return false;
    };

    const passThrough = (details: OnBeforeRequestDetails, callback: OnBeforeRequestCallback): void => {
      if (chainedListener && matchesFilter(details.url, chainedFilterUrls)) {
        chainedListener(details, callback);
      } else {
        callback({});
      }
    };

    const addonListener: OnBeforeRequestListener = (details, callback) => {
      const proxyPort = getProxyPort();
      const lsPort = getLanguageServerPort();
      if (!proxyPort || !lsPort) return passThrough(details, callback);
      let url: URL;
      try {
        url = new URL(details.url);
      } catch {
        return passThrough(details, callback);
      }
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        Number(url.port) !== lsPort
      ) {
        return passThrough(details, callback);
      }
      if (/(?:\/|\.)LanguageServerService\/SetCloudCodeURL$/.test(url.pathname)) {
        callback({ cancel: true });
      } else if (/(?:\/|\.)LanguageServerService\/GetAvailableModels$/.test(url.pathname)) {
        callback({
          redirectURL: `http://127.0.0.1:${proxyPort}/GetAvailableModels?ls=${encodeURIComponent(details.url)}`,
        });
      } else if (url.pathname === '/main.js') {
        const token = typeof getUiMitmToken === 'function' ? getUiMitmToken() : '';
        const proto = url.protocol === 'http:' ? 'http' : 'https';
        callback({
          redirectURL: token
            ? `http://127.0.0.1:${proxyPort}/_ui/main.js?t=${encodeURIComponent(token)}&p=${proto}`
            : `http://127.0.0.1:${proxyPort}/_ui/main.js?p=${proto}`,
        });
      } else {
        passThrough(details, callback);
      }
    };

    rawOnBeforeRequest(addonListener as Parameters<typeof webRequest.onBeforeRequest>[0]);

    // Electron only keeps one onBeforeRequest listener per session; wrap registration
    // so a later vendor listener chains after our non-matching pass-through instead of
    // overwriting MITM / GetAvailableModels / SetCloudCodeURL interception.
    try {
      webRequest.onBeforeRequest = ((
        filterOrListener: WebRequestFilter | OnBeforeRequestListener | null,
        maybeListener?: OnBeforeRequestListener | null,
      ) => {
        if (typeof filterOrListener === 'function') {
          chainedFilterUrls = null;
          chainedListener = filterOrListener;
        } else if (filterOrListener === null) {
          chainedFilterUrls = null;
          chainedListener = null;
          // A vendor call to onBeforeRequest(null) must actually unregister the
          // listener. Our wrapper stays installed and re-adds the addon listener
          // on the next real registration.
          rawOnBeforeRequest(null as unknown as Parameters<typeof webRequest.onBeforeRequest>[0]);
          return;
        } else {
          chainedFilterUrls = Array.isArray(filterOrListener?.urls) ? filterOrListener.urls : null;
          chainedListener = maybeListener ?? null;
        }
        rawOnBeforeRequest(addonListener as Parameters<typeof webRequest.onBeforeRequest>[0]);
      }) as typeof webRequest.onBeforeRequest;
    } catch {
      // If onBeforeRequest is non-writable, addonListener is still registered.
    }
  });

  app.on('browser-window-created', (_event, win) => {
    win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3 || win.isDestroyed()) return;
      console.error('[Model Patch] Desktop page failed to load:', code, description);
      dialog.showErrorBox(
        'Antigravity could not load',
        `${description} (${code})\n\nCheck the Electron and language-server logs. ` +
          'If this began after an update, reinstall a clean vendor build and run the patch preflight again.',
      );
    });
    win.webContents.on('preload-error', (_event, _preload, error) => {
      console.error('[Model Patch] Preload failed:', error);
    });
  });

  let postUpdateSpawned = false;
  const spawnPostUpdateWatcherIfPending = (): void => {
    if (postUpdateSpawned || (process.platform !== 'win32' && process.platform !== 'linux')) return;
    try {
      const pendingDir =
        process.platform === 'win32'
          ? path.join(
              process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
              'antigravity-updater',
              'pending',
            )
          : path.join(
              process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'),
              'antigravity-updater',
              'pending',
            );
      if (!fs.existsSync(pendingDir)) return;
      const entries = fs.readdirSync(pendingDir);
      const pendingPattern =
        process.platform === 'win32' ? /\.(?:exe|json)$/i : /\.(?:AppImage|deb|rpm|tar\.gz|json)$/i;
      const pendingFiles = entries.filter((name) => pendingPattern.test(name));
      if (pendingFiles.length === 0) return;

      const originFile = path.join(os.homedir(), '.gemini', 'antigravity', 'addon_origin.json');
      if (!fs.existsSync(originFile)) return;
      const origin = JSON.parse(fs.readFileSync(originFile, 'utf8')) as {
        repoDir?: string;
        nodePath?: string;
        resources?: string;
      };
      if (!origin?.repoDir || !origin?.nodePath) return;
      const scriptPath = path.join(origin.repoDir, 'scripts', 'post-update-repatch.mjs');
      if (!fs.existsSync(scriptPath) || !fs.existsSync(origin.nodePath)) return;
      const targetResources = process.resourcesPath || origin.resources;
      if (!targetResources) return;

      // Ignore stale updater cache files left behind after an update already installed.
      const asarPath = path.join(targetResources, 'app.asar');
      if (fs.existsSync(asarPath)) {
        const asarMtimeMs = fs.statSync(asarPath).mtimeMs;
        const hasFreshPending = pendingFiles.some((name) => {
          try {
            return fs.statSync(path.join(pendingDir, name)).mtimeMs > asarMtimeMs + 1000;
          } catch {
            return false;
          }
        });
        if (!hasFreshPending) return;
      }

      postUpdateSpawned = true;
      const child = spawn(origin.nodePath, [scriptPath, '--watch-update', '--resources', targetResources], {
        cwd: origin.repoDir,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    } catch {
      /* Never block app quit if post-update watcher cannot be spawned. */
    }
  };

  let proxyStopped = false;
  let stoppingProxy = false;
  app.on('will-quit', (event?: { preventDefault?: () => void }) => {
    spawnPostUpdateWatcherIfPending();
    if (proxyStopped) return;
    if (stoppingProxy) {
      event?.preventDefault?.();
      return;
    }
    stoppingProxy = true;
    if (event?.preventDefault) {
      event.preventDefault();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (timer !== undefined && typeof clearTimeout === 'function') {
          clearTimeout(timer);
          timer = undefined;
        }
        if (proxyStopped) return;
        proxyStopped = true;
        app.quit?.();
      };
      if (typeof setTimeout === 'function') {
        timer = setTimeout(finish, 5000);
      }
      void Promise.resolve(stopProxy())
        .catch(() => {})
        .finally(finish);
    } else {
      proxyStopped = true;
      void Promise.resolve(stopProxy()).catch(() => {});
    }
  });
}
