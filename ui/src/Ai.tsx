import { CalendarDays, Check, CircleCheck, Sparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { api, apiStream, type Account, type AiProvider, type AiState, type Summary, type VoiceState } from './api'
import { DictationStrip, useSpokenLine } from './Dictation'
import { locale, phrase, t, tn, tx } from './i18n'
import { shown } from './keys'
import { computer, system } from './platform'
import { Choice, Hint, Switch } from './Settings'

/** Where a provider's key is kept, encrypted, on each system. */
const KEPT = {
  mac: phrase('Made at {link}. Kept encrypted on this Mac, with a key macOS keeps in the Keychain.'),
  windows: phrase('Made at {link}. Kept encrypted on this computer, with a key Windows keeps for your account.'),
  linux: phrase('Made at {link}. Kept encrypted on this computer, with a key your keyring keeps.'),
}

/** Each provider, as Settings → AI names it, where its keys are made, and what its keys look like. */
const PROVIDERS: Record<AiProvider, { name: string; keys?: string; looks?: string }> = {
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys', looks: 'sk-ant-…' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' },
  gemini: { name: 'Google Gemini', keys: 'https://aistudio.google.com/apikey', looks: 'AIza…' },
  other: { name: phrase('Other') },
}

export const OFF: AiState = { on: false, provider: null, model: null, quick: null, url: null, style: '', left: [], key: null, ready: false, usage: { input: 0, output: 0 } }

/**
 * Settings → AI: on or off, the provider, its key, which only ever shows by its last four characters, the model, how the user
 * writes, and which accounts' mail may be sent. Each change is saved as it is made, through PUT /api/ai, and `onChange` hears
 * the state the server then has.
 */
