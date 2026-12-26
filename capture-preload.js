const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('capture', {
  getStream: () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }),
  sendData: (data) => ipcRenderer.send('capture:data', data)
});