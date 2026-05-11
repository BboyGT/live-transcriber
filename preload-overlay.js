const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('overlayAPI', {
  onTranscriptLine: (cb) => ipcRenderer.on('transcript-line', (_, payload) => cb(payload)),
  close: () => ipcRenderer.send('close-overlay'),
})
