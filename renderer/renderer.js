const canvas = document.getElementById('waveform')
const ctx = canvas.getContext('2d')
const btnStart = document.getElementById('btn-start')
const btnStop = document.getElementById('btn-stop')
const btnClear = document.getElementById('btn-clear')
const btnCopy = document.getElementById('btn-copy')
const btnRefresh = document.getElementById('btn-refresh')
const inputDeviceSelect = document.getElementById('input-device')
const liveDot = document.getElementById('live-dot')
const statusBadge = document.getElementById('status-badge')
const sourceBadge = document.getElementById('source-badge')
const macNotice = document.getElementById('mac-notice')
const windowsNotice = document.getElementById('windows-notice')
const errorMsg = document.getElementById('error-msg')
const transcriptBox = document.getElementById('transcript-box')
const mPeak = document.getElementById('m-peak')
const mRms = document.getElementById('m-rms')
const mSr = document.getElementById('m-sr')
const mLines = document.getElementById('m-lines')

const TARGET_SAMPLE_RATE = 16000
const CHUNK_SECONDS = 2.4
const STRIDE_SECONDS = 0.4
const MAX_BUFFER_SECONDS = 20
const MIN_FINAL_SECONDS = 1.0
const WORKER_PATH = './transcriber-worker.js'
const VIRTUAL_INPUT_HINTS = ['cable output', 'blackhole', 'stereo mix', 'monitor', 'loopback']

let platform = 'win32'
let audioCtx = null
let analyser = null
let freqAnalyser = null
let processorNode = null
let silentGainNode = null
let animId = null
let stream = null
let resizeHandler = null
let selectedInputId = 'default'
let availableInputs = []
let isRunning = false
let lineCount = 0
let transcript = []
let pcmBuffer = new Float32Array(0)
let nextChunkStart = 0
let worker = null
let workerReady = false
let workerBusy = false
let workerLoadFailed = false
let workerProgressLabel = 'Initializing local model...'
let chunkSequence = 0
let lastFinalText = ''
let transcriptionTimer = null

async function init() {
  platform = await window.electronAPI.getPlatform()

  resizeCanvas()
  resizeHandler = () => resizeCanvas()
  window.addEventListener('resize', resizeHandler)
  drawIdle()

  if (platform === 'darwin') {
    macNotice.style.display = 'block'
  } else {
    windowsNotice.style.display = 'block'
  }

  btnStart.addEventListener('click', startCapture)
  btnStop.addEventListener('click', stopCapture)
  btnClear.addEventListener('click', clearTranscript)
  btnCopy.addEventListener('click', copyTranscript)
  btnRefresh.addEventListener('click', () => refreshAudioInputs({ requestPermission: true }))
  inputDeviceSelect.addEventListener('change', () => {
    selectedInputId = inputDeviceSelect.value
    sourceBadge.textContent = getSelectedInputName()
  })

  setStatusLine('[Initializing local transcription model...]')
  setupWorker()
  await refreshAudioInputs()
  syncStartAvailability()
}

function setupWorker() {
  worker = new Worker(WORKER_PATH, { type: 'module' })

  worker.onmessage = (event) => {
    const message = event.data

    if (message.type === 'status') {
      workerProgressLabel = message.text
      publishStatus(message.text)
      replaceInitializationLine(`[${message.text}]`)
      return
    }

    if (message.type === 'ready') {
      workerReady = true
      workerLoadFailed = false
      workerProgressLabel = 'Local model ready'
      replaceInitializationLine('[Local transcription ready]')
      showError('')
      syncStartAvailability()
      return
    }

    if (message.type === 'error') {
      workerReady = false
      workerLoadFailed = true
      workerBusy = false
      const text = message.error || 'Local transcription failed to load.'
      showError(text)
      publishStatus('Transcriber failed')
      addLine(text, 'final')
      syncStartAvailability()
      return
    }

    if (message.type === 'result') {
      workerBusy = false
      handleWorkerResult(message.text || '')
      trimProcessedAudio()
      pumpTranscriptionQueue()
    }
  }

  worker.onerror = (event) => {
    workerReady = false
    workerLoadFailed = true
    workerBusy = false
    const text = event.message || 'Worker crashed while loading the local transcription model.'
    showError(text)
    publishStatus('Transcriber crashed')
    addLine(text, 'final')
    syncStartAvailability()
  }

  worker.postMessage({ type: 'init' })
}

function syncStartAvailability() {
  const hasInput = availableInputs.length > 0
  btnStart.disabled = !workerReady || !hasInput || isRunning
  inputDeviceSelect.disabled = isRunning || !hasInput
  btnRefresh.disabled = isRunning
}

