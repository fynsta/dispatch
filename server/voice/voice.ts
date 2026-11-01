import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settings, updateSettings } from '../settings.ts'
import * as log from '../log.ts'
import { phrases, RATE, wav } from './phrases.ts'
import * as speech from './speech.ts'
import * as whisper from './whisper.ts'
import { t } from '../words.ts'

/*
 * Dictation: what the page hears from the microphone, as 16 kHz mono PCM, turned into text by one of three engines, behind
 * one interface:
 *   apple     Apple's recognition on the Mac, through native/speech's helper: SpeechAnalyzer from macOS 26, before it
 *             SFSpeechRecognizer on the Mac alone. Words come as they are heard, `volatile`, then `final`.
 *   whisper   whisper.cpp's server on this computer (whisper.js), phrase by phrase, with the phrase so far heard again
 *             while it goes on, as `volatile`.
 *   provider  a speech provider with the user's key (speech.js), phrase by phrase; the voice goes there, and only while
 *             dictating.
 * Settings → Writing keeps { on, languages: [two of 'en', 'de'], engine, model (Whisper's), provider, providerModel, url,
 * tidy: 'ask' | 'always', commands, usage: { 'YYYY-MM': seconds sent to a provider } } as `voice`. Audio is never
 * written to disk, and the log names the engine, the language and how long it heard, never what was said. VOICE.md has the
 * design.
 */

export type VoiceLanguage = import('../api/voice.js').VoiceLanguage
export type VoiceState = import('../api/voice.js').VoiceState
/**
 * Dictation as Settings keeps it.
 */
export type VoiceConfig = Partial<Pick<VoiceState, 'on' | 'languages' | 'engine' | 'model' | 'provider' | 'providerModel' | 'tidy' | 'commands'>> & { url?: string; usage?: Record<string, number> }
/**
 * What the helper says, a line of JSON: what it hears as `Heard` has it, or its status, or how far a download has come.
 */
export type HelperLine = import('../api/voice.js').Heard & { authorized?: string; locales?: Record<string, import('../api/voice.js').ModelStatus>; engine?: 'analyzer' | 'recognizer'; progress?: number }
/**
 * What the helper says of Apple's recognition: whether it may be used, each language's model, and which recognizer.
 */
export type AppleStatus = { authorized: string; locales?: Record<string, import('../api/voice.js').ModelStatus>; engine: 'analyzer' | 'recognizer' }
export type Say = (line: import('../api/voice.js').Heard) => void

// Null-prototyped: a language comes from a request, and "constructor" is none.
const LOCALES: Record<string, string> = Object.assign(Object.create(null), { en: 'en-US', de: 'de-DE' })
const month = () => new Date().toISOString().slice(0, 7)
const config = (): VoiceConfig => settings().voice ?? {}

/**
 * Where the helper for Apple's recognition is: DISPATCH_SPEECH_HELPER names it ('none' for none, as tests have); else
 * the one packaged with Dispatch, or native/speech/build/ in the repository. Only on a Mac; null without one.
 */
export function helper() {
  const given = process.env.DISPATCH_SPEECH_HELPER
  if (given) return given === 'none' ? null : given
  if (process.platform !== 'darwin') return null
  const packaged = process.resourcesPath && join(process.resourcesPath, 'dispatch-speech')
  const repository = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'native', 'speech', 'build', 'dispatch-speech')
  return [packaged, repository].find((path) => path && existsSync(path)) ?? null
}

/**
 * Runs the helper with `args`, giving each line of JSON it says to `onLine`, and what it ends with.
 */
function run(args: string[], onLine: (line: HelperLine) => void = () => {}, { input, signal }: { input?: boolean; signal?: AbortSignal } = {}) {
  const child = spawn((helper() as string), args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
  signal?.addEventListener('abort', () => child.kill())
  let buffer = ''
  let last: HelperLine | null = null
  const { stdout, stderr } = (child as { stdout: import('node:stream').Readable, stderr: import('node:stream').Readable })
  stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines.filter((l) => l.trim())) {
      try {
        const parsed = (JSON.parse(line) as HelperLine)
        last = parsed
        onLine(parsed)
      } catch {
        // Not a line of the helper's own.
      }
    }
  })
  let said = ''
  stderr.on('data', (chunk) => (said = (said + chunk).slice(-2000)))
  const done: Promise<HelperLine | null> = new Promise((resolve, reject) => {
    child.once('error', (error) => reject(new Error(t('Speech recognition couldn’t start: {error}', { error: error.message }))))
    child.once('exit', (code) => (code && !signal?.aborted && !last?.error ? (log.warn('voice: the helper stopped', { code, said }), reject(new Error(t('Dictation stopped.')))) : resolve(last)))
  })
  done.catch(() => {})
  return { child, done }
}

