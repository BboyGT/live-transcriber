import { env, pipeline } from '../node_modules/@xenova/transformers/dist/transformers.min.js'

env.allowLocalModels = true
env.useBrowserCache = true
env.backends.onnx.wasm.numThreads = 1

const MODEL_ID = 'Xenova/whisper-tiny.en'

let transcriberPromise = null

self.onmessage = async (event) => {
  const message = event.data

  if (message.type === 'init') {
    try {
      await getTranscriber()
      self.postMessage({ type: 'ready' })
    } catch (error) {
      self.postMessage({ type: 'error', error: formatError(error) })
    }
    return
  }

  if (message.type === 'transcribe') {
    try {
      const transcriber = await getTranscriber()
      const result = await transcriber(message.audio, {
        language: 'english',
        task: 'transcribe',
        return_timestamps: false,
      })

      self.postMessage({
        type: 'result',
        id: message.id,
        text: result.text || '',
      })
    } catch (error) {
      self.postMessage({ type: 'error', error: formatError(error) })
    }
  }
}

async function getTranscriber() {
  if (!transcriberPromise) {
    self.postMessage({ type: 'status', text: 'Loading local Whisper model...' })

    transcriberPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      quantized: true,
      progress_callback: (progress) => {
        const label = buildProgressLabel(progress)
        if (label) {
          self.postMessage({ type: 'status', text: label })
        }
      },
    }).then((instance) => {
      self.postMessage({ type: 'status', text: 'Local Whisper model ready' })
      return instance
    })
  }

  return transcriberPromise
}

function buildProgressLabel(progress) {
  if (!progress) {
    return ''
  }

  if (typeof progress.progress === 'number') {
    const percent = Math.round(progress.progress)
    return `Downloading model... ${percent}%`
  }

  if (progress.status === 'progress' && progress.file) {
    return `Downloading ${progress.file}...`
  }

  if (progress.status) {
    return `${capitalize(progress.status)}...`
  }

  return ''
}

function formatError(error) {
  const text = error?.message || String(error)
  if (text.includes('fetch')) {
    return 'Could not download the local Whisper model. Check your internet connection and try again.'
  }
  return text
}

function capitalize(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : ''
}
