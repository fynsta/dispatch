import { Download, MicOff, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useAbilities } from '../abilities'
import { call } from '../api'
import { useWork } from '../useWork'
import { size } from '../../../server/text/sizes.ts'
import { commandOf, fitted, withNames, type Command } from './spoken'
import { LANGUAGES, locale, t, tn, tx } from '../i18n'
import { composerKey, shown, titled } from '../keys'
import { COMPOSING } from '../../../server/keys.ts'
import { Kbd } from '../components/Kbd'
import { computer, mac, system } from '../platform'
import { download, listen, VoiceError, type Listening } from './voice'
import { store, stored } from '../stored'
import type { Heard, VoiceDownload, VoiceEngine, VoiceLanguage, VoiceState } from '../../../server/api/voice.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export const ownName = (language: VoiceLanguage) => Object.fromEntries(LANGUAGES)[language]
const STOP_AFTER_SILENCE_MS = 20 * SECOND_MS
const REMEMBERED = 'voice.languages'

const languages = () => stored<Record<string, VoiceLanguage>>(REMEMBERED) ?? {}
const remembered = (key?: string) => (key ? languages()[key] : undefined)
function remember(key: string | undefined, language: VoiceLanguage) {
  if (key) store(REMEMBERED, { ...languages(), [key]: language })
}

export function useDownload() {
  const [got, setGot] = useState<{ what: VoiceDownload; done: number } | null>(null)
  const stopper = useRef<AbortController | null>(null)
  useEffect(() => () => stopper.current?.abort(), [])
  async function start(what: VoiceDownload) {
    stopper.current?.abort()
    const stop = (stopper.current = new AbortController())
    setGot({ what, done: 0 })
    try {
      await download(what, (done) => setGot({ what, done }), stop.signal)
      return !stop.signal.aborted
    } catch (e) {
      if (stop.signal.aborted) return false
      throw e
    } finally {
      if (stopper.current === stop) setGot(null)
    }
  }
  return { got, start, stop: () => stopper.current?.abort() }
}

export const Downloading = ({ done }: { done: number }) => (
  <span className="nowrap">
    <progress value={done} max={1} aria-label={t('Downloaded')} /> {Math.round(done * 100)} %
  </span>
)

export type Phase = 'idle' | 'starting' | 'listening' | 'stopping'
export type Problem = { text: string; reason: VoiceError['reason'] | 'engine' | 'silence' | 'apple-download'; needs?: string }

type Options = {
  voice: VoiceState | undefined
  hint?: VoiceLanguage
  person?: string
  names?: () => string[]
  onWords: (text: string) => void
  onCommand?: (command: Exclude<Command, 'stop'>) => void
  onStart?: () => void
  onEnd?: () => void
}

export type Dictation = ReturnType<typeof useDictation>