async function refreshAudioInputs(options = {}) {
  const { requestPermission = false } = options
  const previousSelection = selectedInputId

  btnRefresh.disabled = true
  showError(workerLoadFailed ? errorMsg.textContent : '')

  try {
    if (requestPermission) {
      const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      permissionStream.getTracks().forEach((track) => track.stop())
    }

    const devices = await navigator.mediaDevices.enumerateDevices()
    availableInputs = devices.filter((device) => device.kind === 'audioinput')
    renderInputOptions(previousSelection)
  } catch (error) {
    showError(`Could not list audio inputs: ${error.message}`)
  } finally {
    syncStartAvailability()
  }
}

function renderInputOptions(previousSelection) {
  inputDeviceSelect.innerHTML = ''

  if (availableInputs.length === 0) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = 'No audio inputs detected'
    inputDeviceSelect.appendChild(option)
    selectedInputId = ''
    sourceBadge.textContent = 'No input'
    return
  }

  const preferredInput = availableInputs.find((device) =>
    VIRTUAL_INPUT_HINTS.some((hint) => device.label.toLowerCase().includes(hint))
  )

  for (const [index, device] of availableInputs.entries()) {
    const option = document.createElement('option')
    option.value = device.deviceId || 'default'
    option.textContent = device.label || `Audio input ${index + 1}`
    inputDeviceSelect.appendChild(option)
  }

  const nextSelection =
    availableInputs.find((device) => device.deviceId === previousSelection)?.deviceId ||
    preferredInput?.deviceId ||
    availableInputs[0].deviceId

  selectedInputId = nextSelection
  inputDeviceSelect.value = nextSelection
  sourceBadge.textContent = getSelectedInputName()
}

async function startCapture() {
  showError('')
  syncStartAvailability()

  try {
    if (!workerReady) {
      throw new Error(workerProgressLabel || 'Local model is still loading.')
    }

    if (!selectedInputId) {
      throw new Error('Choose an input device before starting.')
    }

    const audioConstraints = {
      channelCount: 1,
      autoGainControl: false,
      noiseSuppression: false,
      echoCancellation: false,
    }

    if (selectedInputId !== 'default') {
      audioConstraints.deviceId = { exact: selectedInputId }
    }

    stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false })
    await go(stream, getSelectedInputName())
  } catch (error) {
    showError(error.message)
    syncStartAvailability()
  }
}

async function go(audioStream, name) {
  isRunning = true
  pcmBuffer = new Float32Array(0)
  nextChunkStart = 0
  chunkSequence = 0
  lastFinalText = ''

  audioCtx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE, latencyHint: 'interactive' })
  await audioCtx.resume()

  const source = audioCtx.createMediaStreamSource(audioStream)

  analyser = audioCtx.createAnalyser()
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = 0.55
  source.connect(analyser)

  freqAnalyser = audioCtx.createAnalyser()
  freqAnalyser.fftSize = 512
  freqAnalyser.smoothingTimeConstant = 0.35
  source.connect(freqAnalyser)

  processorNode = audioCtx.createScriptProcessor(4096, 1, 1)
  processorNode.onaudioprocess = (event) => {
    if (!isRunning) {
      return
    }

    const samples = event.inputBuffer.getChannelData(0)
    appendPcm(samples)
    pumpTranscriptionQueue()
  }

  silentGainNode = audioCtx.createGain()
  silentGainNode.gain.value = 0

  source.connect(processorNode)
  processorNode.connect(silentGainNode)
  silentGainNode.connect(audioCtx.destination)

  transcriptionTimer = window.setInterval(() => {
    pumpTranscriptionQueue()
  }, 350)

  mSr.innerHTML = `${audioCtx.sampleRate}<sup>Hz</sup>`
  removeEmptyState()
  sourceBadge.textContent = name
  statusBadge.textContent = 'Live'
  statusBadge.classList.add('active')
  liveDot.classList.add('live')
  btnStart.style.display = 'none'
  btnStop.style.display = 'inline-block'
  syncStartAvailability()

  window.electronAPI.showOverlay()
  publishStatus(`Listening on ${name}`)
  drawWaveform()
}

function appendPcm(input) {
  const output = new Float32Array(pcmBuffer.length + input.length)
  output.set(pcmBuffer, 0)
  output.set(input, pcmBuffer.length)
  pcmBuffer = output
}

function pumpTranscriptionQueue() {
  if (!isRunning || !workerReady || workerBusy) {
    return
  }

  const chunkSamples = Math.floor(CHUNK_SECONDS * TARGET_SAMPLE_RATE)
  const strideSamples = Math.floor(STRIDE_SECONDS * TARGET_SAMPLE_RATE)
  const available = pcmBuffer.length - nextChunkStart

  if (available < chunkSamples) {
    return
  }

  const start = Math.max(0, nextChunkStart - strideSamples)
  const end = nextChunkStart + chunkSamples
  const audio = pcmBuffer.slice(start, end)

  workerBusy = true
  publishStatus('Transcribing...')
  worker.postMessage(
    {
      type: 'transcribe',
      id: ++chunkSequence,
      audio,
    },
    [audio.buffer]
  )

  nextChunkStart += chunkSamples
}

