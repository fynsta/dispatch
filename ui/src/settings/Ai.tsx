import { ChevronDown, Play, Sparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { call } from '../api'
import { locale, t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { stepOf, useListKeys } from '../listKeys'
import { useCalled } from '../useCalled'
import { Group, Hint, Switch } from '../components/Controls'
import type { SectionEntry } from './sections'
import type { Account } from '../../../server/api/accounts.js'
import type { AiCatalog, AiChanges, AiProvider, AiState } from '../../../server/api/ai.js'
import { phrase } from '../../../server/text/i18n.ts'

export const aiSection: SectionEntry = {
  id: 'ai',
  label: phrase('AI'),
  icon: Sparkles,
  find: [
    { label: phrase('Enable AI features'), also: 'write with ai anthropic openai google ollama key model' },
    { label: phrase('Provider'), also: 'ai anthropic openai gemini ollama lm studio key model' },
    { label: phrase('How you write'), also: 'ai style tone voice' },
    { label: phrase('Accounts AI may read'), also: 'ai privacy mail sent provider left out' },
    { label: phrase('This month'), also: 'ai cost price tokens usage spend' },
  ],
}

/** Each provider's display name, the page where API keys are created (`keys`), and the key prefix (`looks`) shown as placeholder. */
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

/**
 * Settings → AI: the on/off switch, then provider tabs, each with its own settings (server address for `other`, the
 * key, shown only as its last four characters, and the models), plus the user's writing style, which accounts' mail
 * may be sent, and this month's usage. Each change is saved immediately with PUT /api/ai and `onChange` receives the
 * server's resulting state. `onTour` starts the AI tour, which is offered until it has been taken once.
 */
export function AiSettings({ state, accounts, onChange, onTour }: { state: AiState; accounts: Account[]; onChange: (state: AiState) => void; onTour?: () => void }) {
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [catalog, setCatalog] = useState<AiCatalog | null>(null)
  const [checked, setChecked] = useState<{ ok: boolean; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tabs = useId()
  const provider = state.provider ? PROVIDERS[state.provider] : null
  const reachable = state.on && !!state.provider && (state.provider === 'other' ? !!state.url : !!state.key)

  async function save(changes: AiChanges) {
    setError(null)
    try {
      onChange(await call('PUT /api/ai', changes))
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

  // A different provider has different models and its own key to check.
  useEffect(() => {
    setCatalog(null)
    setChecked(null)
    setReplacing(false)
  }, [state.provider])

  // Lists the provider's models as soon as it can be queried, which also verifies the key (or shows why it fails),
  // and selects the first model if none is set. Listing models sends no mail.
  useCalled(
    'POST /api/ai/check',
    reachable ? [] : null,
    [reachable, state.provider, state.key, state.url],
    (listed) => {
      const { models } = listed
      setCatalog(listed)
      setChecked({
        ok: true,
        text: state.provider === 'other' ? tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') : tn(models.length, 'The key works, with {n} model.', 'The key works, with {n} models.'),
      })
      if (!state.model && models[0]) save({ model: models[0] })
    },
    { failed: (e) => (setCatalog(null), setChecked({ ok: false, text: e.message })) },
  )

  const onKeyField = (e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), saveKey())
  // The model a family name currently stands for: the server's answer after each change, else looked up in the catalog.
  const resolvedOf = (value: string | null, which: 'model' | 'quick') =>
    state.resolved[which] ?? catalog?.families.find((f) => f.name.toLowerCase() === value?.trim().toLowerCase())?.id ?? null
  const order = Object.keys(PROVIDERS) as AiProvider[]

  // ← and → move between tabs.
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const currentIndex = state.provider ? order.indexOf(state.provider) : -1
    const next = order[(currentIndex + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length]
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
          <Group title={t('Provider')}>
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
            <div className="ai-provider" role="tabpanel" id={`${tabs}-panel`} aria-labelledby={state.provider ? `${tabs}-${state.provider}` : undefined}>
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
                  {reachable && checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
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
                <>
                  <ModelField
                    label={t('Model')}
                    value={state.model ?? ''}
                    placeholder={catalog?.families[0]?.name ?? catalog?.models[0] ?? ''}
                    catalog={catalog}
                    resolved={resolvedOf(state.model, 'model')}
                    onSave={(model) => save({ model })}
                  />
                  <ModelField label={t('Quick model')} value={state.quick ?? ''} placeholder={state.model ?? t('The model above')} catalog={catalog} resolved={resolvedOf(state.quick, 'quick')} onSave={(quick) => save({ quick })}>
                    <Hint>{t('For summaries and searches.')}</Hint>
                  </ModelField>
                </>
              )}
            </div>
          </Group>

          <Group title={t('Writing with AI')}>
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
          </Group>

          {accounts.length > 0 && (
            <Group title={t('Accounts AI may read')} hint={t('Mail of an account switched off is never sent to the provider.')}>
              {accounts.map((a) => (
                <Switch key={a.id} label={a.email} checked={!state.left.includes(a.id)} onChange={(on) => save({ left: on ? state.left.filter((id) => id !== a.id) : [...state.left, a.id] })} />
              ))}
            </Group>
          )}

          <Usage usage={state.usage} />
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

type ModelOption = { value: string; note?: string }

/** Suggestions matching the typed text: model families first (with the model each stands for), then individual models. */
function optionsFor(catalog: AiCatalog | null, typed: string): ModelOption[] {
  if (!catalog) return []
  const words = typed.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const fits = (...texts: (string | undefined)[]) => words.every((w) => texts.some((text) => text?.toLowerCase().includes(w)))
  return [
    ...catalog.families.filter((f) => fits(f.name, f.id)).map((f) => ({ value: f.name, note: t('now {model}', { model: f.id }) })),
    ...catalog.models.filter((id) => fits(id, catalog.names[id])).map((id) => ({ value: id, note: catalog.names[id] !== id ? catalog.names[id] : undefined })),
  ]
}

/**
 * A model field that accepts a family name ("Opus", meaning the newest of it) or a model ID. Typing shows matching
 * suggestions from the provider's list below the field; ▾ lists all of them; ↑/↓ move, ↵ or a click picks. Saved
 * when a suggestion is picked or the field loses focus.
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
  catalog: AiCatalog | null
  /** The model the typed family currently stands for. */
  resolved: string | null
  onSave: (value: string) => void
  after?: ReactNode
  children?: ReactNode
}) {
  const [text, setText] = useState(value)
  const [open, setOpen] = useState<'typed' | 'all' | null>(null)
  const [active, setActive] = useState(-1)
  const field = useRef<HTMLInputElement>(null)
  const saved = useRef(value)
  const id = useId()
  useEffect(() => {
    setText(value)
    saved.current = value
  }, [value])

  const options = open ? optionsFor(catalog, open === 'all' ? '' : text) : []
  const picked = options[active]
  const move = useListKeys({ count: options.length, index: active, onIndex: setActive, wrap: true, field: true })

  function take(next: string) {
    setOpen(null)
    setActive(-1)
    setText(next)
    if (next.trim() === saved.current) return
    saved.current = next.trim()
    onSave(next.trim())
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (stepOf(e)) {
      e.preventDefault()
      if (!open) return void (setOpen(text.trim() ? 'typed' : 'all'), setActive(0))
      move(e)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      take(picked ? picked.value : text)
    } else if (e.key === 'Escape' && open) {
      // Closes the list, not Settings.
      e.stopPropagation()
      setOpen(null)
      setActive(-1)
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
            aria-activedescendant={picked ? `${id}-${active}` : undefined}
            value={text}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => (setText(e.target.value), setOpen('typed'), setActive(-1))}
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
            // Keeps focus in the field instead of moving it to the button.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (setOpen((o) => (o === 'all' ? null : 'all')), setActive(-1), field.current?.focus())}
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
                  aria-selected={i === active}
                  className="suggestion"
                  data-selected={i === active || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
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

/** Formats dollars for the locale; amounts below one cent get two significant digits. */
const dollars = (amount: number) =>
  new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', ...(amount > 0 && amount < 0.01 && { maximumSignificantDigits: 2 }) }).format(amount)

/** This month's usage: cost at list prices and token counts, in total and per model. */
function Usage({ usage }: { usage: AiState['usage'] }) {
  if (!usage.input && !usage.output)
    return (
      <Group title={t('This month')}>
        <p className="settings-card-empty">{t('Nothing asked yet.')}</p>
      </Group>
    )
  const tokens = (n: number) => n.toLocaleString(locale())
  const known = usage.models.some((m) => m.cost !== null)
  return (
    <Group title={t('This month')} hint={t('Estimated at list prices.')}>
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
    </Group>
  )
}
