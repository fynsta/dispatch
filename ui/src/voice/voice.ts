import { apiBytes, apiLines, call, type ServerError } from '../api'
import { t } from '../i18n'
import worklet from './pcm-worklet.js?url&no-inline'
import type { Heard, VoiceDownload, VoiceEngine, VoiceLanguage, VoiceSession } from '../../../server/api/voice.js'

export type Listening = {
  engine: VoiceEngine
  language: VoiceLanguage
  stop: (reason?: 'stopped' | 'silence') => void
  drop: () => void
  done: Promise<void>
}

export class VoiceError extends Error {
  constructor(
    message: string,
    readonly reason: 'microphone' | 'restricted' | 'recognition' | 'no-microphone' | 'needs',
    readonly needs?: string,
  ) {
    super(message)
  }
}

declare global {
  interface Window {
    dispatchDemoAudio?: (context: AudioContext) => AudioNode
  }
}

const microphoneRefused = () => new VoiceError(t('Allow Dispatch to use the microphone.'), 'microphone')

async function allowed() {
  const { microphone, recognition } = await call('POST /api/voice/microphone')
  if (microphone === 'restricted') throw new VoiceError(t('Your organisation doesn’t let Dispatch use the microphone.'), 'restricted')
  if (microphone !== 'granted') throw microphoneRefused()
  if (recognition === 'denied' || recognition === 'restricted') throw new VoiceError(t('Allow Dispatch to recognise speech.'), 'recognition')
}

async function source(context: AudioContext): Promise<{ node: AudioNode; release: () => void }> {
  if (window.dispatchDemoAudio) return { node: window.dispatchDemoAudio(context), release: () => {} }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    const name = (e as DOMException).name
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new VoiceError(t('No microphone. Connect one, or pick it in the system’s sound settings.'), 'no-microphone')
    throw microphoneRefused()
  }
  return { node: context.createMediaStreamSource(stream), release: () => stream.getTracks().forEach((t) => t.stop()) }
}

export async function listen({ language, names, onLine, onLevel }: { language: VoiceLanguage; names: string[]; onLine: (line: Heard) => void; onLevel: (level: number) => void }): Promise<Listening> {
  await allowed()
  const dropped = new AbortController()
  let opened!: (line: VoiceSession) => void
  let refused!: (error: Error) => void
  const started = new Promise<VoiceSession>((resolve, reject) => ((opened = resolve), (refused = reject)))
  const done = apiLines('POST /api/voice/listen', { language, names }, dropped.signal, (line) => {
    if (line.id) opened(line as VoiceSession)
    else onLine(line)
  }).catch((e: ServerError) => {
    refused(e.needs ? new VoiceError(e.message, 'needs', e.needs) : e)
    if (!dropped.signal.aborted) throw e
  })
  done.catch(() => {})
  const session = await started

  const context = new AudioContext()
  let input: { node: AudioNode; release: () => void }
  try {
    await context.audioWorklet.addModule(worklet)
    input = await source(context)
  } catch (e) {
    dropped.abort()
    context.close().catch(() => {})
    throw e
  }
  const pcm = new AudioWorkletNode(context, 'pcm')
  input.node.connect(pcm)

  let waiting: Int16Array[] = []
  let sending = Promise.resolve()
  let ended = false
  const send = () => {
    if (!waiting.length) return
    const pieces = waiting
    waiting = []
    const merged = new Int16Array(pieces.reduce((n, p) => n + p.length, 0))
    let offset = 0
    for (const p of pieces) (merged.set(p, offset), (offset += p.length))
    sending = sending.then(() => apiBytes('POST /api/voice/:id/audio', { id: session.id }, merged.buffer).catch(() => {}))
  }
  pcm.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
    if (ended) return
    onLevel(data.level)
    waiting.push(new Int16Array(data.pcm))
    if (waiting.length >= 3) send()
  }

  const release = () => {
    ended = true
    pcm.port.onmessage = null
    input.node.disconnect()
    input.release()
    context.close().catch(() => {})
  }
  return {
    engine: session.engine,
    language: session.language,
    stop(reason = 'stopped') {
      if (ended) return
      release()
      send()
      sending = sending.then(() => call('POST /api/voice/:id/stop', { id: session.id }, { reason }).then(() => {}, () => {}))
    },
    drop() {
      if (!ended) release()
      dropped.abort()
    },
    done: done.then(() => {}),
  }
}

export async function download(what: VoiceDownload, onProgress: (fraction: number) => void, signal: AbortSignal) {
  let failed: string | null = null
  await apiLines('POST /api/voice/download', what, signal, (line) => {
    if (line.progress !== undefined) onProgress(line.progress)
    if (line.error) failed = line.error
  })
  if (failed) throw new Error(failed)
}
