import { Download, MicOff, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { call, type AiState, type Heard, type SpeechProvider, type VoiceChanges, type VoiceDownload, type VoiceEngine, type VoiceLanguage, type VoiceState } from '../api'
import { size } from '../compose/largest'
import { commandOf, fitted, withNames, type Command } from './spoken'
import { phrase, t, tn, tx } from '../i18n'
import { shown, titled } from '../keys'
import { computer, mac, system } from '../platform'
import { Choice, Hint, Switch } from '../components/Controls'
import { download, listen, VoiceError, type Listening } from './voice'

/*
 * Dictation (⌘D): the hook that listens and delivers what is heard, the strip below the text that shows its state
 * (including what must be set up first when it can't start yet), and dictation's part of Settings → Writing. See VOICE.md.
 */

/** Each language's own name, as the strip offers it for switching. */
const OWN_NAMES: Record<VoiceLanguage, string> = { en: 'English', de: 'Deutsch' }
const SHORT: Record<VoiceLanguage, string> = { en: 'EN', de: 'DE' }
// Dictation stops by itself after this long (ms) without a word.
const SILENCE = 20_000
const LANGUAGES = 'dispatch.voice.languages'

/** The language last used with a person, stored in this browser only. */
function remembered(key?: string): VoiceLanguage | undefined {
  if (!key) return undefined
  try {
    return JSON.parse(localStorage.getItem(LANGUAGES) ?? '{}')[key]
  } catch {
    return undefined
  }
}
function remember(key: string | undefined, language: VoiceLanguage) {
  if (!key) return
  try {
    localStorage.setItem(LANGUAGES, JSON.stringify({ ...JSON.parse(localStorage.getItem(LANGUAGES) ?? '{}'), [key]: language }))
  } catch {
    // Without storage, the conversation's language stays the first guess.
  }
}

export type Phase = 'idle' | 'starting' | 'listening' | 'stopping'
/** Why dictation isn't listening: a message, plus a `reason` that decides what the user can do about it. */
export type Problem = { text: string; reason: VoiceError['reason'] | 'engine' | 'silence' | 'apple-download'; needs?: string }

type Options = {
  voice: VoiceState | undefined
  /** The language of the message being answered; the first guess. */
  hint?: VoiceLanguage
  /** Who the message is for; their language is remembered. */
  person?: string
  /**
   * Names the recogniser should expect, read when dictation starts. They are passed to the engine, and heard words that
   * sound like one are respelled to match (`withNames`), because Apple's recogniser takes no words to expect.
   */
  names?: () => string[]
  /** Receives a recognised phrase to insert. */
  onWords: (text: string) => void
  /** Receives a spoken command; `stop` is handled by dictation itself. */
  onCommand?: (command: Exclude<Command, 'stop'>) => void
  onStart?: () => void
  onEnd?: () => void
}

export type Dictation = ReturnType<typeof useDictation>

/** Listens on request and delivers each phrase or command as it is heard; `key` handles ⌘D, tapped or held. */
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
  // The dot that follows the voice level; updated about ten times a second directly on the element, without re-rendering.
  const dot = useRef<HTMLElement | null>(null)
  const latest = useRef({ voice, onWords, onCommand, onStart, onEnd })
  latest.current = { voice, onWords, onCommand, onStart, onEnd }

  const languages = voice?.languages.length ? voice.languages : (['en', 'de'] as VoiceLanguage[])
  const usable = Boolean(voice?.on && voice.needs !== 'helper')
  const enter = (next: Phase) => setPhase((phaseNow.current = next))

  // The names for this session, read when it starts.
  const known = useRef<string[]>([])
  // The language picked with ⇧⌘D, which stays the language listened in.
  const chosen = useRef<VoiceLanguage | null>(null)
  // Resolves when the listening session and everything after it has finished.
  const ending = useRef<Promise<void>>(Promise.resolve())

  function onLine(line: Heard) {
    if (line.volatile !== undefined) setVolatile(withNames(line.volatile, known.current))
    if (line.final !== undefined) {
      lastSound.current = Date.now()
      setVolatile('')
      // Hearing words again clears an earlier engine error.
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
      // A language whose model isn't on this Mac yet is offered for download.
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

  /** Switches to the other language, remembered for the person; when listening, restarts in it. */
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

  /**
   * Handles ⌘D: tapped it starts and stops, held it listens until ⌘ is released (on Windows and Linux, either key),
   * and ⇧⌘D switches the language. Returns whether the key was dictation's.
   */
  function key(e: KeyboardEvent | ReactKeyboardEvent): boolean {
    if (!usable && !problem) return false
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'd') return false
    if (e.shiftKey) switchLanguage()
    else if (e.repeat) phaseNow.current !== 'idle' && setHeld(true)
    else toggle()
    return true
  }

  // Releasing a held ⌘D stops dictation. macOS sends no keyup for D while ⌘ is down, only for ⌘.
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

  // Stops after SILENCE ms (20 seconds) without a word.
  useEffect(() => {
    if (phase !== 'listening') return
    const timer = setInterval(() => {
      if (Date.now() - lastSound.current < SILENCE) return
      stop('silence')
      setProblem({ text: t('Stopped after 20 seconds without a word.'), reason: 'silence' })
    }, 1000)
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

/**
 * Dictation into a single input line (such as the ⌘J instruction or question lines): heard text is appended to
 * `value`, and releasing a held ⌘D calls `onAsk(value)` as ↵ would; when tapped, the words wait for ↵.
 */
export function useSpokenLine({ voice, value, setValue, onAsk, hint }: { voice: VoiceState | undefined; value: string; setValue: (value: string) => void; onAsk: (value: string) => void; hint?: VoiceLanguage }) {
  const latest = useRef(value)
  latest.current = value
  const heldOnce = useRef(false)
  const dictation = useDictation({
    voice,
    hint,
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

/**
 * The strip below the text. While listening it shows the voice-level dot, the language, the not-yet-final words and
 * the keys; otherwise why dictation isn't listening and what to do about it; otherwise `after` (the composer's
 * message once dictation has stopped).
 */
export function DictationStrip({ d, voice, after, onVoice, onSetup }: { d: Dictation; voice: VoiceState | undefined; after?: ReactNode; onVoice: (voice: VoiceState) => void; onSetup?: () => void }) {
  const other = d.languages.find((l) => l !== d.language)
  if (d.phase !== 'idle')
    return (
      <div className="dictation" role="status" aria-label={t('Dictation')} data-held={d.held || undefined}>
        <span className="listening" ref={(el) => void (d.dot.current = el)} aria-hidden />
        <button className="language" onMouseDown={(e) => e.preventDefault()} onClick={d.switchLanguage} title={titled(t('Switch the language'), shown('⇧⌘D'))} disabled={!other}>
          {SHORT[d.language]}
        </button>
        {d.problem && d.phase === 'listening' ? (
          // An error while listening shows immediately, not only after it has stopped.
          <span className="error">{d.problem.text}</span>
        ) : (
          <span className={d.volatile ? 'heard' : 'heard waiting'}>{d.volatile || (d.phase === 'starting' ? t('Starting…') : d.phase === 'stopping' ? t('Finishing…') : t('Listening…'))}</span>
        )}
        <span className="keys">
          {d.held
            ? tx('Let go of {key} to stop', { key: <kbd key="key">{mac ? '⌘' : 'Ctrl'}</kbd> })
            : tx('{stop} stops', { stop: <kbd key="stop">{shown('⌘D')}</kbd> })}
          {other && !d.held && (
            <>
              {' '}
              <kbd>{shown('⇧⌘D')}</kbd> {OWN_NAMES[other]}
            </>
          )}
        </span>
      </div>
    )
  if (d.problem) return <Trouble d={d} voice={voice} onVoice={onVoice} onSetup={onSetup} />
  if (d.notice === 'slow')
    return (
      <div className="dictation" role="status">
        <span className="said">{computer(t('This Mac can’t keep up with Whisper’s model. The smaller one in Settings → Writing is faster.'))}</span>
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

/** Explains why dictation isn't listening and offers the way past it: a permission to grant, an engine to pick, a model to download. */
function Trouble({ d, voice, onVoice, onSetup }: { d: Dictation; voice: VoiceState | undefined; onVoice: (voice: VoiceState) => void; onSetup?: () => void }) {
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const stopper = useRef<AbortController | null>(null)
  useEffect(() => () => stopper.current?.abort(), [])
  const problem = d.problem!

  async function fetchModel(what: VoiceDownload, engine?: VoiceEngine) {
    setError('')
    setProgress(0)
    const stop = (stopper.current = new AbortController())
    try {
      if (engine) onVoice(await call('PUT /api/voice', { engine }))
      await download(what, setProgress, stop.signal)
      if (stop.signal.aborted) return
      onVoice(await call('GET /api/voice'))
      setProgress(null)
      d.clear()
      // Listen in the language that was just downloaded.
      d.start('language' in what ? what.language : undefined)
    } catch (e) {
      if (stop.signal.aborted) return
      setProgress(null)
      setError((e as Error).message)
    }
  }

  async function useProvider() {
    onVoice(await call('PUT /api/voice', { engine: 'provider' }))
    d.clear()
    onSetup?.()
  }

  const dismiss = (
    <button className="ghost small" onClick={() => (stopper.current?.abort(), d.clear())}>
      {progress === null ? t('Not now') : t('Stop')}
    </button>
  )
  const downloading = progress !== null && (
    <>
      <progress value={progress} max={1} aria-label={t('Downloaded')} />
      <span className="muted small">{Math.round(progress * 100)} %</span>
    </>
  )

  let body: ReactNode
  if (problem.needs === 'choice') {
    const turbo = voice?.models.turbo.size ?? 574_000_000
    body = (
      <>
        <span className="said">
          {voice?.engines.whisper
            ? tx('How should Dispatch hear you? {whisper} works offline, {size}; {provider} uses your key.', {
                whisper: <b key="whisper">Whisper</b>,
                size: size(turbo),
                provider: <b key="provider">{t('A speech provider')}</b>,
              })
            : t('Dictation needs a speech provider, such as Groq, and your key.')}
        </span>
        {downloading}
        {progress === null && voice?.engines.whisper && (
          <button className="ghost small" onClick={() => fetchModel({ model: voice.model }, 'whisper')}>
            <Download size={14} /> {t('Download Whisper')}
          </button>
        )}
        {progress === null && (
          <button className="ghost small" onClick={useProvider}>
            {t('Use a speech provider')}
          </button>
        )}
      </>
    )
  } else if (problem.needs === 'download')
    body = (
      <>
        <span className="said">{computer(t('Whisper needs its speech model, {size}, downloaded once. Nothing you say leaves this Mac.', { size: size(voice?.models[voice.model].size ?? 0) }))}</span>
        {downloading}
        {progress === null && voice && (
          <button className="ghost small" onClick={() => fetchModel({ model: voice.model })}>
            <Download size={14} /> {t('Download')}
          </button>
        )}
      </>
    )
  else if (problem.reason === 'apple-download')
    body = (
      <>
        <span className="said">{t('{language} needs a download, once, before this Mac can hear it.', { language: OWN_NAMES[d.language] })}</span>
        {downloading}
        {progress === null && (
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
        {(problem.reason === 'microphone' || problem.reason === 'recognition') && desktopSettings(problem.reason)}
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

/** Button opening the system settings for a refused permission; on a Mac, Dispatch must be restarted after allowing it. */
function desktopSettings(reason: 'microphone' | 'recognition') {
  if (system === 'linux') return null
  return (
    <>
      <button className="ghost small" onClick={() => call('POST /api/voice/system-settings', { what: reason }).catch(() => {})}>
        {t('Open settings')}
      </button>
      {mac && <span className="muted small">{t('Then start Dispatch again.')}</span>}
    </>
  )
}

/** The composer's message after dictation stops: the word count, ⌘Z to undo, and Tidy up where AI is on. */
export function Dictated({ words, onTidy }: { words: number; onTidy?: () => void }) {
  return (
    <>
      <span className="said">{tx('{words} dictated. {undo} takes them back.', { words: tn(words, '{n} word', '{n} words'), undo: <kbd key="undo">{shown('⌘Z')}</kbd> })}</span>
      {onTidy && (
        <button className="ghost small" onMouseDown={(e) => e.preventDefault()} onClick={onTidy}>
          <Sparkles size={14} /> {t('Tidy up')} <kbd>{shown('⌘J')}</kbd>
        </button>
      )}
    </>
  )
}

const PROVIDERS: Record<SpeechProvider, { name: string; keys?: string; looks?: string }> = {
  groq: { name: 'Groq', keys: 'https://console.groq.com/keys', looks: 'gsk_…' },
  mistral: { name: 'Mistral', keys: 'https://console.mistral.ai/api-keys', looks: '…' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' },
  other: { name: phrase('Other (OpenAI-compatible)') },
}

const ENGINES: Record<VoiceEngine, string> = {
  apple: phrase('This Mac'),
  whisper: phrase('Whisper on this computer'),
  provider: phrase('A speech provider'),
}

/**
 * Settings → Writing → Dictation: on/off, languages, the recognition engine (Apple's, Whisper, or a speech provider
 * with its key), Whisper's model, Tidy up, and spoken commands. Each change is saved with PUT /api/voice and
 * `onChange` receives the server's resulting state.
 */
export function DictationSettings({ state, ai, onChange }: { state: VoiceState; ai?: AiState; onChange: (state: VoiceState) => void }) {
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [checked, setChecked] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<Record<string, number>>({})
  const stopper = useRef<AbortController | null>(null)
  useEffect(() => () => stopper.current?.abort(), [])
  const provider = state.provider ? PROVIDERS[state.provider] : null

  // Ask the helper for Apple's recognition status when the section opens.
  useEffect(() => {
    call('GET /api/voice').then(onChange, () => {})
  }, [])

  async function save(changes: VoiceChanges) {
    setError(null)
    try {
      onChange(await call('PUT /api/voice', changes))
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  async function check() {
    setBusy(true)
    setChecked(null)
    try {
      const { models } = await call('POST /api/voice/check')
      setModels(models)
      setChecked({ ok: true, text: tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') })
    } catch (e) {
      setChecked({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  async function fetchModel(id: string, what: VoiceDownload) {
    const stop = (stopper.current = new AbortController())
    setProgress((p) => ({ ...p, [id]: 0 }))
    setError(null)
    try {
      await download(what, (fraction) => setProgress((p) => ({ ...p, [id]: fraction })), stop.signal)
      onChange(await call('GET /api/voice'))
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message)
    } finally {
      setProgress(({ [id]: _, ...rest }) => rest)
    }
  }

  async function removeModel(model: 'turbo' | 'small') {
    try {
      onChange(await call('DELETE /api/voice/models/:model', { model }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function saveKey() {
    if (!key.trim() || !(await save({ key }))) return
    setKey('')
    setReplacing(false)
  }

  const engines = (Object.keys(ENGINES) as VoiceEngine[]).filter((e) => (e === 'apple' ? state.engines.apple : e === 'whisper' ? state.engines.whisper : true))
  const engineName = (e: VoiceEngine) => (e === 'whisper' && state.engines.apple ? t('Whisper, also for mixed languages') : computer(t(ENGINES[e])))
  const downloading = (id: string) =>
    progress[id] !== undefined && (
      <span className="nowrap">
        <progress value={progress[id]} max={1} aria-label={t('Downloaded')} /> {Math.round(progress[id] * 100)} %
      </span>
    )

  return (
    <div className="dictation-settings">
      <h3>{t('Dictation')}</h3>
      <Switch label={t('Dictate with {key}', { key: shown('⌘D') })} checked={state.on} onChange={(on) => save({ on })} />
      <Hint>{t('In a message, and when reading to start a reply. Tap to start and stop, or hold while you speak.')}</Hint>

      {state.on && (
        <>
          <div className="stacked">
            <span>{t('Languages')}</span>
            {(['en', 'de'] as VoiceLanguage[]).map((language) => {
              const status = state.engine === 'apple' ? state.apple?.locales[language === 'en' ? 'en-US' : 'de-DE'] : undefined
              return (
                <Switch
                  key={language}
                  label={OWN_NAMES[language]}
                  note={
                    status === 'installed'
                      ? t('On this Mac')
                      : status === 'downloadable'
                        ? downloading(language) || (
                            <button className="link" onClick={() => fetchModel(language, { language })}>
                              {t('Download')}
                            </button>
                          )
                        : status === 'settings'
                          ? t('Download it in System Settings → Keyboard → Dictation.')
                          : status === 'unsupported' && t('macOS can’t hear it')
                  }
                  checked={state.languages.includes(language)}
                  disabled={state.languages.length === 1 && state.languages.includes(language)}
                  onChange={(on) => save({ languages: on ? [...state.languages, language] : state.languages.filter((l) => l !== language) })}
                />
              )
            })}
            <Hint>{tx('The conversation’s to begin with; {key} switches.', { key: <kbd key="key">{shown('⇧⌘D')}</kbd> })}</Hint>
          </div>

          <Choice label={t('Recognise speech with')} value={state.engine ?? ('' as VoiceEngine)} options={engines.map((e) => [e, engineName(e)])} onChange={(engine) => save({ engine })} />
          <Hint>
            {state.engine === 'provider'
              ? t('Your voice goes to your provider with your key, only while you dictate, with the names of the people in the conversation so they come out right. None of the mail goes with it.')
              : computer(t('On this Mac: nothing you say leaves it, also offline.'))}
          </Hint>

          {state.engine === 'whisper' && (
            <div className="stacked">
              <span>{t('Whisper’s model')}</span>
              {(['turbo', 'small'] as const).map((model) => (
                <div key={model} className="check-row">
                  <label className="check">
                    <input type="radio" name="whisper-model" checked={state.model === model} onChange={() => save({ model })} />
                    {model === 'turbo' ? t('Accurate, {size}', { size: size(state.models.turbo.size) }) : t('Fast, {size}', { size: size(state.models.small.size) })}
                  </label>
                  {downloading(model) ||
                    (state.models[model].here ? (
                      <button className="link" onClick={() => removeModel(model)}>
                        {t('Remove')}
                      </button>
                    ) : (
                      <button className="link" onClick={() => fetchModel(model, { model })}>
                        {t('Download')}
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}

          {state.engine === 'provider' && (
            <>
              <Choice
                label={t('Speech provider')}
                value={state.provider ?? ('' as SpeechProvider)}
                options={(Object.keys(PROVIDERS) as SpeechProvider[]).map((p) => [p, t(PROVIDERS[p].name)])}
                onChange={(provider) => (setModels([]), setChecked(null), setReplacing(false), save({ provider }))}
              />
              {state.provider === 'other' && (
                <label className="stacked">
                  <span>{t('Address')}</span>
                  <input
                    key={state.url ?? ''}
                    defaultValue={state.url ?? ''}
                    placeholder="http://localhost:8080/v1"
                    spellCheck={false}
                    onBlur={(e) => e.target.value.trim() !== (state.url ?? '') && save({ url: e.target.value })}
                  />
                </label>
              )}
              {provider && (
                <div className="stacked">
                  <span>{state.provider === 'other' ? t('Key, if it needs one') : t('Key')}</span>
                  {state.key && !replacing ? (
                    <div className="ai-key">
                      <code>…{state.key}</code>
                      {state.borrowed ? (
                        <span className="muted small">{t('The key in Settings → AI')}</span>
                      ) : (
                        <>
                          <button className="ghost" onClick={() => setReplacing(true)}>
                            {t('Replace')}
                          </button>
                          <button className="ghost" onClick={() => save({ key: '' })}>
                            {t('Remove')}
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="ai-key">
                      <input type="password" aria-label={t('Key')} value={key} placeholder={provider.looks ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), saveKey())} />
                      <button className="primary" disabled={!key.trim()} onClick={saveKey}>
                        {t('Save')}
                      </button>
                    </div>
                  )}
                  {provider.keys && (
                    <p className="muted small hint">
                      {tx('Made at {link}.', { link: <a key="link" href={provider.keys}>{provider.keys.replace(/^https:\/\//, '')}</a> })}
                    </p>
                  )}
                </div>
              )}
              {provider && (
                <div className="stacked">
                  <span>{t('Model')}</span>
                  <div className="ai-key">
                    <input
                      key={`${state.provider} ${state.providerModel}`}
                      aria-label={t('Model')}
                      list="speech-models"
                      defaultValue={state.providerModel ?? ''}
                      placeholder={t('Its usual one')}
                      spellCheck={false}
                      onBlur={(e) => e.target.value.trim() !== (state.providerModel ?? '') && save({ providerModel: e.target.value })}
                    />
                    <datalist id="speech-models">
                      {models.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                    <button className="ghost" onClick={check} disabled={busy}>
                      {busy ? t('Checking…') : t('Check')}
                    </button>
                  </div>
                  {checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
                </div>
              )}
              <div className="stacked">
                <span>{t('This month')}</span>
                <p className="setting-status">{state.usage ? tn(Math.ceil(state.usage / 60), '{n} minute heard', '{n} minutes heard') : t('Nothing heard yet.')}</p>
              </div>
            </>
          )}

          {ai?.on && (
            <Choice
              label={t('Tidy up what I dictate with AI')}
              value={state.tidy}
              options={[
                ['ask', t('When I press {key}', { key: shown('⌘J') })],
                ['always', t('Every time I stop')],
              ]}
              onChange={(tidy) => save({ tidy })}
            />
          )}

          <Switch label={t('Spoken commands')} checked={state.commands} onChange={(commands) => save({ commands })} />
          <Hint>{t('“New line”, “new paragraph”, “bullet”, “quote”, “delete that”, “stop listening”; in German “neue Zeile”, “neuer Absatz”, “Aufzählung”, “Zitat”, “lösch das”, “Diktat beenden”. Said alone, between pauses.')}</Hint>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