// What the helper last said of Apple's recognition: whether it may be used, and each language's model.
let apple: AppleStatus | null = null

/** Asks the helper whether Apple's recognition may be used, and which languages' models are on this Mac. */
export async function appleStatus() {
  if (!helper()) return (apple = null)
  try {
    apple = (await run(['status', '--locales', Object.values(LOCALES).join(',')]).done as AppleStatus | null)
  } catch (error) {
    log.warn('voice: no status from the helper', { error })
    apple = null
  }
  return apple
}

/** The engine used: the one picked, or Apple's on a Mac that has its helper; null where the user must pick one. */
function engineOf(c = config()) {
  if (c.engine === 'apple' && helper()) return 'apple'
  if (c.engine === 'whisper' || c.engine === 'provider') return c.engine
  return helper() ? 'apple' : null
}

const languagesOf = (c: VoiceConfig): VoiceLanguage[] => (Array.isArray(c.languages) && c.languages.length ? c.languages.filter((l) => LOCALES[l]).slice(0, 2) : ['en', 'de'])
const providerOf = (c: VoiceConfig) => ({ provider: c.provider, url: c.url, model: c.providerModel || speech.known(c.provider)?.model })

/** What stands between the user and dictating, or null: 'choice' (no engine yet), 'download', 'provider', 'helper'. */
function needs(c = config()) {
  const engine = engineOf(c)
  if (!engine) return 'choice'
  if (engine === 'whisper') return !whisper.program() ? 'helper' : whisper.has(c.model === 'small' ? 'small' : 'turbo') ? null : 'download'
  if (engine === 'provider') return speech.readiness(providerOf(c)) ? 'provider' : null
  return null
}

/**
 * What Settings → Writing shows of dictation, and what the composer needs to know: never the key, only its end.
 */
export function state(): import('../api/voice.js').VoiceState {
  const c = config()
  const key = c.provider ? speech.keyOf(c.provider) : null
  return {
    on: c.on !== false,
    languages: languagesOf(c),
    engine: engineOf(c),
    engines: {
      apple: Boolean(helper()),
      whisper: Boolean(whisper.program()),
    },
    apple: apple && { authorized: apple.authorized, locales: apple.locales ?? {}, recognizer: apple.engine },
    model: c.model === 'small' ? 'small' : 'turbo',
    models: whisper.models(),
    provider: c.provider ?? null,
    providerModel: c.providerModel ?? null,
    url: c.url ?? null,
    key: key ? key.slice(-4) : null,
    borrowed: c.provider ? speech.borrowed(c.provider) : false,
    tidy: c.tidy === 'always' ? 'always' : 'ask',
    commands: c.commands !== false,
    usage: c.usage?.[month()] ?? 0,
    needs: needs(c),
    why: engineOf(c) === 'provider' ? speech.readiness(providerOf(c)) : null,
  }
}

/**
 * Changes Settings → Writing → Dictation. `key` is kept for the provider picked, or, empty, removed.
 */
export function change({ key, ...changes }: import('../api/voice.js').VoiceChanges) {
  const next = { ...config() }
  for (const field of (['on', 'commands'] as const)) if (typeof changes[field] === 'boolean') next[field] = changes[field]
  if (changes.engine === 'apple' || changes.engine === 'whisper' || changes.engine === 'provider') next.engine = changes.engine
  if (changes.model === 'turbo' || changes.model === 'small') next.model = changes.model
  if (changes.tidy === 'ask' || changes.tidy === 'always') next.tidy = changes.tidy
  if (Array.isArray(changes.languages)) next.languages = [...new Set(changes.languages.filter((l) => LOCALES[l]))].slice(0, 2)
  if (changes.provider !== undefined && changes.provider !== next.provider) {
    if (!changes.provider || !speech.known(changes.provider)) throw new Error(t('Dispatch doesn’t know that speech provider.'))
    next.provider = changes.provider
    next.providerModel = null
  }
  for (const field of (['providerModel', 'url'] as const)) {
    const value = changes[field]
    if (typeof value === 'string') next[field] = value.trim()
  }
  updateSettings({ voice: next })
  if (typeof key === 'string' && next.provider) speech.saveKey(next.provider, key)
  if (next.engine !== 'whisper') whisper.stop()
  return state()
}