export function AiSettings({ state, accounts, onChange }: { state: AiState; accounts: Account[]; onChange: (state: AiState) => void }) {
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [checked, setChecked] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useId()
  const provider = state.provider ? PROVIDERS[state.provider] : null

  async function save(changes: Partial<AiState> & { key?: string }) {
    setError(null)
    try {
      onChange(await api<AiState>('ai', changes, 'PUT'))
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
      const { models } = await api<{ models: string[] }>('ai/check', {})
      setModels(models)
      setChecked({
        ok: true,
        text: state.provider === 'other' ? tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') : tn(models.length, 'The key works, with {n} model.', 'The key works, with {n} models.'),
      })
      if (!state.model && models[0]) await save({ model: models[0] })
    } catch (e) {
      setChecked({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  async function saveKey() {
    if (!key.trim()) return
    if (!(await save({ key }))) return
    setKey('')
    setReplacing(false)
  }

  // Another provider has other models, and its own key to check.
  useEffect(() => {
    setModels([])
    setChecked(null)
    setReplacing(false)
  }, [state.provider])

  const onKeyField = (e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), saveKey())

  return (
    <div className="ai-settings">
      <h2>AI</h2>
      <Switch label={t('Write with AI')} checked={state.on} onChange={(on) => save({ on })} />
      <Hint>
        {tx(
          'With a key of your own. Only what you ask about goes to the provider you pick, when you press {key}: what you’ve written and the message you answer, the conversation you read, or what a question finds in your mail. Nothing is sent in the background. Off, nothing of it shows.',
          { key: <kbd key="key">{shown('⌘J')}</kbd> },
        )}
      </Hint>

      {state.on && (
        <>
          <Choice
            label={t('Provider')}
            value={state.provider ?? ('' as AiProvider)}
            options={(Object.keys(PROVIDERS) as AiProvider[]).map((p) => [p, t(PROVIDERS[p].name)])}
            onChange={(provider) => save({ provider })}
          />
          {state.provider === 'gemini' && <Hint>{t('Google may use what is sent with a free Gemini key to improve its models; a key with billing set up keeps it out.')}</Hint>}
          {state.provider === 'other' && (
            <>
              <label className="stacked">
                <span>{t('Address')}</span>
                <input
                  key={state.url ?? ''}
                  defaultValue={state.url ?? ''}
                  placeholder="http://localhost:11434/v1"
                  spellCheck={false}
                  onBlur={(e) => e.target.value.trim() !== (state.url ?? '') && save({ url: e.target.value })}
                />
              </label>
              <Hint>{computer(t('Any server that speaks OpenAI’s API: Ollama or LM Studio on this Mac, which keep your mail on it, or OpenRouter and the like.'))}</Hint>
            </>
          )}

          {provider && (
            <div className="stacked">
              <span>{state.provider === 'other' ? t('Key, if it needs one') : t('Key')}</span>
              {state.key && !replacing ? (
                <div className="ai-key">
                  <code>…{state.key}</code>
                  <button className="ghost" onClick={() => setReplacing(true)}>
                    {t('Replace')}
                  </button>
                  <button className="ghost" onClick={() => save({ key: '' })}>
                    {t('Remove')}
                  </button>
                </div>
              ) : (
                <div className="ai-key">
                  <input type="password" aria-label={t('Key')} value={key} placeholder={provider.looks ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={onKeyField} />
                  <button className="primary" disabled={!key.trim()} onClick={saveKey}>
                    {t('Save')}
                  </button>
                </div>
              )}
              {provider.keys && (
                <p className="muted small hint">
                  {tx(KEPT[system], {
                    link: (
                      <a key="link" href={provider.keys}>
                        {provider.keys.replace(/^https:\/\//, '')}
                      </a>
                    ),
                  })}
                </p>
              )}
            </div>
          )}

          {provider && (
            <div className="stacked">
              <span>{t('Model')}</span>
              <div className="ai-key">
                <input
                  key={`${state.provider} ${state.model}`}
                  aria-label={t('Model')}
                  list={list}
                  defaultValue={state.model ?? ''}
                  placeholder={models[0] ?? t('Check, then pick one')}
                  spellCheck={false}
                  onBlur={(e) => e.target.value.trim() !== (state.model ?? '') && save({ model: e.target.value })}
                />
                <datalist id={list}>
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

          {provider && (
            <label className="stacked">
              <span>{t('Quick model')}</span>
              <input
                key={`${state.provider} ${state.quick}`}
                list={list}
                defaultValue={state.quick ?? ''}
                placeholder={state.model ?? t('The model above')}
                spellCheck={false}
                onBlur={(e) => e.target.value.trim() !== (state.quick ?? '') && save({ quick: e.target.value })}
              />
            </label>
          )}
          {provider && <Hint>{t('A cheaper one for summaries and searches. Left empty, the model above does them.')}</Hint>}

          <label className="stacked">
            <span>{t('How you write')}</span>
            <textarea
              key={state.style}
              rows={3}
              defaultValue={state.style}
              placeholder={t('Short and friendly. First names, no “Dear”. German to Germans, English to everyone else.')}
              onBlur={(e) => e.target.value.trim() !== state.style && save({ style: e.target.value })}
            />
          </label>
          <Hint>{t('Goes with everything AI writes for you.')}</Hint>

          {accounts.length > 0 && (
            <div className="stacked">
              <span>{t('Mail it may send')}</span>
              {accounts.map((a) => (
                <label key={a.id} className="check">
                  <input
                    type="checkbox"
                    checked={!state.left.includes(a.id)}
                    onChange={(e) => save({ left: e.target.checked ? state.left.filter((id) => id !== a.id) : [...state.left, a.id] })}
                  />
                  {a.email}
                </label>
              ))}
              <Hint>{t('An account left out is never sent, such as one whose organisation doesn’t allow it.')}</Hint>
            </div>
          )}

          <div className="stacked">
            <span>{t('This month')}</span>
            <p className="setting-status">
              {state.usage.input || state.usage.output
                ? t('{input} tokens sent, {output} written', { input: state.usage.input.toLocaleString(locale()), output: state.usage.output.toLocaleString(locale()) })
                : t('Nothing asked yet.')}
            </p>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

/** What Write with AI does, by what is in the draft: write it, write a reply, rewrite all of it, or rewrite what is selected. */
export type WriteMode = 'new' | 'reply' | 'rewrite' | 'selection'

const PROMPTS: Record<WriteMode, string> = {
  new: phrase('What should it say?'),
  reply: phrase('What should the reply say? ↵ alone drafts one.'),
  rewrite: phrase('How should it change? ↵ alone fixes spelling.'),
  selection: phrase('How should the selection change? ↵ alone fixes spelling.'),
}

/** Quick instructions for a rewrite, on ⌘1 to ⌘4: sent to the model in English, shown in the language of the app. */
export const QUICK = [phrase('Shorter'), phrase('Longer'), phrase('Friendlier'), phrase('More formal')]

/**
 * The line above the composer's text that takes what Write with AI should do: ↵ asks, ⌘1–⌘4 ask one of the quick
 * instructions for a rewrite, and Esc stops it while it writes, keeping what came, or else closes the line.
 */
export function WriteBar({ mode, running, error, onAsk, onClose, voice, tidying = false }: { mode: WriteMode; running: boolean; error: string | null; onAsk: (instruction: string) => void; onClose: () => void; voice?: VoiceState; tidying?: boolean }) {
  const [instruction, setInstruction] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const rewriting = mode === 'rewrite' || mode === 'selection'
  // ⌘D says the instruction; held, letting go asks.
  const d = useSpokenLine({ voice, value: instruction, setValue: setInstruction, onAsk: (said) => !running && onAsk(said) })

  useEffect(() => field.current?.focus(), [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const quick = rewriting && (e.metaKey || e.ctrlKey) ? QUICK[Number(e.key) - 1] : undefined
    if (d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') d.stop()
    else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !running) onAsk(instruction)
    else if (quick && !running) onAsk(quick)
    else if (e.key === 'Escape') onClose()
    // ⌘↵ and the composer's other keys still work from here.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="write-bar" role="group" aria-label={t('Write with AI')} aria-busy={running || undefined}>
      <Sparkles size={15} />
      <input ref={field} value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={onKeyDown} placeholder={tidying ? t('Tidying up what you dictated') : t(PROMPTS[mode])} aria-label={t(PROMPTS[mode])} readOnly={running} />
      {running ? (
        <span className="muted small">
          {tx('Writing… {key} stops', { key: <kbd key="key">Esc</kbd> })}
        </span>
      ) : (
        rewriting &&
        !instruction && (
          <span className="write-quick">
            {QUICK.map((q, i) => (
              <button key={q} className="ghost small" onMouseDown={(e) => e.preventDefault()} onClick={() => onAsk(q)} title={shown(`⌘${i + 1}`)}>
                {t(q)}
              </button>
            ))}
          </span>
        )
      )}
      {error && <span className="error small">{error}</span>}
      <DictationStrip d={d} voice={voice} onVoice={() => {}} />
    </div>
  )
}

/** Text with the [1]s an answer names messages by as buttons that open them. */
function Cited({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  return (
    <>
      {text.split(/(\[\d+\])/).map((piece, i) => {
        const n = Number(piece.match(/^\[(\d+)\]$/)?.[1])
        return n >= 1 && n <= count ? (
          <button key={i} className="cite" onClick={() => onCite(n - 1)} title={t('Open message {n}', { n })}>
            {n}
          </button>
        ) : (
          piece
        )
      })}
    </>
  )
}

type Exchange = { question: string; answer: string; running: boolean; error: string | null; kept?: boolean }

/**
 * ⌘J while reading: at the top of the conversation, what it is about, where it stands and what is asked of the user, then a
 * line for questions about it, each answer kept above the next. Esc in the line, or ⌘J, closes it.
 */
export function ConversationAsk({ items, subject, onTasks, onClose, voice }: { items: Summary[]; subject: string; onTasks?: () => void; onClose: () => void; voice?: VoiceState }) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [question, setQuestion] = useState('')
  const stopper = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const running = exchanges.some((e) => e.running)
  const d = useSpokenLine({ voice, value: question, setValue: setQuestion, onAsk: (said) => !running && (ask(said.trim()), setQuestion('')) })

  async function ask(asked: string) {
    // What was said already goes with a question, the summary as the answer to asking for one.
    const before = exchanges.filter((e) => e.answer && !e.error).map(({ question, answer }) => ({ question: question || 'Summarize the conversation.', answer }))
    const at = exchanges.length
    const stop = (stopper.current = new AbortController())
    const change = (fields: Partial<Exchange>) => setExchanges((list) => list.map((e, i) => (i === at ? { ...e, ...fields } : e)))
    setExchanges((list) => [...list, { question: asked, answer: '', running: true, error: null }])
    try {
      await apiStream('ai/summary', { items, subject, question: asked, before }, stop.signal, (text, part) =>
        setExchanges((list) => list.map((e, i) => (i === at ? { ...e, answer: e.answer + text, kept: part.kept || e.kept } : e))),
      )
      change({ running: false })
    } catch (e) {
      if (!stop.signal.aborted) change({ running: false, error: (e as Error).message })
    }
  }

  // Opening it asks for the summary, which comes at once where one is kept.
  useEffect(() => {
    ask('')
    field.current?.focus()
    return () => stopper.current?.abort()
  }, [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') d.stop()
    else if (e.key === 'Enter' && question.trim() && !running) (ask(question.trim()), setQuestion(''))
    else if (e.key === 'Escape') running ? (stopper.current?.abort(), setExchanges((l) => l.map((x) => ({ ...x, running: false })))) : onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <section className="ai-panel" aria-label={t('AI about this conversation')}>
      {exchanges.map((x, i) => (
        <div key={i} className="ai-exchange" aria-busy={x.running || undefined}>
          {x.question && <p className="ai-question">{x.question}</p>}
          <p className="ai-answer">
            {!x.question && <Sparkles size={14} />}
            {x.answer || (x.running ? <span className="muted">{x.question ? t('Thinking…') : t('Summarizing…')}</span> : null)}
          </p>
          {x.error && <p className="error">{x.error}</p>}
        </div>
      ))}
      <div className="write-bar">
        <Sparkles size={15} />
        <input ref={field} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={onKeyDown} placeholder={t('Ask about this conversation…')} aria-label={t('Ask about this conversation')} />
        {onTasks && (
          <button type="button" className="ghost small" onClick={onTasks}>
            <CircleCheck size={14} /> {t('Suggest tasks')}
          </button>
        )}
        <span className="muted small">
          {running ? tx('{key} stops', { key: <kbd key="key">Esc</kbd> }) : tx('{key} closes', { key: <kbd key="key">Esc</kbd> })}
        </span>
        <DictationStrip d={d} voice={voice} onVoice={() => {}} />
      </div>
    </section>
  )
}

/** A task the AI suggests from a conversation: what to do, and when it is due, a day or an instant, or null. */
export type Suggestion = { title: string; due: string | null }

/**
 * ⌘J → Suggest tasks: what the conversation asks of the user, as the AI lists it, each a line to make into a task linked
 * to the conversation. ↑ and ↓ go through them, ↵ makes the one picked, Tab opens it in the line that makes a task first,
 * to change it; Esc closes.
 */
export function SuggestedTasks({ items, subject, onMake, onEdit, onClose }: { items: Summary[]; subject: string; onMake: (s: Suggestion) => Promise<void>; onEdit: (s: Suggestion) => void; onClose: () => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState(0)
  const [made, setMade] = useState<Set<number>>(new Set())
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    let current = true
    api<{ suggestions: Suggestion[] }>('ai/tasks', { items, subject })
      .then(({ suggestions }) => current && setSuggestions(suggestions))
      .catch((e) => current && setError(e.message))
    panel.current?.focus()
    return () => {
      current = false
    }
  }, [])

  async function make(i: number) {
    const s = suggestions?.[i]
    if (!s || made.has(i)) return
    try {
      await onMake(s)
      setMade((m) => new Set([...m, i]))
      setPicked((p) => Math.min(p + 1, (suggestions?.length ?? 1) - 1))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    const count = suggestions?.length ?? 0
    if (e.key === 'ArrowDown' || e.key === 'j') setPicked((p) => Math.min(p + 1, Math.max(count - 1, 0)))
    else if (e.key === 'ArrowUp' || e.key === 'k') setPicked((p) => Math.max(p - 1, 0))
    else if (e.key === 'Enter') make(picked)
    else if (e.key === 'Tab' && suggestions?.[picked]) onEdit(suggestions[picked])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const when = (due: string) =>
    new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(due.length > 10 && { hour: 'numeric', minute: '2-digit' }) }).format(new Date(due.length > 10 ? due : `${due}T00:00:00`))
  return (
    <section className="ai-panel ai-tasks" aria-label={t('Suggested tasks')} tabIndex={-1} ref={panel} onKeyDown={onKeyDown}>
      <p className="ai-answer">
        <Sparkles size={14} />
        {error ? <span className="error">{error}</span> : !suggestions ? <span className="muted">{t('Looking for what this asks of you…')}</span> : suggestions.length ? t('What this conversation asks of you:') : t('Nothing here asks anything of you.')}
      </p>
      {suggestions && suggestions.length > 0 && (
        <div className="suggested" role="listbox" aria-label={t('Tasks to make')}>
          {suggestions.map((s, i) => (
            <div key={i} role="option" aria-selected={i === picked} className="suggested-task" data-selected={i === picked || undefined} data-made={made.has(i) || undefined} onMouseEnter={() => setPicked(i)} onClick={() => make(i)}>
              {made.has(i) ? <Check size={14} className="made" aria-label={t('Made')} /> : <CircleCheck size={14} />}
              <span className="suggested-title">{s.title}</span>
              {s.due && (
                <span className="muted small">
                  <CalendarDays size={12} /> {when(s.due)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="write-bar">
        <span className="muted small">
          {tx('{enter} makes it, linked to this conversation · {tab} changes it first · {esc} closes', { enter: <kbd key="e">↵</kbd>, tab: <kbd key="t">Tab</kbd>, esc: <kbd key="x">Esc</kbd> })}
        </span>
      </div>
    </section>
  )
}

export type Found = { summary: Summary; query: string }

/**
 * ⌘J from the list: a question to all the mail, answered from what its searches find, with the messages it read below,
 * numbered as the answer names them. ↑ and ↓ go through them and ↵ opens one, or a click on it or on its number.
 */
export function AskMail({ onOpen, onClose, voice }: { onOpen: (found: Found) => void; onClose: () => void; voice?: VoiceState }) {
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState('')
  const [queries, setQueries] = useState<string[] | null>(null)
  const [sources, setSources] = useState<Found[]>([])
  const [picked, setPicked] = useState(-1)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)

  useEffect(() => () => stopper.current?.abort(), [])
  const d = useSpokenLine({ voice, value: question, setValue: (said) => (setQuestion(said), setPicked(-1)), onAsk: (said) => ask(said) })

  async function ask(said = question) {
    stopper.current?.abort()
    const stop = (stopper.current = new AbortController())
    setAsked(said.trim())
    setAnswer('')
    setQueries(null)
    setSources([])
    setPicked(-1)
    setError(null)
    setRunning(true)
    try {
      await apiStream('ai/ask', { question: said.trim() }, stop.signal, (text, part) => {
        if (part.sources) (setSources(part.sources), setQueries(part.queries ?? []))
        if (text) setAnswer((a) => a + text)
      })
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message)
    }
    if (!stop.signal.aborted) setRunning(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') d.stop()
    else if (step && sources.length) setPicked((p) => Math.max(-1, Math.min(sources.length - 1, p + step)))
    else if (e.key === 'Enter' && picked >= 0) onOpen(sources[picked])
    else if (e.key === 'Enter' && question.trim() && (question.trim() !== asked || !running)) ask()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette ask-mail" role="dialog" aria-label={t('Ask your mail')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Sparkles size={16} />
          <input autoFocus value={question} onChange={(e) => (setQuestion(e.target.value), setPicked(-1))} placeholder={t('Ask your mail: when does my lease end?')} aria-label={t('Ask your mail')} />
        </label>
        <DictationStrip d={d} voice={voice} onVoice={() => {}} />
        <div className="palette-list">
          {!asked && <div className="palette-item muted">{computer(t('The question becomes searches of the mail on this Mac; what they find goes to the model, which answers from it.'))}</div>}
          {asked && queries === null && !error && (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Searching…')}
            </div>
          )}
          {queries && (
            <div className="palette-item muted small">
              {tx('Searched for {queries}', {
                queries: queries.map((q, i) => (
                  <code key={q}>
                    {i ? ' · ' : ''}
                    {q}
                  </code>
                )),
              })}
            </div>
          )}
          {queries && !sources.length && !running && !error && <div className="palette-item">{t('Nothing in your mail matched.')}</div>}
          {(answer || (running && sources.length > 0)) && (
            <div className="ask-answer" aria-busy={running || undefined}>
              {answer ? <Cited text={answer} count={sources.length} onCite={(i) => onOpen(sources[i])} /> : <span className="muted">{tn(sources.length, 'Reading {n} message…', 'Reading {n} messages…')}</span>}
            </div>
          )}
          {error && (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          )}
          {sources.map((s, i) => (
            <button key={s.summary.id} className="palette-item ask-source" aria-selected={i === picked} data-selected={i === picked || undefined} onMouseEnter={() => setPicked(i)} onClick={() => onOpen(s)}>
              <span className="ask-number">{i + 1}</span>
              <strong>{s.summary.from.name || s.summary.from.address}</strong>
              <span className="ask-subject">{s.summary.subject || t('(no subject)')}</span>
              <time className="muted small">{new Date(s.summary.date).toLocaleDateString(locale(), { dateStyle: 'medium' })}</time>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