export function useDictation({ voice, hint, person, names = () => [], onWords, onCommand, onStart, onEnd }: Options) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [language, setLanguage] = useState<VoiceLanguage>(voice?.languages[0] ?? 'en')
  const [volatile, setVolatile] = useState('')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [notice, setNotice] = useState<'slow' | null>(null)
  const [held, setHeld] = useState(false)
  const session = useRef<Listening | null>(null)
  const phaseNow = useRef<Phase>('idle')
  const lastSound = useRef(0)
  const gone = useRef(false)
  const dot = useRef<HTMLElement | null>(null)
  const latest = useRef({ voice, onWords, onCommand, onStart, onEnd })
  latest.current = { voice, onWords, onCommand, onStart, onEnd }

  const languages = voice?.languages.length ? voice.languages : (['en', 'de'] as VoiceLanguage[])
  const usable = Boolean(voice?.on && voice.needs !== 'helper')
  const enter = (next: Phase) => setPhase((phaseNow.current = next))

  const known = useRef<string[]>([])
  const chosen = useRef<VoiceLanguage | null>(null)
  const ending = useRef<Promise<void>>(Promise.resolve())

  function onLine(line: Heard) {
    if (line.volatile !== undefined) setVolatile(withNames(line.volatile, known.current))
    if (line.final !== undefined) {
      lastSound.current = Date.now()
      setVolatile('')
      setProblem((p) => (p?.reason === 'engine' ? null : p))
      const command = latest.current.voice?.commands !== false ? commandOf(line.final) : undefined
      if (command === 'stop') stop()
      else if (command) latest.current.onCommand?.(command)
      else latest.current.onWords(withNames(line.final, known.current))
    }
    if (line.notice === 'slow') setNotice('slow')
    if (line.error) setProblem(line.code === 'download' ? { text: line.error, reason: 'apple-download' } : { text: line.error, reason: 'engine' })
  }

  function pick(): VoiceLanguage {
    const guess = chosen.current ?? remembered(person) ?? hint
    return guess && languages.includes(guess) ? guess : languages[0]
  }

  async function start(spoken: VoiceLanguage = pick()) {
    if (!usable || phaseNow.current !== 'idle') return
    setProblem(null)
    setNotice(null)
    setVolatile('')
    setLanguage(spoken)
    enter('starting')
    known.current = names()
    try {
      const listening = await listen({
        language: spoken,
        names: known.current,
        onLine,
        onLevel: (level) => {
          dot.current?.style.setProperty('--level', level.toFixed(2))
          if (level > 0.08) lastSound.current = Date.now()
        },
      })
      if (gone.current) return listening.drop()
      session.current = listening
      lastSound.current = Date.now()
      enter('listening')
      latest.current.onStart?.()
      ending.current = listening.done
        .catch((e: Error) => setProblem({ text: e.message, reason: 'engine' }))
        .finally(() => {
          if (session.current !== listening) return
          session.current = null
          enter('idle')
          setVolatile('')
          setHeld(false)
          latest.current.onEnd?.()
        })
    } catch (e) {
      enter('idle')
      const error = e as Error
      if (error instanceof VoiceError && error.needs === 'language') setProblem({ text: error.message, reason: 'apple-download' })
      else setProblem(error instanceof VoiceError ? { text: error.message, reason: error.reason, needs: error.needs } : { text: error.message, reason: 'engine' })
    }
  }

  function stop(reason: 'stopped' | 'silence' = 'stopped') {
    if (!session.current || phaseNow.current !== 'listening') return
    enter('stopping')
    session.current.stop(reason)
  }

  const toggle = () => (phaseNow.current === 'idle' ? start() : stop())

  async function switchLanguage() {
    const next = languages.find((l) => l !== language) ?? language
    if (next === language) return
    remember(person, next)
    chosen.current = next
    setLanguage(next)
    if (!session.current) return
    stop()
    await ending.current
    start(next)
  }

  function key(e: KeyboardEvent | ReactKeyboardEvent): boolean {
    if (e.key === 'Escape' && phaseNow.current !== 'idle') return stop(), true
    if (!usable && !problem) return false
    const pressed = composerKey(e)
    if (pressed !== COMPOSING.dictate && pressed !== COMPOSING['dictate-language']) return false
    if (pressed === COMPOSING['dictate-language']) switchLanguage()
    else if (e.repeat) phaseNow.current !== 'idle' && setHeld(true)
    else toggle()
    return true
  }

  // macOS sends no keyup for D while ⌘ is down, only for ⌘
  useEffect(() => {
    if (!held) return
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control' || (!mac && e.key.toLowerCase() === 'd')) (setHeld(false), stop())
    }
    const away = () => (setHeld(false), stop())
    document.addEventListener('keyup', up, true)
    window.addEventListener('blur', away)
    return () => {
      document.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', away)
    }
  }, [held])

  useEffect(() => {
    if (phase !== 'listening') return
    const timer = setInterval(() => {
      if (Date.now() - lastSound.current < STOP_AFTER_SILENCE_MS) return
      stop('silence')
      setProblem({ text: t('Stopped after 20 seconds without a word.'), reason: 'silence' })
    }, SECOND_MS)
    return () => clearInterval(timer)
  }, [phase])

  useEffect(
    () => () => {
      gone.current = true
      session.current?.drop()
    },
    [],
  )

  return { phase, language, languages, volatile, problem, notice, held, usable, dot, start, stop, toggle, switchLanguage, key, clear: () => (setProblem(null), setNotice(null)) }
}

