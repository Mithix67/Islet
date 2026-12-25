const { contextBridge, ipcRenderer } = require('electron');

function on(channel, callback) {
  ipcRenderer.on(channel, (_event, payload) => {
    callback(payload);
  });
}

contextBridge.exposeInMainWorld('island', {
  onStats: (callback) => on('stats', callback),
  onMedia: (callback) => on('media', callback),
  onAudio: (callback) => on('audio', callback),
  onSystem: (callback) => on('system', callback),
  onWeather: (callback) => on('weather', callback),
  onSettings: (callback) => on('settings', callback),
  onToggle: (callback) => on('ui:toggle', callback),
  onExpand: (callback) => on('ui:expand', callback),
  onCollapse: (callback) => on('ui:collapse', callback),

  setInteractive: (value) => ipcRenderer.send('ui:interactive', Boolean(value)),
  setExpanded: (value) => ipcRenderer.send('ui:expanded', Boolean(value)),
  setActiveTab: (tab) => ipcRenderer.send('ui:active-tab', String(tab)),
  moveBy: (dx, dy) => ipcRenderer.send('ui:move-by', { dx, dy }),
  dragEnd: () => ipcRenderer.send('ui:drag-end'),

  mediaCommand: (cmd) => ipcRenderer.send('media:command', cmd),
  audioCommand: (payload) => ipcRenderer.invoke('audio:command', payload),
  systemCommand: (payload) => ipcRenderer.invoke('system:command', payload),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (partial) => ipcRenderer.invoke('settings:set', partial),
  openLogs: () => ipcRenderer.send('app:open-logs'),

  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  onUpdateStatus: (callback) => on('update:status', callback),
  reportError: (message) => ipcRenderer.invoke('renderer:error', String(message))
});
