const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  getPlatform:      () => ipcRenderer.invoke('get-platform'),
  showOverlay:      () => ipcRenderer.invoke('show-overlay'),
  hideOverlay:      () => ipcRenderer.invoke('hide-overlay'),
  sendTranscript:   (payload) => ipcRenderer.send('transcript-line', payload),
})