function handleWorkerResult(text) {
  publishStatus(`Listening on ${getSelectedInputName()}`)

  const cleaned = normalizeText(text)
  if (!cleaned) {
    return
  }

  const deduped = dedupeChunkText(cleaned)
  if (!deduped) {
    return
  }

  addLine(deduped, 'final')
  window.electronAPI.sendTranscript({ text: deduped, type: 'final' })
  lastFinalText = cleaned
}

function stopCapture() {
  if (!isRunning) {
    return
  }

  isRunning = false

  if (transcriptionTimer) {
    window.clearInterval(transcriptionTimer)
    transcriptionTimer = null
  }

  flushTailChunk()

  if (animId) {
    cancelAnimationFrame(animId)
  }

  if (processorNode) {
    processorNode.disconnect()
    processorNode.onaudioprocess = null
  }

  if (silentGainNode) {
    silentGainNode.disconnect()
  }

  if (stream) {
    stream.getTracks().forEach((track) => track.stop())
  }

  if (audioCtx) {
    audioCtx.close()
  }

  stream = null
  analyser = null
  freqAnalyser = null
  audioCtx = null
  processorNode = null
  silentGainNode = null
  animId = null
  pcmBuffer = new Float32Array(0)
  nextChunkStart = 0
  workerBusy = false

  statusBadge.textContent = 'Idle'
  statusBadge.classList.remove('active')
  liveDot.classList.remove('live')
  btnStart.style.display = 'inline-block'
  btnStop.style.display = 'none'
  syncStartAvailability()
  sourceBadge.textContent = getSelectedInputName()
  mPeak.innerHTML = '&mdash;<sup>dB</sup>'
  mRms.innerHTML = '&mdash;<sup>dB</sup>'
  mSr.innerHTML = '&mdash;<sup>Hz</sup>'

  publishStatus('Stopped')
  window.electronAPI.hideOverlay()
  drawIdle()
}

function flushTailChunk() {
  if (!worker || !workerReady) {
    return
  }

  const remaining = pcmBuffer.length - nextChunkStart
  if (remaining < Math.floor(MIN_FINAL_SECONDS * TARGET_SAMPLE_RATE)) {
    return
  }

  const strideSamples = Math.floor(STRIDE_SECONDS * TARGET_SAMPLE_RATE)
  const start = Math.max(0, nextChunkStart - strideSamples)
  const audio = pcmBuffer.slice(start)
  worker.postMessage(
    {
      type: 'transcribe',
      id: ++chunkSequence,
      audio,
    },
    [audio.buffer]
  )
}

function trimProcessedAudio() {
  const strideSamples = Math.floor(STRIDE_SECONDS * TARGET_SAMPLE_RATE)
  const maxSamples = Math.floor(MAX_BUFFER_SECONDS * TARGET_SAMPLE_RATE)

  if (nextChunkStart <= strideSamples || pcmBuffer.length <= maxSamples) {
    return
  }

  const trimTo = Math.max(0, nextChunkStart - strideSamples)
  pcmBuffer = pcmBuffer.slice(trimTo)
  nextChunkStart -= trimTo
}

function addLine(text, type) {
  const el = document.createElement('div')
  el.className = `transcript-line ${type}`

  const time = new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  el.textContent = type === 'final' ? `[${time}] ${text}` : text
  transcriptBox.appendChild(el)
  transcriptBox.scrollTop = transcriptBox.scrollHeight

  if (type === 'final') {
    transcript.push(text)
    lineCount += 1
    mLines.textContent = String(lineCount)
  }
}

function clearTranscript() {
  transcriptBox.innerHTML = ''
  transcript = []
  lineCount = 0
  lastFinalText = ''
  mLines.textContent = '0'

  if (!isRunning) {
    insertEmptyState()
  }
}

function copyTranscript() {
  if (transcript.length === 0) {
    return
  }

  navigator.clipboard.writeText(transcript.join('\n')).then(() => {
    btnCopy.textContent = 'Copied!'
    window.setTimeout(() => {
      btnCopy.textContent = 'Copy Transcript'
    }, 1500)
  })
}

function resizeCanvas() {
  const wrap = canvas.parentElement
  canvas.width = wrap.clientWidth * devicePixelRatio
  canvas.height = wrap.clientHeight * devicePixelRatio
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  if (!isRunning) {
    drawIdle()
  }
}

function drawIdle() {
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  ctx.beginPath()
  ctx.strokeStyle = '#1e1e1e'
  ctx.lineWidth = 1
  ctx.moveTo(0, canvas.height / 2)
  ctx.lineTo(canvas.width, canvas.height / 2)
  ctx.stroke()
}