/** The models the speech provider's key may use, which shows that it works. */
export const providerModels = () => speech.models(providerOf(config()))

/**
 * Downloads Whisper's model, or Apple's for a language, telling `onProgress(fraction)`.
 */
export async function download({ model, language }: { model?: 'turbo' | 'small'; language?: import('../api/voice.js').VoiceLanguage }, onProgress: (fraction: number) => void, signal?: AbortSignal) {
  if (model) return whisper.download(model, (done, total) => onProgress(done / total), signal)
  if (!helper() || !language || !LOCALES[language]) throw new Error(t('There is nothing to download for that.'))
  const last = await run(['install', '--locale', LOCALES[language]], (line) => line.progress !== undefined && onProgress(line.progress), { signal }).done
  if (last?.error) throw new Error(last.error)
  await appleStatus()
}

/** Asks macOS once whether Dispatch may recognise speech, which shows its question the first time. */
export async function authorize() {
  if (!helper()) return null
  const last = await run(['authorize']).done
  await appleStatus()
  return last?.authorized ?? null
}

// The engines, each opened with { language, prompt, say } and giving { write(pcm), end(), abort() }; `say` takes the lines
// the page is sent: { volatile }, { final }, { notice }, { error }. One that can stop by itself, as the helper does when it
// can't go on, gives `closed`, which ends the session then.

export type Engine = { write: (pcm: Uint8Array) => unknown; end: () => Promise<unknown>; abort: () => void; closed?: Promise<unknown> }
export type Opening = { language: VoiceLanguage; prompt: string; say: Say; c: VoiceConfig; counted: (audio: Buffer) => void }

const ENGINES: Record<import('../api/voice.js').VoiceEngine, (opening: Opening) => Engine> = {
  apple({ language, prompt, say }) {
    const args = ['listen', '--locale', LOCALES[language]]
    if (prompt) args.push('--words', prompt)
    const stop = new AbortController()
    const { child, done } = run(args, (line) => say(line), { input: true, signal: stop.signal })
    const stdin = (child.stdin as import('node:stream').Writable)
    stdin.on('error', () => {})
    return {
      write: (pcm) => stdin.writable && stdin.write(pcm),
      end: () => (stdin.end(), done),
      abort: () => stop.abort(),
      closed: done.catch(() => {}),
    }
  },

  whisper({ language, prompt, say, c }) {
    const model = c.model === 'small' ? 'small' : 'turbo'
    const where = whisper.serve(model)
    const hear: (audio: Buffer, signal: AbortSignal, partial?: boolean) => Promise<string> = async (audio, signal, partial): Promise<string> => speech.transcribe({ provider: 'other', url: await where }, audio, { language, prompt, signal, partial, path: '/inference' })
    return phrased({ say, partials: true, hear })
  },

  provider({ language, prompt, say, c, counted }) {
    const p = providerOf(c)
    return phrased({ say, partials: false, hear: (audio, signal) => (counted(audio), speech.transcribe(p, audio, { language, prompt, signal })) })
  },
}

/**
 * An engine that hears phrases: each, as it ends, goes to `hear(wav)`, and what it says comes out `final`, in the order
 * said, however the answers come back. With `partials`, the phrase so far is heard again while it goes on, and shown
 * `volatile`, one at a time. An engine that falls far behind says so once, `notice: 'slow'`.
 */
function phrased({ say, hear, partials }: { say: Say; hear: (audio: Buffer, signal: AbortSignal, partial?: boolean) => Promise<string>; partials: boolean }): Engine {
  const stop = new AbortController()
  let queue = Promise.resolve()
  let current = 0
  let partialBusy = false
  let warned = false
  let failed = false

  function onPhrase(samples: Int16Array) {
    const n = ++current
    const audio = wav(samples)
    const heard = hear(audio, stop.signal)
    const started = Date.now()
    heard.catch(() => {})
    queue = queue.then(async () => {
      try {
        const text = await heard
        if (text) say({ final: text })
        else if (partials) say({ volatile: '' })
      } catch (error) {
        if (stop.signal.aborted || failed) return
        // Words already final stay; the first error says why, and the rest wait for the next phrase.
        failed = true
        say({ error: (error as Error).message })
        setTimeout(() => (failed = false), 3000)
      }
      const seconds = samples.length / RATE
      if (!warned && Date.now() - started > Math.max(4000, seconds * 2000) && n === current) (warned = true), say({ notice: 'slow' })
    })
  }

  const ear = phrases({
    onPhrase,
    onPartial: partials
      ? (samples) => {
          if (partialBusy) return
          partialBusy = true
          const n = current
          hear(wav(samples), stop.signal, true)
            .then((text) => n === current && text && say({ volatile: text }))
            .catch(() => {})
            .finally(() => (partialBusy = false))
        }
      : undefined,
  })
  return {
    write: (pcm) => ear.push(pcm),
    end: async () => {
      ear.flush()
      await queue
    },
    abort: () => stop.abort(),
  }
}

