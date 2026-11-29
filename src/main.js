'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeImage,
  session,
  shell,
} = require('electron');

const { exportWebmToMp4 } = require('./exporter');
const { createStateIconPng } = require('./icons');
const { buildOutputPath, resolveDesktopDir } = require('./output-paths');
const pkg = require('../package.json');

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}

const IS_SMOKE_TEST = process.env.SHOWU_SMOKE_TEST === '1';
const ALLOWED_MEDIA_PERMISSIONS = new Set([
  'media',
  'display-capture',
  'audioCapture',
  'videoCapture',
]);

let mainWindow = null;
let tray = null;
let defaultDesktopDir = '';
let activeSession = null;
const pendingPickerResolvers = new Map();

function createNativeIcon(state, size) {
  const pngBuffer = createStateIconPng(state, size);
  return nativeImage.createFromBuffer(pngBuffer);
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function restoreMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function updateTrayUI(state = 'idle', elapsedText = '00:00') {
  if (!tray || tray.isDestroyed()) return;

  const iconState =
    state === 'recording' ? 'recording' : state === 'paused' ? 'paused' : 'idle';
  tray.setImage(createNativeIcon(iconState, 24));

  let tooltip = 'ShowU — Ready';
  if (state === 'recording') tooltip = `ShowU — Recording (${elapsedText})`;
  else if (state === 'paused') tooltip = `ShowU — Paused (${elapsedText})`;
  else if (state === 'exporting') tooltip = 'ShowU — Exporting MP4...';
  else if (state === 'countdown') tooltip = 'ShowU — Starting...';
  tray.setToolTip(tooltip);

  const isActive = state === 'recording' || state === 'paused';
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show ShowU',
      click: () => {
        restoreMainWindow();
        sendToRenderer('tray:action', 'show');
      },
    },
    { type: 'separator' },
    {
      label: state === 'paused' ? 'Resume Recording' : 'Pause Recording',
      enabled: isActive,
      click: () => sendToRenderer('tray:action', 'toggle-pause'),
    },
    {
      label: 'Stop & Save MP4',
      enabled: isActive,
      click: () => {
        restoreMainWindow();
        sendToRenderer('tray:action', 'stop');
      },
    },
    { type: 'separator' },
    {
      label: 'Quit ShowU',
      click: () => app.quit(),
    },
  ]);
  tray.setContextMenu(menu);
}

function setupTray() {
  if (IS_SMOKE_TEST) return;
  try {
    tray = new Tray(createNativeIcon('idle', 24));
    tray.on('click', () => restoreMainWindow());
    updateTrayUI('idle', '00:00');
  } catch (err) {
    console.warn('Tray initialization skipped:', err.message);
    tray = null;
  }
}

function setupPermissionsAndDisplayMedia() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_MEDIA_PERMISSIONS.has(permission);
  });

  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_MEDIA_PERMISSIONS.has(permission));
  });

  defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
      });

      if (!sources || sources.length === 0) {
        callback({});
        return;
      }

      if (sources.length === 1) {
        callback({ video: sources[0] });
        return;
      }

      if (!mainWindow || mainWindow.isDestroyed()) {
        callback({ video: sources[0] });
        return;
      }

      const requestId = crypto.randomBytes(6).toString('hex');
      const selectedId = await new Promise((resolve) => {
        pendingPickerResolvers.set(requestId, resolve);
        sendToRenderer('source-picker:open', {
          requestId,
          sources: sources.map((s) => ({
            id: s.id,
            name: s.name,
            thumbnail: s.thumbnail.toDataURL(),
          })),
        });
      });

      if (!selectedId) {
        callback({});
        return;
      }

      const chosen = sources.find((s) => s.id === selectedId);
      callback(chosen ? { video: chosen } : {});
    } catch (err) {
      console.error('Display media request error:', err);
      callback({});
    }
  });
}

function writeBufferToStream(stream, buf) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      stream.removeListener('error', onError);
      stream.removeListener('drain', onDrain);
    };

    stream.once('error', onError);
    const ok = stream.write(buf);
    if (ok) {
      cleanup();
      resolve();
    } else {
      stream.once('drain', onDrain);
    }
  });
}

function closeStream(stream) {
  return new Promise((resolve, reject) => {
    if (!stream || stream.destroyed) {
      resolve();
      return;
    }
    const onFinish = () => {
      cleanup();
      resolve();
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      stream.removeListener('finish', onFinish);
      stream.removeListener('error', onError);
    };
    stream.once('finish', onFinish);
    stream.once('error', onError);
    stream.end();
  });
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort temp cleanup
  }
}

async function cleanupActiveSession() {
  if (!activeSession) return;
  const sess = activeSession;
  activeSession = null;
  try {
    await sess.writeChain;
  } catch {
    // Ignore pending write error during cleanup
  }
  try {
    sess.stream.destroy();
  } catch {
    // Ignore destroy error
  }
  safeUnlink(sess.tempPath);
}

