import { CalendarDays, Check, ChevronDown, CircleCheck, Languages, Play, Sparkles } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, apiStream, type Account, type AiProvider, type AiState, type Summary, type VoiceState } from '../api'
import { msOf, type Occurrence } from '../calendar/calendar'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { languageName, locale, phrase, readingLanguage, t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { computer } from '../platform'
import { Hint, Switch } from './Settings'

/** Each provider, as Settings → AI names it, where its keys are made, and what its keys look like. */
const PROVIDERS: Record<AiProvider, { name: string; keys?: string; looks?: string }> = {
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys', looks: 'sk-ant-…' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' },
  gemini: { name: 'Google Gemini', keys: 'https://aistudio.google.com/apikey', looks: 'AIza…' },
  other: { name: phrase('Other') },
}

export const OFF: AiState = {
  on: false,
  provider: null,
  model: null,
  quick: null,
  url: null,
  style: '',
  left: [],
  key: null,
  ready: false,
  resolved: { model: null, quick: null },
  usage: { input: 0, output: 0, cost: 0, priced: true, models: [] },
}

/** What the provider lists, from POST /api/ai/check: its models, their names, and the families that stand for one. */
type Catalog = { models: string[]; names: Record<string, string>; families: { name: string; id: string }[]; resolved: AiState['resolved'] }

/**
 * Settings → AI: on or off, at the top for all to see; the provider, as tabs over its own settings: the address of another
 * server, the key, which only ever shows by its last four characters, and the models; how the user writes, which accounts'
 * mail may be sent, and what the month's use has come to. Each change is saved as it is made, through PUT /api/ai, and
 * `onChange` hears the state the server then has. `onTour` takes the tour of what AI does, offered until it is taken once.
 */
