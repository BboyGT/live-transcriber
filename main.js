const { app, BrowserWindow, ipcMain, screen } = require('electron')
const path = require('path')
const os = require('os')

let mainWindow = null
let overlayWindow = null

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 620,
    minWidth: 720,
    minHeight: 500,
    backgroundColor: '#0a0a0a',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  mainWindow.on('closed', () => {
    mainWindow = null
    if (overlayWindow) overlayWindow.close()
  })
}

function createOverlayWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize

  overlayWindow = new BrowserWindow({
    width: 520,
    height: 160,
    x: Math.round(sw / 2 - 260),
    y: sh - 200,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-overlay.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  overlayWindow.loadFile(path.join(__dirname, 'overlay', 'index.html'))

  overlayWindow.on('closed', () => {
    overlayWindow = null
  })
}

ipcMain.handle('get-platform', () => os.platform())

ipcMain.handle('show-overlay', () => {
  if (!overlayWindow) createOverlayWindow()
  else overlayWindow.show()
})

ipcMain.handle('hide-overlay', () => {
  if (overlayWindow) overlayWindow.hide()
})

ipcMain.on('transcript-line', (_, payload) => {
  if (overlayWindow) overlayWindow.webContents.send('transcript-line', payload)
})

ipcMain.on('close-overlay', () => {
  if (overlayWindow) overlayWindow.hide()
})

app.whenReady().then(() => {
  createMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