function setupIpcHandlers() {
  ipcMain.handle('app:get-config', () => ({
    desktopDir: defaultDesktopDir,
    version: pkg.version,
  }));

  ipcMain.handle('app:choose-output-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Output Folder',
      defaultPath: defaultDesktopDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.handle('app:open-file', async (_ev, filePath) => {
    if (!filePath) return '';
    return shell.openPath(filePath);
  });

  ipcMain.handle('app:show-in-folder', (_ev, filePath) => {
    if (!filePath) return;
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('app:copy-text', (_ev, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  ipcMain.handle('window:minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
  });

  ipcMain.handle('window:restore', () => {
    restoreMainWindow();
  });

  ipcMain.on('recording:state-changed', (_ev, payload) => {
    const state = (payload && payload.state) || 'idle';
    const elapsedText = (payload && payload.elapsedText) || '00:00';
    updateTrayUI(state, elapsedText);
  });

  ipcMain.on('source-picker:resolve', (_ev, { requestId, sourceId }) => {
    const resolver = pendingPickerResolvers.get(requestId);
    if (resolver) {
      pendingPickerResolvers.delete(requestId);
      resolver(sourceId || null);
    }
  });

  ipcMain.handle('recording:start', async () => {
    await cleanupActiveSession();
    const id = crypto.randomBytes(8).toString('hex');
    const tempPath = path.join(os.tmpdir(), `showu-${Date.now()}-${id}.webm`);
    const stream = fs.createWriteStream(tempPath);

    activeSession = {
      id,
      tempPath,
      stream,
      bytesWritten: 0,
      writeChain: Promise.resolve(),
    };
    return id;
  });

  ipcMain.handle('recording:chunk', async (_ev, { sessionId, data }) => {
    if (!activeSession || activeSession.id !== sessionId) {
      return 0;
    }
    const sess = activeSession;
    const buf = Buffer.from(data);
    sess.writeChain = sess.writeChain.then(async () => {
      if (buf.length > 0) {
        await writeBufferToStream(sess.stream, buf);
        sess.bytesWritten += buf.length;
      }
    });
    await sess.writeChain;
    return sess.bytesWritten;
  });

  ipcMain.handle('recording:finish', async (_ev, payload) => {
    const { sessionId, fps, hasAudio, durationSec, outputDir } = payload || {};
    if (!activeSession || activeSession.id !== sessionId) {
      throw new Error('No active recording session found.');
    }
    const sess = activeSession;
    activeSession = null;

    restoreMainWindow();

    try {
      await sess.writeChain;
      await closeStream(sess.stream);

      const stat = fs.existsSync(sess.tempPath) ? fs.statSync(sess.tempPath) : null;
      if (!stat || stat.size === 0) {
        throw new Error('Recorded stream is empty (0 bytes).');
      }

      const targetDir = outputDir && fs.existsSync(outputDir) ? outputDir : defaultDesktopDir;
      const outputPath = buildOutputPath(targetDir);

      const result = await exportWebmToMp4({
        inputPath: sess.tempPath,
        outputPath,
        fps: fps || 30,
        hasAudio: Boolean(hasAudio),
        durationSec: Number(durationSec) || 0,
        onProgress: (pct) => sendToRenderer('export:progress', pct),
      });

      restoreMainWindow();
      return {
        ...result,
        durationSec: Number(durationSec) || 0,
      };
    } finally {
      safeUnlink(sess.tempPath);
    }
  });

  ipcMain.handle('recording:discard', async (_ev, sessionId) => {
    if (activeSession && activeSession.id === sessionId) {
      await cleanupActiveSession();
    }
    return true;
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 640,
    title: 'ShowU',
    backgroundColor: '#0b0d14',
    show: !IS_SMOKE_TEST,
    icon: createNativeIcon('app', 128),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(null);

  const rendererErrors = [];
  if (IS_SMOKE_TEST) {
    mainWindow.webContents.on('console-message', (ev, levelOrDetails, maybeMessage) => {
      if (ev && typeof ev.level === 'string') {
        if (ev.level === 'error') rendererErrors.push(ev.message);
      } else if (typeof levelOrDetails === 'number' && levelOrDetails >= 3) {
        rendererErrors.push(maybeMessage);
      }
    });
    mainWindow.webContents.on('did-fail-load', (_ev, code, desc) => {
      rendererErrors.push(`did-fail-load ${code}: ${desc}`);
    });
    mainWindow.webContents.on('render-process-gone', (_ev, details) => {
      rendererErrors.push(`render-process-gone: ${details.reason}`);
    });
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  if (IS_SMOKE_TEST) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const check = await mainWindow.webContents.executeJavaScript(`
            (() => {
              const canvas = document.getElementById('preview-canvas');
              const codecs = [
                'video/webm;codecs=vp8,opus',
                'video/webm;codecs=vp9,opus',
                'video/webm;codecs=h264,opus',
                'video/webm;codecs=vp8',
                'video/webm'
              ];
              const supported = codecs.filter((c) => window.MediaRecorder && MediaRecorder.isTypeSupported(c));
              return {
                hasBridge: typeof window.showu === 'object' && window.showu !== null,
                hasCanvas: Boolean(canvas),
                hasShowUMath: typeof window.ShowUMath === 'object',
                supportedCodecs: supported,
                title: document.title
              };
            })();
          `);

          const ok =
            check.hasBridge &&
            check.hasCanvas &&
            check.hasShowUMath &&
            check.supportedCodecs.length > 0 &&
            rendererErrors.length === 0;

          console.log(JSON.stringify({ ok, check, rendererErrors }, null, 2));
          app.exit(ok ? 0 : 1);
        } catch (err) {
          console.error('Smoke test failed:', err);
          app.exit(1);
        }
      }, 600);
    });
  }

  mainWindow.on('closed', () => {
    for (const resolve of pendingPickerResolvers.values()) {
      resolve(null);
    }
    pendingPickerResolvers.clear();
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  defaultDesktopDir = resolveDesktopDir(app.getPath('desktop'));
  setupPermissionsAndDisplayMedia();
  setupIpcHandlers();
  createMainWindow();
  setupTray();
});

app.on('before-quit', async () => {
  await cleanupActiveSession();
});

app.on('window-all-closed', () => {
  app.quit();
});