export function AiSettings({ state, accounts, onChange, onTour }: { state: AiState; accounts: Account[]; onChange: (state: AiState) => void; onTour?: () => void }) {
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [checked, setChecked] = useState<{ ok: boolean; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tabs = useId()
  const provider = state.provider ? PROVIDERS[state.provider] : null
  const reachable = state.on && !!state.provider && (state.provider === 'other' ? !!state.url : !!state.key)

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

  async function saveKey() {
    if (!key.trim()) return
    if (!(await save({ key }))) return
    setKey('')
    setReplacing(false)
  }

  // Another provider has other models, and its own key to check.
  useEffect(() => {
    setCatalog(null)
    setChecked(null)
    setReplacing(false)
  }, [state.provider])

  // The models to pick from, listed as soon as the provider can be asked, which shows that the key works or says why
  // not, and picks the first if none is; asking for the list sends no mail.
  useEffect(() => {
    if (!reachable) return
    let current = true
    api<Catalog>('ai/check', {})
      .then((listed) => {
        if (!current) return
        const { models } = listed
        setCatalog(listed)
        setChecked({
          ok: true,
          text: state.provider === 'other' ? tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') : tn(models.length, 'The key works, with {n} model.', 'The key works, with {n} models.'),
        })
        if (!state.model && models[0]) save({ model: models[0] })
      })
      .catch((e) => current && (setCatalog(null), setChecked({ ok: false, text: (e as Error).message })))
    return () => void (current = false)
  }, [reachable, state.provider, state.key, state.url])

  const onKeyField = (e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), saveKey())
  // What a family stands for, as the server last said, which each change brings; else as the list says.
  const resolvedOf = (value: string | null, which: 'model' | 'quick') =>
    state.resolved[which] ?? catalog?.families.find((f) => f.name.toLowerCase() === value?.trim().toLowerCase())?.id ?? null
  const order = Object.keys(PROVIDERS) as AiProvider[]

  // ← and → go from tab to tab, as tabs do.
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const at = state.provider ? order.indexOf(state.provider) : -1
    const next = order[(at + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length]
    save({ provider: next })
    document.getElementById(`${tabs}-${next}`)?.focus()
  }

  return (
    <div className="ai-settings">
      <h2>{t('AI')}</h2>
      <label className="ai-enable" data-on={state.on || undefined}>
        <span className="ai-enable-icon" aria-hidden="true">
          <Sparkles size={20} />
        </span>
        <span className="ai-enable-text">
          <strong>{t('Enable AI features')}</strong>
          <span className="muted small">
            {tx('With your own key. Only what you ask about is sent, when you press {key}.', { key: <kbd key="key">{shown('⌘J')}</kbd> })}
          </span>
        </span>
        <input type="checkbox" role="switch" checked={state.on} onChange={(e) => save({ on: e.target.checked })} />
      </label>
      {state.ready && onTour && (
        <button className="ai-tour" onClick={onTour}>
          <span className="ai-tour-play" aria-hidden>
            <Play size={14} />
          </span>
          <span>
            <strong>{t('Take the AI tour')}</strong>
            <span className="muted small">{shown(t('Where each part of it is, a step at a time. Later, ⌘K → Tour: AI.'))}</span>
          </span>
        </button>
      )}

      {state.on && (
        <>
          <h3>{t('Provider')}</h3>
          <div className="ai-tabs" role="tablist" aria-label={t('Provider')} onKeyDown={onTabKey}>
            {order.map((p) => (
              <button
                key={p}
                id={`${tabs}-${p}`}
                type="button"
                role="tab"
                aria-selected={p === state.provider}
                aria-controls={`${tabs}-panel`}
                tabIndex={p === (state.provider ?? order[0]) ? 0 : -1}
                onClick={() => p !== state.provider && save({ provider: p })}
              >
                {t(PROVIDERS[p].name)}
              </button>
            ))}
          </div>
          <div className="settings-card ai-provider" role="tabpanel" id={`${tabs}-panel`} aria-labelledby={state.provider ? `${tabs}-${state.provider}` : undefined}>
            {!provider && <p className="settings-card-empty">{t('Pick a provider.')}</p>}
            {state.provider === 'gemini' && <p className="muted small">{t('Free Gemini keys let Google train on what’s sent.')}</p>}
            {state.provider === 'other' && (
              <div className="stacked">
                <span>{t('Address')}</span>
                <input
                  key={state.url ?? ''}
                  aria-label={t('Address')}
                  defaultValue={state.url ?? ''}
                  placeholder="http://localhost:11434/v1"
                  spellCheck={false}
                  onBlur={(e) => e.target.value.trim() !== (state.url ?? '') && save({ url: e.target.value })}
                />
                <Hint>{t('Any OpenAI-compatible server, such as Ollama or LM Studio.')}</Hint>
                {state.provider === 'other' && reachable && checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
              </div>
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
                  <Hint>
                    {tx('Get one at {link}. Kept encrypted.', {
                      link: (
                        <a key="link" href={provider.keys}>
                          {provider.keys.replace(/^https:\/\//, '')}
                        </a>
                      ),
                    })}
                  </Hint>
                )}
                {state.provider !== 'other' && reachable && !replacing && checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
              </div>
            )}

            {provider && (
              <ModelField
                label={t('Model')}
                value={state.model ?? ''}
                placeholder={catalog?.families[0]?.name ?? catalog?.models[0] ?? ''}
                catalog={catalog}
                resolved={resolvedOf(state.model, 'model')}
                onSave={(model) => save({ model })}
              />
            )}

            {provider && (
              <ModelField label={t('Quick model')} value={state.quick ?? ''} placeholder={state.model ?? t('The model above')} catalog={catalog} resolved={resolvedOf(state.quick, 'quick')} onSave={(quick) => save({ quick })}>
                <Hint>{t('For summaries and searches.')}</Hint>
              </ModelField>
            )}
          </div>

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

          {accounts.length > 0 && (
            <div className="stacked">
              <span>{t('Mail it may send')}</span>
              {accounts.map((a) => (
                <Switch key={a.id} label={a.email} checked={!state.left.includes(a.id)} onChange={(on) => save({ left: on ? state.left.filter((id) => id !== a.id) : [...state.left, a.id] })} />
              ))}
              <Hint>{t('Mail from an account switched off is never sent.')}</Hint>
            </div>
          )}

          <h3>{t('This month')}</h3>
          <Usage usage={state.usage} />
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

type ModelOption = { value: string; note?: string }

/** What may be picked for what is typed: the families first, each with what it stands for now, then the models. */
function optionsFor(catalog: Catalog | null, typed: string): ModelOption[] {
  if (!catalog) return []
  const words = typed.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const fits = (...texts: (string | undefined)[]) => words.every((w) => texts.some((text) => text?.toLowerCase().includes(w)))
  return [
    ...catalog.families.filter((f) => fits(f.name, f.id)).map((f) => ({ value: f.name, note: t('now {model}', { model: f.id }) })),
    ...catalog.models.filter((id) => fits(id, catalog.names[id])).map((id) => ({ value: id, note: catalog.names[id] !== id ? catalog.names[id] : undefined })),
  ]
}

/**
 * A model's field, which takes a family as people say it, "Opus", standing for the newest there is, or a model's ID. What
 * is typed is completed from what the provider lists, below the field, and ▾ lists all of it; ↑ and ↓ pick, ↵ or a click
 * takes one. It is saved as it is taken, or as the field is left.
 */
function ModelField({
  label,
  value,
  placeholder,
  catalog,
  resolved,
  onSave,
  after,
  children,
}: {
  label: string
  value: string
  placeholder: string
  catalog: Catalog | null
  /** The model a family stands for now. */
  resolved: string | null
  onSave: (value: string) => void
  after?: ReactNode
  children?: ReactNode
}) {
  const [text, setText] = useState(value)
  const [open, setOpen] = useState<'typed' | 'all' | null>(null)
  const [at, setAt] = useState(-1)
  const field = useRef<HTMLInputElement>(null)
  const saved = useRef(value)
  const id = useId()
  useEffect(() => {
    setText(value)
    saved.current = value
  }, [value])

  const options = open ? optionsFor(catalog, open === 'all' ? '' : text) : []
  const picked = options[at]

  function take(next: string) {
    setOpen(null)
    setAt(-1)
    setText(next)
    if (next.trim() === saved.current) return
    saved.current = next.trim()
    onSave(next.trim())
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return void (setOpen(text.trim() ? 'typed' : 'all'), setAt(0))
      const by = e.key === 'ArrowDown' ? 1 : -1
      setAt((i) => (i + by + options.length) % Math.max(options.length, 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      take(picked ? picked.value : text)
    } else if (e.key === 'Escape' && open) {
      // Closes the list, not Settings.
      e.stopPropagation()
      setOpen(null)
      setAt(-1)
    }
  }

  return (
    <div className="stacked">
      <span id={`${id}-label`}>{label}</span>
      <div className="ai-key">
        <div className="model-field">
          <input
            ref={field}
            role="combobox"
            aria-labelledby={`${id}-label`}
            aria-expanded={options.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={picked ? `${id}-${at}` : undefined}
            value={text}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => (setText(e.target.value), setOpen('typed'), setAt(-1))}
            onKeyDown={onKeyDown}
            onBlur={() => take(text)}
          />
          <button
            type="button"
            className="icon small"
            tabIndex={-1}
            aria-label={t('All models')}
            title={t('All models')}
            disabled={!catalog}
            // Keeps the focus in the field, which a click would take.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (setOpen((o) => (o === 'all' ? null : 'all')), setAt(-1), field.current?.focus())}
          >
            <ChevronDown size={14} />
          </button>
          {options.length > 0 && (
            <div className="suggestions model-options" role="listbox" id={`${id}-list`} aria-label={label}>
              {options.map((o, i) => (
                <div
                  key={o.value}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  className="suggestion"
                  data-selected={i === at || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setAt(i)}
                  onClick={() => take(o.value)}
                >
                  <span>{o.value}</span>
                  {o.note && <span className="muted">{o.note}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
        {after}
      </div>
      {resolved && value.trim() && <Hint>{t('Now {model}', { model: resolved })}</Hint>}
      {children}
    </div>
  )
}

/** Dollars as the language writes them; an amount below a cent to two figures, as a few requests come to. */
const dollars = (amount: number) =>
  new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', ...(amount > 0 && amount < 0.01 && { maximumSignificantDigits: 2 }) }).format(amount)

/** The month's use: what it comes to at list prices, the tokens, and the same for each model. */
function Usage({ usage }: { usage: AiState['usage'] }) {
  if (!usage.input && !usage.output) return <p className="setting-status">{t('Nothing asked yet.')}</p>
  const tokens = (n: number) => n.toLocaleString(locale())
  const known = usage.models.some((m) => m.cost !== null)
  return (
    <>
      <div className="settings-card ai-usage">
        <div className="ai-usage-total">
          <strong>{!known ? t('Tokens only') : usage.priced ? t('About {amount}', { amount: dollars(usage.cost) }) : t('At least {amount}', { amount: dollars(usage.cost) })}</strong>
          <span className="muted">{t('{input} tokens sent, {output} written', { input: tokens(usage.input), output: tokens(usage.output) })}</span>
        </div>
        <div className="ai-usage-row ai-usage-head" role="presentation">
          <span>{t('Model')}</span>
          <span>{t('Sent')}</span>
          <span>{t('Written')}</span>
          <span>{t('Cost')}</span>
        </div>
        {usage.models.map((m) => (
          <div key={m.model ?? ''} className="ai-usage-row">
            <span className={m.model ? 'ai-usage-model' : 'ai-usage-model muted'}>{m.model ?? t('Earlier')}</span>
            <span>{tokens(m.input)}</span>
            <span>{tokens(m.output)}</span>
            <span title={m.cost === null ? t('No price known for this model') : undefined}>{m.cost === null ? '—' : dollars(m.cost)}</span>
          </div>
        ))}
      </div>
      <Hint>{t('Estimated at list prices.')}</Hint>
    </>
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

/** A line of an answer, its **bold** and `code` as they format, and the [1]s it names messages by as buttons that open them. */
function Cited({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  return (
    <>
      {/* Bold still being written, its closing ** yet to come, is bold already. */}
      {text.split(/(\[\d+\]|\*\*[^*\n]+(?:\*\*|$)|`[^`\n]+`)/).map((piece, i) => {
        const n = Number(piece.match(/^\[(\d+)\]$/)?.[1])
        if (n >= 1 && n <= count)
          return (
            <button key={i} className="cite" onClick={() => onCite(n - 1)} title={t('Open message {n}', { n })}>
              {n}
            </button>
          )
        if (/^\*\*.+/.test(piece)) return <strong key={i}>{piece.slice(2).replace(/\*\*$/, '')}</strong>
        if (/^`.+`$/.test(piece)) return <code key={i}>{piece.slice(1, -1)}</code>
        return piece
      })}
    </>
  )
}

/** An answer as the Markdown models write it: paragraphs, lists, a heading as a bold line, each line `Cited`. */
function Answer({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  const blocks: { list?: 'ul' | 'ol'; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•+])|\d+[.)])\s+(.*)$/)
    const list = item ? (item[1] ? 'ul' : 'ol') : undefined
    const last = blocks.at(-1)
    const plain = line.replace(/^#+\s+(.*)$/, '**$1**')
    if (!line.trim()) blocks.push({ lines: [] })
    else if (list) last?.list === list ? last.lines.push(item![2]) : blocks.push({ list, lines: [item![2]] })
    else if (last && !last.list && last.lines.length) last.lines.push(plain)
    else blocks.push({ lines: [plain] })
  }
  return (
    <>
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) => {
          const List = b.list
          if (List)
            return (
              <List key={i}>
                {b.lines.map((line, j) => (
                  <li key={j}>
                    <Cited text={line} count={count} onCite={onCite} />
                  </li>
                ))}
              </List>
            )
          return (
            <p key={i}>
              {b.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  <Cited text={line} count={count} onCite={onCite} />
                </Fragment>
              ))}
            </p>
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

// Translations made while Dispatch is open, by message and language, so showing one again asks nothing.
const translations = new Map<string, string>()

/**
 * ⌘K → Translate this message: its text, without what it quotes, in the language the user reads, in place of the message
 * as it came, with Show original above it. `children` shows the text, as the message's own plain text shows.
 */
export function Translation({ summary, onOriginal, children }: { summary: Summary; onOriginal: () => void; children: (text: string) => ReactNode }) {
  const language = readingLanguage()
  const kept = `${summary.id}\n${language}`
  const [text, setText] = useState(translations.get(kept) ?? '')
  const [running, setRunning] = useState(!translations.has(kept))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (translations.has(kept)) return
    const stop = new AbortController()
    let whole = ''
    apiStream('ai/translate', { item: summary, subject: summary.subject, language }, stop.signal, (part) => setText((whole += part)))
      .then(() => (setRunning(false), stop.signal.aborted || translations.set(kept, whole)))
      .catch((e) => stop.signal.aborted || (setRunning(false), setError((e as Error).message)))
    return () => stop.abort()
  }, [kept])

  return (
    <>
      <div className="translation-note" role="note" aria-busy={running || undefined}>
        <Languages size={15} />
        <span>{running ? t('Translating into {language}…', { language: languageName(language) }) : t('Translated into {language}', { language: languageName(language) })}</span>
        <span className="spacer" />
        <button className="link" onClick={onOriginal}>
          {t('Show original')}
        </button>
      </div>
      {error ? <div className="error">{error}</div> : text && <div className="plain translation">{children(text)}</div>}
    </>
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

/** What Ask your mail answered from: a message, or an event in the calendar. */
export type Found = { summary: Summary; query: string } | { event: Occurrence; query: string }

/** What Ask your mail says while the answer is written: the messages it reads, or the events where it found no mail. */
function reading(sources: Found[]) {
  const messages = sources.filter((s) => 'summary' in s).length
  return messages ? tn(messages, 'Reading {n} message…', 'Reading {n} messages…') : tn(sources.length, 'Reading {n} event…', 'Reading {n} events…')
}

/** Searches, each as code, a dot between them. */
const searchList = (queries: string[]) =>
  queries.map((q, i) => (
    <code key={q}>
      {i ? ' · ' : ''}
      {q}
    </code>
  ))

/**
 * ⌘J from the list: a question to all the mail, answered from what its searches find, with the messages it read below,
 * numbered as the answer names them. ↑ and ↓ go through them and ↵ opens one, or a click on it or on its number.
 */
export function AskMail({ onOpen, onClose, voice }: { onOpen: (found: Found) => void; onClose: () => void; voice?: VoiceState }) {
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState('')
  const [queries, setQueries] = useState<string[] | null>(null)
  // The searches made again for what the mail it read points to.
  const [followed, setFollowed] = useState<string[]>([])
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
    setFollowed([])
    setSources([])
    setPicked(-1)
    setError(null)
    setRunning(true)
    try {
      await apiStream('ai/ask', { question: said.trim() }, stop.signal, (text, part) => {
        if (part.sources) (setSources(part.sources), setQueries(part.queries ?? []), setFollowed(part.followed ?? []))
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
          {!asked && <div className="palette-item muted">{computer(t('Your question becomes searches of the mail and calendars on this Mac; only what they find goes to the model.'))}</div>}
          {asked && queries === null && !error && (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Searching…')}
            </div>
          )}
          {queries && (
            <div className="palette-item muted small">
              {/* One span, so the row's flex gap doesn't come between its words and searches. */}
              <span>{followed.length ? tx('Searched for {queries}, then {followed}', { queries: searchList(queries), followed: searchList(followed) }) : tx('Searched for {queries}', { queries: searchList(queries) })}</span>
            </div>
          )}
          {queries && !sources.length && !running && !error && <div className="palette-item">{t('Nothing in your mail matched.')}</div>}
          {(answer || (running && sources.length > 0)) && (
            <div className="ask-answer" aria-busy={running || undefined}>
              {answer ? <Answer text={answer} count={sources.length} onCite={(i) => onOpen(sources[i])} /> : <p className="muted">{reading(sources)}</p>}
            </div>
          )}
          {error && (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          )}
          {sources.map((s, i) => (
            <button key={'event' in s ? s.event.id : s.summary.id} className="palette-item ask-source" aria-selected={i === picked} data-selected={i === picked || undefined} onMouseEnter={() => setPicked(i)} onClick={() => onOpen(s)}>
              <span className="ask-number">{i + 1}</span>
              {'event' in s ? (
                <>
                  <strong>
                    <CalendarDays size={14} aria-label={t('Event')} />
                  </strong>
                  <span className="ask-subject">{s.event.summary || t('Untitled event')}</span>
                  <time className="muted small">{new Date(msOf(s.event.start)).toLocaleDateString(locale(), { dateStyle: 'medium' })}</time>
                </>
              ) : (
                <>
                  <strong>{s.summary.from.name || s.summary.from.address}</strong>
                  <span className="ask-subject">{s.summary.subject || t('(no subject)')}</span>
                  <time className="muted small">{new Date(s.summary.date).toLocaleDateString(locale(), { dateStyle: 'medium' })}</time>
                </>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