export function useSpokenLine({ voice, value, setValue, onAsk }: { voice: VoiceState | undefined; value: string; setValue: (value: string) => void; onAsk: (value: string) => void }) {
  const latest = useRef(value)
  latest.current = value
  const heldOnce = useRef(false)
  const dictation = useDictation({
    voice,
    onWords: (text) => {
      const next = latest.current + fitted(latest.current, text)
      latest.current = next
      setValue(next)
    },
    onEnd: () => {
      if (!heldOnce.current) return
      heldOnce.current = false
      if (latest.current.trim()) onAsk(latest.current)
    },
  })
  useEffect(() => {
    if (dictation.held) heldOnce.current = true
  }, [dictation.held])
  return dictation
}

export function DictationStrip({ d, voice, after, onVoice, onSetup }: { d: Dictation; voice: VoiceState | undefined; after?: ReactNode; onVoice: (voice: VoiceState) => void; onSetup?: () => void }) {
  const other = d.languages.find((l) => l !== d.language)
  if (d.phase !== 'idle')
    return (
      <div className="dictation" role="status" aria-label={t('Dictation')} data-held={d.held || undefined}>
        <span className="listening" ref={(el) => void (d.dot.current = el)} aria-hidden />
        <button className="language" onMouseDown={(e) => e.preventDefault()} onClick={d.switchLanguage} title={titled(t('Switch the language'), shown(COMPOSING['dictate-language']))} disabled={!other}>
          {d.language.toUpperCase()}
        </button>
        {d.problem && d.phase === 'listening' ? (
          <span className="error">{d.problem.text}</span>
        ) : (
          <span className={d.volatile ? 'heard' : 'heard waiting'}>{d.volatile || (d.phase === 'starting' ? t('Starting…') : d.phase === 'stopping' ? t('Finishing…') : t('Listening…'))}</span>
        )}
        <span className="keys">
          {d.held
            ? tx('Let go of {key} to stop', { key: <kbd key="key">{mac ? '⌘' : 'Ctrl'}</kbd> })
            : tx('{stop} stops', { stop: <Kbd key="stop" keys={COMPOSING.dictate} /> })}
          {other && !d.held && (
            <>
              {' '}
              <Kbd keys={COMPOSING['dictate-language']} /> {ownName(other)}
            </>
          )}
        </span>
      </div>
    )
  if (d.problem) return <Trouble d={d} voice={voice} onVoice={onVoice} onSetup={onSetup} />
  if (d.notice === 'slow')
    return (
      <div className="dictation" role="status">
        <span className="said">{computer(t('This Mac can’t keep up with Whisper’s model. Pick the smaller one in Settings → Writing.'))}</span>
        {onSetup && (
          <button className="ghost small" onClick={onSetup}>
            {t('Open Settings')}
          </button>
        )}
        <button className="ghost small" onClick={d.clear}>
          {t('Not now')}
        </button>
      </div>
    )
  return after ? <div className="dictation" role="status">{after}</div> : null
}

