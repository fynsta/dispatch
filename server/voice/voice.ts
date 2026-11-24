import { randomUUID } from 'node:crypto'
import { helper } from '../system/helper.ts'
import { settings, updateSettings } from '../settings.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { phrases, RATE, wav } from './phrases.ts'
import { refusal } from '../refusal.ts'
import * as speech from './speech.ts'
import * as whisper from './whisper.ts'
import { thisMonth } from '../text/dates.ts'
import { language as shownLanguage, t } from '../text/words.ts'
import { nameIn } from '../text/i18n.ts'
import { lastFour } from '../net/asking.ts'
import { byLine } from '../text/lines.ts'
import type { Heard, ListenRequest, ModelStatus, VoiceChanges, VoiceEngine, VoiceLanguage, VoiceState } from '../api/voice.js'
import type { Readable, Writable } from 'node:stream'

export type VoiceConfig = Partial<Pick<VoiceState, 'on' | 'languages' | 'engine' | 'model' | 'provider' | 'providerModel' | 'tidy' | 'commands'>> & { url?: string; usage?: Record<string, number> }
export type HelperLine = Heard & { authorized?: string; locales?: Record<string, ModelStatus>; engine?: 'analyzer' | 'recognizer'; progress?: number }
export type AppleStatus = { authorized: string; locales?: Record<string, ModelStatus>; engine: 'analyzer' | 'recognizer' }
export type Say = (line: Heard) => void

const LOCALES: Record<string, string> = Object.assign(Object.create(null), { en: 'en-US', de: 'de-DE' })
const config = (): VoiceConfig => settings().voice ?? {}

const recognizer = helper(
  'dispatch-speech',
  'DISPATCH_SPEECH_HELPER',
  () => ({
    unreachable: (error) => t('Speech recognition couldn’t start: {error}', { error }),
    slow: t('Dictation stopped.'),
    silent: t('Dictation stopped.'),
    refused: t('Dictation stopped.'),
  }),
  60_000,
)
const hasHelper = recognizer.available

