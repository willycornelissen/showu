'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('showu', {
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  chooseOutputDir: () => ipcRenderer.invoke('app:choose-output-dir'),
  startRecording: () => ipcRenderer.invoke('recording:start'),
  writeChunk: (sessionId, data) => ipcRenderer.invoke('recording:chunk', { sessionId, data }),
  finishRecording: (payload) => ipcRenderer.invoke('recording:finish', payload),
  discardRecording: (sessionId) => ipcRenderer.invoke('recording:discard', sessionId),
  openFile: (filePath) => ipcRenderer.invoke('app:open-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('app:show-in-folder', filePath),
  copyText: (text) => ipcRenderer.invoke('app:copy-text', text),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  restoreWindow: () => ipcRenderer.invoke('window:restore'),
  notifyState: (payload) => ipcRenderer.send('recording:state-changed', payload),
  resolveSourcePicker: (requestId, sourceId) =>
    ipcRenderer.send('source-picker:resolve', { requestId, sourceId }),

  onExportProgress: (cb) => subscribe('export:progress', cb),
  onTrayAction: (cb) => subscribe('tray:action', cb),
  onOpenSourcePicker: (cb) => subscribe('source-picker:open', cb),
});
