// Bronze — Electron main process.
//
// Owns: the window, the camera permission (camera only, own page only), the
// SmartSpectra IPC binding, and the few things kept on disk (an encrypted API
// key, two settings, your best take). Nothing else is stored.

'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, session, ipcMain, safeStorage, dialog, shell, systemPreferences } = require('electron');

// Node throws on an unhandled promise rejection by default. If that happens
// while the SmartSpectra native layer (koffi) is running a callback, the throw
// can't be caught there and aborts the whole app (seen after the SDK stops).
// Log it instead; the renderer already shows SDK errors to the player.
process.on('unhandledRejection', (e) => console.error('[main] unhandled rejection:', e?.stack || e));
process.on('uncaughtException', (e) => console.error('[main] uncaught exception:', e?.stack || e));

// Packaged builds ship the native runtime as an extra resource (a .dylib/.dll
// cannot be loaded from inside app.asar). Point the binding at it before require.
if (app.isPackaged) {
  const LIB = { darwin: 'libsmartspectra_capi.dylib', win32: 'smartspectra_capi.dll', linux: 'libsmartspectra_capi.so' }[process.platform];
  if (LIB) process.env.SMARTSPECTRA_CAPI_PATH = path.join(process.resourcesPath, 'smartspectra', LIB);
}

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

const ROOT = path.join(__dirname, '..', '..');
const argv = process.argv.slice(1);
const flag = (name) => argv.some((a) => a === `--${name}`);
const opt = (name) => { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

// Lets the automated smoke test run in an isolated profile.
if (opt('user-data')) app.setPath('userData', path.resolve(opt('user-data')));

const files = {
  key: () => path.join(app.getPath('userData'), 'presage-key.bin'),
  settings: () => path.join(app.getPath('userData'), 'settings.json'),
  best: () => path.join(app.getPath('userData'), 'best-take.json'),
};

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

function loadKey() {
  if (process.env.PRESAGE_API_KEY) return { key: process.env.PRESAGE_API_KEY.trim(), source: 'env' };
  try {
    const buf = fs.readFileSync(files.key());
    if (safeStorage.isEncryptionAvailable()) return { key: safeStorage.decryptString(buf), source: 'saved' };
  } catch { /* none saved */ }
  return { key: null, source: null };
}

function registerIpc() {
  ipcMain.handle('bronze:key:get', () => loadKey());
  ipcMain.handle('bronze:key:save', (_e, key) => {
    if (typeof key !== 'string' || key.trim().length < 8) throw new Error('That does not look like an API key.');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('OS encryption is unavailable, so the key cannot be saved. Set PRESAGE_API_KEY instead.');
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(files.key(), safeStorage.encryptString(key.trim()));
    return true;
  });
  ipcMain.handle('bronze:settings:get', () => readJson(files.settings(), { muted: false }));
  ipcMain.handle('bronze:settings:set', (_e, s) => {
    const clean = { muted: !!s?.muted };
    writeJson(files.settings(), clean);
    return clean;
  });
  ipcMain.handle('bronze:best:get', () => readJson(files.best(), null));
  ipcMain.handle('bronze:best:offer', (_e, take) => {
    const prev = readJson(files.best(), null);
    const t = { tips: Number(take?.tips) || 0, cracks: Number(take?.cracks) || 0, peakCrowd: Number(take?.peakCrowd) || 0, at: new Date().toISOString().slice(0, 10) };
    if (!prev || t.tips > prev.tips) { writeJson(files.best(), t); return { best: t, isNew: true }; }
    return { best: prev, isNew: false };
  });
  ipcMain.handle('bronze:deleteAll', () => {
    const removed = [];
    for (const f of Object.values(files)) {
      try { fs.rmSync(f()); removed.push(path.basename(f())); } catch { /* not there */ }
    }
    return removed;
  });
  ipcMain.handle('bronze:postcard:save', async (e, dataUrl) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save your postcard',
      defaultPath: path.join(app.getPath('pictures'), `bronze-postcard-${Date.now()}.png`),
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
    return filePath;
  });
  ipcMain.handle('bronze:open', (_e, which) => {
    const urls = {
      key: 'https://physiology.presagetech.com/auth/register',
      privacy: 'https://smartspectra.presagetech.com/docs/telemetry-and-privacy',
      repo: 'https://github.com/codeswithroh/bronze',
    };
    if (urls[which]) shell.openExternal(urls[which]);
  });
  // Used only by the automated smoke test to grab a screenshot.
  ipcMain.handle('bronze:capture', async (e, name) => {
    const dir = opt('shots');
    if (!dir) return null;
    const img = await BrowserWindow.fromWebContents(e.sender).webContents.capturePage();
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${name}.png`);
    fs.writeFileSync(f, img.toPNG());
    return f;
  });
  // macOS only delivers camera frames once the app has been granted access.
  ipcMain.handle('bronze:camera:ask', async () => {
    if (process.platform !== 'darwin') return { granted: true, status: 'n/a' };
    const before = systemPreferences.getMediaAccessStatus('camera');
    if (opt('shots')) console.log('[main] camera access status:', before);
    if (before === 'granted') return { granted: true, status: before };
    if (before === 'denied' || before === 'restricted') return { granted: false, status: before };
    const granted = await systemPreferences.askForMediaAccess('camera');
    return { granted, status: granted ? 'granted' : 'denied' };
  });
  ipcMain.handle('bronze:flags', () => ({
    autoplay: opt('autoplay'),      // smoke test: 'practice'
    quit: flag('quit-after'),
    diag: flag('diag'),             // log what the SDK sends, counts only
  }));
  ipcMain.on('bronze:quit', () => app.quit());
  // Once the camera has stopped, exit at once. Letting the window close
  // normally makes the SDK's main-process half destroy its native session
  // (on the closed port), and that teardown can abort the process: a crash
  // report on every quit. There's nothing left to save at this point.
  ipcMain.on('bronze:stopped', () => exitNow());
}

// app.exit() isn't quick enough: it closes the window, which starts the SDK's
// native teardown on a worker thread, and Node then aborts when that work
// finishes inside its own cleanup (koffi, "FATAL ERROR ... napi_throw").
// Everything worth keeping is already on disk, so end the process outright.
function exitNow() {
  try { session.defaultSession.flushStorageData(); } catch { /* nothing to flush */ }
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), 150);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#151325',
    title: 'Bronze',
    show: !flag('hidden'),
    webPreferences: {
      preload: path.join(ROOT, 'dist', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  bindSmartSpectraIpc(win);
  // Closing (or quitting) while the camera runs: let the renderer stop the
  // SmartSpectra session first. Tearing the native SDK down mid-frame aborts
  // the process. Give it 2 s, then close regardless.
  win.on('close', (e) => {
    if (win.stopped || win.webContents.isDestroyed()) return;
    e.preventDefault();
    win.webContents.send('bronze:stop');
    setTimeout(exitNow, 2000);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query: { off: opt('off') || '' } });
  if (opt('shots')) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
    win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer gone]', d.reason));
  }
  if (process.env.BRONZE_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(() => {
  // Camera only (no microphone), and only for our own bundled page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    const types = (details && details.mediaTypes) || [];
    callback(permission === 'media' && types.length === 1 && types[0] === 'video' && url.startsWith('file://'));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => permission === 'media' && String(origin).startsWith('file://'));
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => app.quit());