function Trouble({ d, voice, onVoice, onSetup }: { d: Dictation; voice: VoiceState | undefined; onVoice: (voice: VoiceState) => void; onSetup?: () => void }) {
  const { got, start, stop } = useDownload()
  const { error, run } = useWork()
  const { tab } = useAbilities()
  const problem = d.problem!

  const fetchModel = (what: VoiceDownload, engine?: VoiceEngine) =>
    run(async () => {
      if (engine) onVoice(await call('PUT /api/voice', { engine }))
      if (!(await start(what))) return
      onVoice(await call('GET /api/voice'))
      d.clear()
      d.start('language' in what ? what.language : undefined)
    })

  const pickProvider = () =>
    run(async () => {
      onVoice(await call('PUT /api/voice', { engine: 'provider' }))
      d.clear()
      onSetup?.()
    })

  const dismiss = (
    <button className="ghost small" onClick={() => (stop(), d.clear())}>
      {got ? t('Stop') : t('Not now')}
    </button>
  )
  const downloading = got && <Downloading done={got.done} />

  let body: ReactNode
  if (problem.needs === 'choice') {
    const turbo = voice?.models.turbo.size ?? 574_000_000
    body = (
      <>
        <span className="said">
          {voice?.engines.whisper
            ? tx('How should Dispatch hear you? {whisper} works offline, {size}; {provider} uses your key.', {
                whisper: <b key="whisper">Whisper</b>,
                size: size(turbo, { t, locale }),
                provider: <b key="provider">{t('A speech provider')}</b>,
              })
            : t('Dictation needs a speech provider, such as Groq, and your key.')}
        </span>
        {downloading}
        {!got && voice?.engines.whisper && (
          <button className="ghost small" onClick={() => fetchModel({ model: voice.model }, 'whisper')}>
            <Download size={14} /> {t('Download Whisper')}
          </button>
        )}
        {!got && (
          <button className="ghost small" onClick={pickProvider}>
            {t('Use a speech provider')}
          </button>
        )}
      </>
    )
  } else if (problem.needs === 'download')
    body = (
      <>
        <span className="said">{t('Whisper needs a one-time download of its speech model, {size}.', { size: size(voice?.models[voice.model].size ?? 0, { t, locale }) })}</span>
        {downloading}
        {!got && voice && (
          <button className="ghost small" onClick={() => fetchModel({ model: voice.model })}>
            <Download size={14} /> {t('Download')}
          </button>
        )}
      </>
    )
  else if (problem.reason === 'apple-download')
    body = (
      <>
        <span className="said">{t('{language} needs a one-time download.', { language: ownName(d.language) })}</span>
        {downloading}
        {!got && (
          <button className="ghost small" onClick={() => fetchModel({ language: d.language })}>
            <Download size={14} /> {t('Download')}
          </button>
        )}
      </>
    )
  else
    body = (
      <>
        <MicOff size={14} />
        <span className={problem.reason === 'silence' ? 'said' : 'error'}>{problem.text}</span>
        {!tab && (problem.reason === 'microphone' || problem.reason === 'recognition') && desktopSettings(problem.reason)}
        {problem.needs === 'provider' && onSetup && (
          <button className="ghost small" onClick={() => (d.clear(), onSetup())}>
            {t('Open Settings')}
          </button>
        )}
      </>
    )
  return (
    <div className="dictation" role={problem.reason === 'silence' ? 'status' : 'alert'}>
      {body}
      {error && <span className="error small">{error}</span>}
      {dismiss}
    </div>
  )
}

function desktopSettings(reason: 'microphone' | 'recognition') {
  if (system === 'linux') return null
  return (
    <>
      <button className="ghost small" onClick={() => call('POST /api/voice/system-settings', { what: reason }).catch(() => {})}>
        {t('Open Privacy & Security')}
      </button>
      {mac && <span className="muted small">{t('Then start Dispatch again.')}</span>}
    </>
  )
}

export function Dictated({ words, onTidy }: { words: number; onTidy?: () => void }) {
  return (
    <>
      <span className="said">{tx('{words} dictated. {undo} takes them back.', { words: tn(words, '{n} word', '{n} words'), undo: <Kbd key="undo" keys="⌘Z" /> })}</span>
      {onTidy && (
        <button className="ghost small" onMouseDown={(e) => e.preventDefault()} onClick={onTidy}>
          <Sparkles size={14} /> {t('Tidy up')} <Kbd keys={COMPOSING.ai} />
        </button>
      )}
    </>
  )
}