function drawWaveform() {
  if (!analyser || !freqAnalyser) {
    return
  }

  animId = requestAnimationFrame(drawWaveform)

  const buf = new Float32Array(analyser.fftSize)
  analyser.getFloatTimeDomainData(buf)

  const freqBuf = new Uint8Array(freqAnalyser.frequencyBinCount)
  freqAnalyser.getByteFrequencyData(freqBuf)

  const width = canvas.width
  const height = canvas.height
  const midY = height / 2
  const step = width / buf.length

  ctx.clearRect(0, 0, width, height)

  ctx.beginPath()
  ctx.strokeStyle = '#1a1a1a'
  ctx.lineWidth = 1
  ctx.moveTo(0, midY)
  ctx.lineTo(width, midY)
  ctx.stroke()

  const barWidth = width / freqBuf.length
  const maxBarHeight = height * 0.4

  for (let i = 0; i < freqBuf.length; i += 1) {
    const value = freqBuf[i] / 255
    const barHeight = value * maxBarHeight
    const hue = 140 + (i / freqBuf.length) * 60
    const lightness = 50 + value * 20

    ctx.fillStyle = `hsl(${hue}, 70%, ${lightness}%)`
    ctx.fillRect(i * barWidth, midY - barHeight, Math.max(barWidth - 1, 1), barHeight * 2)
  }

  ctx.beginPath()
  ctx.strokeStyle = '#00e676'
  ctx.lineWidth = 1.5 * devicePixelRatio
  ctx.shadowColor = '#00e676'
  ctx.shadowBlur = 8 * devicePixelRatio

  let peak = 0
  let sumSq = 0

  for (let i = 0; i < buf.length; i += 1) {
    const value = buf[i]
    const y = midY + value * midY * 0.85

    if (i === 0) {
      ctx.moveTo(0, y)
    } else {
      ctx.lineTo(i * step, y)
    }

    const amplitude = Math.abs(value)
    if (amplitude > peak) {
      peak = amplitude
    }
    sumSq += value * value
  }

  ctx.stroke()
  ctx.shadowBlur = 0

  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity
  const rms = Math.sqrt(sumSq / buf.length)
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity

  mPeak.innerHTML = `${formatDb(peakDb)}<sup>dB</sup>`
  mRms.innerHTML = `${formatDb(rmsDb)}<sup>dB</sup>`
}

function formatDb(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '-inf'
}

function normalizeText(text) {
  return text.replace(/\s+/g, ' ').trim()
}

function dedupeChunkText(text) {
  if (!text) {
    return ''
  }

  if (!lastFinalText) {
    return text
  }

  const currentWords = text.split(/\s+/)
  const previousWords = lastFinalText.split(/\s+/)
  const maxOverlap = Math.min(12, currentWords.length, previousWords.length)

  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    const currentPrefix = currentWords
      .slice(0, overlap)
      .map(normalizeWord)
      .join(' ')
    const previousSuffix = previousWords
      .slice(previousWords.length - overlap)
      .map(normalizeWord)
      .join(' ')

    if (currentPrefix && currentPrefix === previousSuffix) {
      return currentWords.slice(overlap).join(' ').trim()
    }
  }

  if (normalizeWord(text) === normalizeWord(lastFinalText)) {
    return ''
  }

  return text
}

function normalizeWord(word) {
  return word.toLowerCase().replace(/[^a-z0-9']/g, '')
}

function getSelectedInputName() {
  return availableInputs.find((device) => device.deviceId === selectedInputId)?.label || 'Default input'
}

function removeEmptyState() {
  const state = document.getElementById('empty-state')
  if (state) {
    state.remove()
  }
}

function insertEmptyState() {
  if (document.getElementById('empty-state')) {
    return
  }

  const state = document.createElement('div')
  state.className = 'empty-state'
  state.id = 'empty-state'
  state.innerHTML = 'Start capture to begin transcribing.<br />An always-on-top overlay will appear over your screen.'
  transcriptBox.appendChild(state)
}

function setStatusLine(text) {
  removeEmptyState()
  addLine(text, 'final')
}

function replaceInitializationLine(text) {
  const lines = Array.from(transcriptBox.querySelectorAll('.transcript-line.final'))
  const initLine = lines.find((line) => line.textContent.includes('Initializing local transcription model'))
  if (initLine) {
    initLine.textContent = text
    return
  }

  if (lines.length === 1 && lines[0].textContent.includes('Local transcription ready')) {
    lines[0].textContent = text
    return
  }
}

function publishStatus(text) {
  window.electronAPI.sendTranscript({ text, type: 'status' })
}

function showError(message) {
  errorMsg.textContent = message
  errorMsg.style.display = message ? 'inline' : 'none'
}

init()
