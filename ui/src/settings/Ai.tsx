import { Play, Sparkles } from 'lucide-react'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { call } from '../api'
import { locale, t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { useCalled } from '../useCalled'
import { Group, Hint, Switch } from '../components/Controls'
import { KeyField, ModelField, type Provider } from './ProviderFields'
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

const PROVIDERS: Record<AiProvider, Provider> = {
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

  // A different provider has different models and its own key to check.
  useEffect(() => {
    setCatalog(null)
    setChecked(null)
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
                <KeyField key={state.provider} label={state.provider === 'other' ? t('Key, if it needs one') : t('Key')} saved={state.key} provider={provider} onSave={(key) => save({ key })}>
                  {state.provider !== 'other' && reachable && checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
                </KeyField>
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
