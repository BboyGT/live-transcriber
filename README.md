# Live Transcriber

Live transcription overlay for Electron using a local Whisper model instead of Chromium's failing speech service.

## What changed

The old build depended on Web Speech / `SpeechRecognition`, which failed with Chromium `network` errors and could not be trusted for real-time desktop transcription.

The app now uses:

- A selectable live audio input device
- A local Whisper worker powered by `@xenova/transformers`
- A chunked audio pipeline at 16 kHz for lower-latency transcription
- Overlay status updates that reflect model loading, listening, and transcription state

## Setup

```bash
npm install
npm start
```

Requires Node.js 18+ and npm.

## First run

On the first launch, the app downloads the Whisper model files it needs for local transcription. This can take a bit depending on your connection. After that, the browser cache should keep the model available for faster startup.

## How to transcribe system audio

Whisper transcribes whatever input device you select in the app.

### Windows

1. Install VB-Audio Virtual Cable or another loopback-capable virtual device.
2. Set playback output to `CABLE Input`.
3. In Windows sound settings, set the recording/input device to `CABLE Output`.
4. In the app, choose `CABLE Output`.
5. Start capture.

### macOS

1. Install BlackHole.
2. Route playback into BlackHole.
3. Make BlackHole your active input device.
4. In the app, choose the BlackHole input.
5. Start capture.

## Notes

- The first usable transcript will appear only after the local model finishes loading.
- `Xenova/whisper-tiny.en` is currently used for speed, so the best results are for English speech.
- The overlay still receives transcript and status events over Electron IPC.