function run(args: string[], onLine: (line: HelperLine) => void = () => {}, { input, signal }: { input?: boolean; signal?: AbortSignal } = {}) {
  const child = recognizer.launch(args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
  signal?.addEventListener('abort', () => child.kill())
  let last: HelperLine | null = null
  const { stdout, stderr } = (child as { stdout: Readable, stderr: Readable })
  stdout.on(
    'data',
    byLine((line) => {
      if (!line.trim()) return
      try {
        const parsed = (JSON.parse(line) as HelperLine)
        last = parsed
        onLine(parsed)
      } catch {
      }
    }),
  )
  let stderrTail = ''
  stderr.on('data', (chunk) => (stderrTail = (stderrTail + chunk).slice(-2000)))
  const done: Promise<HelperLine | null> = new Promise((resolve, reject) => {
    child.once('error', (error) => reject(new Error(t('Speech recognition couldn’t start: {error}', { error: error.message }))))
    child.once('exit', (code) => (code && !signal?.aborted && !last?.error ? (log.warn('voice: the helper stopped', { code, said: stderrTail }), reject(new Error(t('Dictation stopped.')))) : resolve(last)))
  })
  done.catch(() => {})
  return { child, done }
}

let apple: AppleStatus | null = null

export async function appleStatus() {
  if (!hasHelper()) return (apple = null)
  try {
    apple = (await run(['status', '--locales', Object.values(LOCALES).join(',')]).done as AppleStatus | null)
  } catch (error) {
    log.warn('voice: no status from the helper', { error })
    apple = null
  }
  return apple
}

function engineOf(voice = config()) {
  if (voice.engine === 'apple' && hasHelper()) return 'apple'
  if (voice.engine === 'whisper' || voice.engine === 'provider') return voice.engine
  return hasHelper() ? 'apple' : null
}

const languagesOf = (voice: VoiceConfig): VoiceLanguage[] => (Array.isArray(voice.languages) && voice.languages.length ? voice.languages.filter((language) => LOCALES[language]).slice(0, 2) : ['en', 'de'])
const whisperModelOf = (voice: VoiceConfig) => (voice.model === 'small' ? 'small' : 'turbo')
const providerOf = (voice: VoiceConfig) => ({ provider: voice.provider, url: voice.url, model: voice.providerModel || speech.known(voice.provider)?.model })

function needs(voice = config()) {
  const engine = engineOf(voice)
  if (!engine) return 'choice'
  if (engine === 'whisper') return !whisper.program() ? 'helper' : whisper.has(whisperModelOf(voice)) ? null : 'download'
  if (engine === 'provider') return speech.readiness(providerOf(voice)) ? 'provider' : null
  return null
}

export function state(): VoiceState {
  const c = config()
  const key = c.provider ? speech.keyOf(c.provider) : null
  return {
    on: c.on !== false,
    languages: languagesOf(c),
    engine: engineOf(c),
    engines: {
      apple: hasHelper(),
      whisper: Boolean(whisper.program()),
    },
    apple: apple && { authorized: apple.authorized, locales: Object.fromEntries(Object.entries(LOCALES).map(([language, locale]) => [language, apple?.locales?.[locale]])), recognizer: apple.engine },
    model: whisperModelOf(c),
    models: whisper.models(),
    provider: c.provider ?? null,
    providerModel: c.providerModel ?? null,
    url: c.url ?? null,
    key: lastFour(key),
    borrowed: c.provider ? speech.borrowed(c.provider) : false,
    tidy: c.tidy === 'always' ? 'always' : 'ask',
    commands: c.commands !== false,
    usage: c.usage?.[thisMonth()] ?? 0,
    needs: needs(c),
    why: engineOf(c) === 'provider' ? speech.readiness(providerOf(c)) : null,
  }
}

export function change({ key, ...changes }: VoiceChanges) {
  const next = { ...config() }
  for (const field of (['on', 'commands'] as const)) if (typeof changes[field] === 'boolean') next[field] = changes[field]
  if (changes.engine === 'apple' || changes.engine === 'whisper' || changes.engine === 'provider') next.engine = changes.engine
  if (changes.model === 'turbo' || changes.model === 'small') next.model = changes.model
  if (changes.tidy === 'ask' || changes.tidy === 'always') next.tidy = changes.tidy
  if (Array.isArray(changes.languages)) next.languages = [...new Set(changes.languages.filter((language) => LOCALES[language]))].slice(0, 2)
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

export const providerModels = () => speech.models(providerOf(config()))

export async function download({ model, language }: { model?: 'turbo' | 'small'; language?: VoiceLanguage }, onProgress: (fraction: number) => void, signal?: AbortSignal) {
  if (model) return whisper.download(model, (done, total) => onProgress(done / total), signal)
  if (!hasHelper() || !language || !LOCALES[language]) throw new Error(t('There is nothing to download for that.'))
  const last = await run(['install', '--locale', LOCALES[language]], (line) => line.progress !== undefined && onProgress(line.progress), { signal }).done
  if (last?.error) throw new Error(last.error)
  await appleStatus()
}

export async function authorize() {
  if (!hasHelper()) return null
  const last = await run(['authorize']).done
  await appleStatus()
  return last?.authorized ?? null
}

export type Engine = { write: (pcm: Uint8Array) => unknown; end: () => Promise<unknown>; abort: () => void; closed?: Promise<unknown> }
export type Opening = { language: VoiceLanguage; prompt: string; say: Say; c: VoiceConfig; counted: (audio: Buffer) => void }

const ENGINES: Record<VoiceEngine, (opening: Opening) => Engine> = {
  apple({ language, prompt, say }) {
    const args = ['listen', '--locale', LOCALES[language]]
    if (prompt) args.push('--words', prompt)
    const stop = new AbortController()
    const { child, done } = run(args, (line) => say(line), { input: true, signal: stop.signal })
    const stdin = (child.stdin as Writable)
    stdin.on('error', () => {})
    return {
      write: (pcm) => stdin.writable && stdin.write(pcm),
      end: () => (stdin.end(), done),
      abort: () => stop.abort(),
      closed: done.catch(() => {}),
    }
  },

  whisper({ language, prompt, say, c }) {
    const where = whisper.serve(whisperModelOf(c))
    const hear: (audio: Buffer, signal: AbortSignal, partial?: boolean) => Promise<string> = async (audio, signal, partial): Promise<string> => speech.transcribe({ provider: 'other', url: await where }, audio, { language, prompt, signal, partial, path: '/inference' })
    return phrased({ say, partials: true, hear })
  },

  provider({ language, prompt, say, c, counted }) {
    const chosen = providerOf(c)
    return phrased({ say, partials: false, hear: (audio, signal) => (counted(audio), speech.transcribe(chosen, audio, { language, prompt, signal })) })
  },
}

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
        failed = true
        say({ error: (error as Error).message })
        scheduler.after(3000, () => (failed = false))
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

export type Stopped = NonNullable<Heard['stopped']>
export type Session = { ended: Promise<Stopped>; write: (pcm: Uint8Array) => unknown; end: (reason?: Stopped) => Promise<void>; abort: () => void }

const sessions: Map<string, Session> = new Map()

export function listen({ language, names = [] }: ListenRequest, say: Say) {
  const c = config()
  if (c.on === false) throw refusal(409, t('Dictation is off. Settings → Writing turns it on.'))
  const missing = needs(c)
  if (missing) {
    const why = { choice: t('Pick how Dispatch hears you first.'), download: t('The speech model isn’t downloaded yet.'), helper: t('Whisper doesn’t come with this copy of Dispatch.'), provider: speech.readiness(providerOf(c)) }[missing]
    throw refusal(409, why as string, { needs: missing })
  }
  const engine = (engineOf(c) as VoiceEngine)
  const spoken = language && LOCALES[language] ? language : languagesOf(c)[0]
  const model = engine === 'apple' ? apple?.locales?.[LOCALES[spoken]] : undefined
  if (model && model !== 'installed') {
    const name = nameIn(shownLanguage(), 'language', spoken)
    const why = ({
      unsupported: t('macOS can’t hear {language} on this Mac.', { language: name }),
      settings: t('{language} needs a download in System Settings → Keyboard → Dictation.', { language: name }),
    } as Record<string, string>)[model] ?? t('{language} needs a download, once, before this Mac can hear it.', { language: name })
    throw refusal(409, why, { needs: model === 'downloadable' || model === 'downloading' ? 'language' : model })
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
      updateSettings({ voice: { ...now, usage: { ...usage, [thisMonth()]: Math.round((usage[thisMonth()] ?? 0) + sent) } } })
    }
    log.info('voice: dictated', { engine, language: spoken, seconds, ms: Date.now() - started, ...(engine === 'provider' && { provider: c.provider }), reason })
    ended(reason)
  }
  sessions.set(id, session)
  opened.closed?.then(() => session.end('engine'))
  return { id, engine, language: spoken, session }
}

export const sessionOf = (id: string) => sessions.get(id)