export type Stopped = NonNullable<import('../api/voice.js').Heard['stopped']>
export type Session = { ended: Promise<Stopped>; write: (pcm: Uint8Array) => unknown; end: (reason?: Stopped) => Promise<void>; abort: () => void }

const sessions: Map<string, Session> = new Map()

/**
 * Starts dictating, in `language` (one of the two set), with `names` from the conversation as words to expect, telling
 * `say` each line for the page: the session's ID, its engine and language, and the session, to
 * `write(pcm)` to, `end()` (what was said is still heard) or `abort()`; `ended` says why it ended. Throws, in words, where
 * something must happen first, with what in `needs`.
 */
export function listen({ language, names = [] }: import('../api/voice.js').ListenRequest, say: Say) {
  const c = config()
  if (c.on === false) throw Object.assign(new Error(t('Dictation is off. Settings → Writing turns it on.')), { status: 409 })
  const missing = needs(c)
  if (missing) {
    const why = { choice: t('Pick how Dispatch hears you first.'), download: t('The speech model isn’t downloaded yet.'), helper: t('Whisper doesn’t come with this copy of Dispatch.'), provider: speech.readiness(providerOf(c)) }[missing]
    throw Object.assign(new Error(why as string), { status: 409, needs: missing })
  }
  const engine = (engineOf(c) as import('../api/voice.js').VoiceEngine)
  const spoken = language && LOCALES[language] ? language : languagesOf(c)[0]
  // Apple's recognition hears a language only once its model is on this Mac for Dispatch: asked for as the microphone is.
  const model = engine === 'apple' ? apple?.locales?.[LOCALES[spoken]] : undefined
  if (model && model !== 'installed') {
    const name = { en: t('English'), de: t('German') }[spoken]
    const why = ({
      unsupported: t('macOS can’t hear {language} on this Mac.', { language: name }),
      settings: t('{language} needs a download in System Settings → Keyboard → Dictation.', { language: name }),
    } as Record<string, string>)[model] ?? t('{language} needs a download, once, before this Mac can hear it.', { language: name })
    throw Object.assign(new Error(why), { status: 409, needs: model === 'downloadable' || model === 'downloading' ? 'language' : model })
  }
  const prompt = [...new Set(names.map(String).map((n) => n.trim()).filter(Boolean))].slice(0, 40).join(', ')
  const id = randomUUID()
  let bytes = 0
  let sent = 0
  const started = Date.now()
  const counted = (audio: Buffer) => (sent += (audio.length - 44) / 2 / RATE)
  const opened = ENGINES[engine]({ language: spoken, prompt, say, c, counted })
  let ended: (reason: Stopped) => void = (): void => {}
  const session: Session = {
    ended: new Promise((resolve) => (ended = resolve)),
    write: (pcm) => ((bytes += pcm.length), opened.write(pcm)),
    async end(reason = 'stopped') {
      if (!sessions.delete(id)) return
      try {
        await opened.end()
      } catch (error) {
        say({ error: (error as Error).message })
      }
      finish(reason)
    },
    abort() {
      if (!sessions.delete(id)) return
      opened.abort()
      finish('dropped')
    },
  }
  function finish(reason: Stopped) {
    const seconds = Math.round(bytes / 2 / RATE)
    if (sent) {
      const now = config()
      const usage = now.usage ?? {}
      updateSettings({ voice: { ...now, usage: { ...usage, [month()]: Math.round((usage[month()] ?? 0) + sent) } } })
    }
    log.info('voice: dictated', { engine, language: spoken, seconds, ms: Date.now() - started, ...(engine === 'provider' && { provider: c.provider }), reason })
    ended(reason)
  }
  sessions.set(id, session)
  // An engine that stops by itself, having said why, ends the session, so the page doesn't go on listening to nothing.
  opened.closed?.then(() => session.end('engine'))
  return { id, engine, language: spoken, session }
}

/**
 * The session `id`, while it listens.
 */
export const sessionOf = (id: string) => sessions.get(id)
