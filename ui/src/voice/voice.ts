import { api, apiBytes, apiLines, type VoiceEngine, type VoiceLanguage } from '../api'
import { t } from '../i18n'
// A file of its own, never inlined as a data: address, which the page's script-src 'self' would refuse.
import worklet from './pcm-worklet.js?url&no-inline'

/*
 * Dictation's audio: the microphone, taken in the page on every system, as 16 kHz PCM, posted to the local server a quarter
 * second at a time, and what the engine there hears, a line at a time. See server/voice/voice.js and VOICE.md.
 */

/** A line from the session: words still changing, words that stay, a note, an error, or the end and why. */
export type Heard = { volatile?: string; final?: string; notice?: 'slow'; error?: string; code?: string; stopped?: string }

export type Listening = {
  engine: VoiceEngine
  language: VoiceLanguage
  /** Stops listening; what was said is still heard, and comes before `done`. */
  stop: (reason?: 'stopped' | 'silence') => void
  /** Drops it all at once, as closing the composer does. */
  drop: () => void
  /** Resolves once the session has ended and everything heard has come. */
  done: Promise<void>
}

/** Why dictation couldn't start: the microphone refused, missing, or what the server needs first. */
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
    /** In a demo, audio made in the page instead of the microphone's, which scripts/demo/record.cjs puts there. */
    dispatchDemoAudio?: (context: AudioContext) => AudioNode
  }
}

/** Asks for the microphone, where the system asks, and for Apple's recognition, where it is used: throws if refused. */
async function allowed() {
  const { microphone, recognition } = await api<{ microphone: string; recognition: string | null }>('voice/microphone', {})
  if (microphone === 'restricted') throw new VoiceError(t('Your organisation doesn’t let Dispatch use the microphone.'), 'restricted')
  if (microphone !== 'granted') throw new VoiceError(t('Dispatch may not use the microphone.'), 'microphone')
  if (recognition === 'denied' || recognition === 'restricted') throw new VoiceError(t('Dispatch may not recognise speech.'), 'recognition')
}

/** The microphone as a source in `context`, or in a demo, the page's own audio. */
async function source(context: AudioContext): Promise<{ node: AudioNode; release: () => void }> {
  if (window.dispatchDemoAudio) return { node: window.dispatchDemoAudio(context), release: () => {} }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    const name = (e as DOMException).name
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new VoiceError(t('No microphone. Connect one, or pick it in the system’s sound settings.'), 'no-microphone')
    throw new VoiceError(t('Dispatch may not use the microphone.'), 'microphone')
  }
  return { node: context.createMediaStreamSource(stream), release: () => stream.getTracks().forEach((t) => t.stop()) }
}

/**
 * Starts dictating in `language`, with `names` from the conversation as words to expect: `onLine` hears each line,
 * `onLevel` how loud the voice is, ten times a second. Throws a VoiceError where it can't start.
 */
export async function listen({ language, names, onLine, onLevel }: { language: VoiceLanguage; names: string[]; onLine: (line: Heard) => void; onLevel: (level: number) => void }): Promise<Listening> {
  await allowed()
  const dropped = new AbortController()
  let opened!: (line: { id: string; engine: VoiceEngine; language: VoiceLanguage }) => void
  let refused!: (error: Error) => void
  const started = new Promise<{ id: string; engine: VoiceEngine; language: VoiceLanguage }>((resolve, reject) => ((opened = resolve), (refused = reject)))
  const done = apiLines<Heard & { id?: string; engine?: VoiceEngine; language?: VoiceLanguage }>('voice/listen', { language, names }, dropped.signal, (line) => {
    if (line.id) opened(line as { id: string; engine: VoiceEngine; language: VoiceLanguage })
    else onLine(line)
  }).catch((e: Error & { needs?: string }) => {
    refused(e.needs ? new VoiceError(e.message, 'needs', e.needs) : e)
    if (!dropped.signal.aborted) throw e
  })
  done.catch(() => {})
  const session = await started

  const context = new AudioContext()
  let ear: { node: AudioNode; release: () => void }
  try {
    await context.audioWorklet.addModule(worklet)
    ear = await source(context)
  } catch (e) {
    dropped.abort()
    context.close().catch(() => {})
    throw e
  }
  const pcm = new AudioWorkletNode(context, 'pcm')
  ear.node.connect(pcm)

  // A quarter second goes at a time, one after the other, so the server hears it in order.
  let waiting: Int16Array[] = []
  let sending = Promise.resolve()
  let ended = false
  const send = () => {
    if (!waiting.length) return
    const pieces = waiting
    waiting = []
    const all = new Int16Array(pieces.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of pieces) (all.set(p, at), (at += p.length))
    sending = sending.then(() => apiBytes(`voice/${session.id}/audio`, all.buffer).catch(() => {}))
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
    ear.node.disconnect()
    ear.release()
    context.close().catch(() => {})
  }
  return {
    engine: session.engine,
    language: session.language,
    stop(reason = 'stopped') {
      if (ended) return
      release()
      send()
      sending = sending.then(() => api(`voice/${session.id}/stop`, { reason }).then(() => {}, () => {}))
    },
    drop() {
      if (!ended) release()
      dropped.abort()
    },
    done: done.then(() => {}),
  }
}

/** Downloads Whisper's model or Apple's for a language, telling `onProgress(fraction)`; throws in words if it fails. */
export async function download(what: { model: 'turbo' | 'small' } | { language: VoiceLanguage }, onProgress: (fraction: number) => void, signal: AbortSignal) {
  let failed: string | null = null
  await apiLines<{ progress?: number; done?: boolean; error?: string }>('voice/download', what, signal, (line) => {
    if (line.progress !== undefined) onProgress(line.progress)
    if (line.error) failed = line.error
  })
  if (failed) throw new Error(failed)
}
