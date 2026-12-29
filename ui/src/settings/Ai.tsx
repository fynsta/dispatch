import { Play, Sparkles } from 'lucide-react'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { call } from '../api'
import { locale, number, t, tn, tx } from '../i18n'
import { keyOrDash, useKey } from '../keys'
import { sideStepOf, stepped } from '../listKeys'
import { useCalled } from '../useCalled'
import { CardEmpty, Group, Hint, Switch, SwitchToggle } from '../components/Controls'
import { TextArea, TextBox } from '../components/TextBox'
import { answering, CheckedLine, KeyField, ModelField, useProviderSaving, type Checked } from './ProviderFields'
import { useWork } from '../useWork'
import { AI_PROVIDERS } from '../../../server/ai/providers.ts'
import type { SectionEntry } from './sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { AiCatalog, AiChange, AiProvider, AiState } from '../../../server/api/ai.ts'
import type { ShownSettings } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'

const aiOn = (settings: ShownSettings) => settings.ai.on

export const aiSection: SectionEntry = {
  id: 'ai',
  label: phrase('AI'),
  icon: Sparkles,
  find: [
    { label: phrase('Enable AI features'), also: 'write with ai anthropic openai google ollama key model' },
    { label: phrase('Provider'), also: 'ai anthropic openai gemini ollama lm studio key model', when: aiOn },
    { label: phrase('How you write'), also: 'ai style tone voice', when: aiOn },
    { label: phrase('Accounts AI may read'), also: 'ai privacy mail sent provider left out', when: (settings, _, accounts) => aiOn(settings) && accounts.length > 0 },
    { label: phrase('This month'), also: 'ai cost price tokens usage spend', when: aiOn },
  ],
}

export function AiSettings({ state, accounts, onChange, onTour }: { state: AiState; accounts: Account[]; onChange: (state: AiState) => void; onTour?: () => void }) {
  const [catalog, setCatalog] = useState<AiCatalog | null>(null)
  const [checked, setChecked] = useState<Checked | null>(null)
  const { error, run } = useWork()
  const put = async (changes: AiChange) => onChange(await call('PUT /api/ai', changes))
  const saveUndoably = useProviderSaving(state, put, ['model', 'quick', 'url'])
  const save = (changes: AiChange) => run(() => saveUndoably(changes))
  const tabs = useId()
  const key = useKey()
  const provider = state.provider ? AI_PROVIDERS[state.provider] : null
  const reachable = state.on && !!state.provider && (state.provider === 'other' ? !!state.url : !!state.key)

  useEffect(() => {
    setCatalog(null)
    setChecked(null)
  }, [state.provider])

  useCalled(
    'POST /api/ai/check',
    reachable ? [] : null,
    [reachable, state.provider, state.key, state.url],
    (listed) => {
      const { models } = listed
      setCatalog(listed)
      setChecked(state.provider === 'other' ? answering(models) : { ok: true, text: tn(models.length, 'The key works, with {n} model.', 'The key works, with {n} models.') })
      if (!state.model && models[0]) run(() => put({ model: models[0] }))
    },
    { failed: (e) => (setCatalog(null), setChecked({ ok: false, text: e.message })) },
  )

  const resolvedOf = (value: string | null, which: 'model' | 'quick') =>
    state.resolved[which] ?? catalog?.families.find((f) => f.name.toLowerCase() === value?.trim().toLowerCase())?.id ?? null
  const order = Object.keys(AI_PROVIDERS) as AiProvider[]

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const by = sideStepOf(e)
    if (!by) return
    e.preventDefault()
    const next = order[stepped(state.provider ? order.indexOf(state.provider) : -1, by, order.length, { wrap: true })]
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
            {tx('With your own key. Only what you ask about is sent, when you press {key}.', { key: <kbd key="key">{keyOrDash(key('ai'))}</kbd> })}
          </span>
        </span>
        <SwitchToggle checked={state.on} onChange={(on) => save({ on })} />
      </label>
      {state.ready && onTour && (
        <button className="ai-tour" onClick={onTour}>
          <span className="ai-tour-play" aria-hidden>
            <Play size={14} />
          </span>
          <span>
            <strong>{t('Take the AI tour')}</strong>
            <span className="muted small">{t('Where each part of it is, a step at a time. Later, {palette} → Tour: AI.', { palette: keyOrDash(key('palette')) })}</span>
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
                  {t(AI_PROVIDERS[p].label ?? AI_PROVIDERS[p].name)}
                </button>
              ))}
            </div>
            <div className="ai-provider" role="tabpanel" id={`${tabs}-panel`} aria-labelledby={state.provider ? `${tabs}-${state.provider}` : undefined}>
              {!provider && <CardEmpty>{t('Pick a provider.')}</CardEmpty>}
              {state.provider === 'gemini' && <p className="muted small">{t('Free Gemini keys let Google train on what’s sent.')}</p>}
              {state.provider === 'other' && (
                <div className="stacked">
                  <span>{t('Address')}</span>
                  <TextBox
                    key={state.url ?? ''}
                    aria-label={t('Address')}
                    defaultValue={state.url ?? ''}
                    placeholder="http://localhost:11434/v1"
                    spellCheck={false}
                    onBlur={(e) => e.target.value.trim() !== (state.url ?? '') && save({ url: e.target.value })}
                  />
                  <Hint>{t('Any OpenAI-compatible server, such as Ollama or LM Studio.')}</Hint>
                  {reachable && <CheckedLine checked={checked} />}
                </div>
              )}

              {provider && (
                <KeyField key={state.provider} label={state.provider === 'other' ? t('Key, if it needs one') : t('Key')} saved={state.key} provider={provider} onSave={(key) => save({ key })}>
                  {state.provider !== 'other' && reachable && <CheckedLine checked={checked} />}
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
              <TextArea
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

const dollars = (amount: number) =>
  new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', ...(amount > 0 && amount < 0.01 && { maximumSignificantDigits: 2 }) }).format(amount)

function Usage({ usage }: { usage: AiState['usage'] }) {
  if (!usage.input && !usage.output)
    return (
      <Group title={t('This month')}>
        <CardEmpty>{t('Nothing asked yet.')}</CardEmpty>
      </Group>
    )
  const known = usage.models.some((m) => m.cost !== null)
  return (
    <Group title={t('This month')} hint={t('Estimated at list prices.')}>
      <div className="ai-usage-total">
        <strong>{!known ? t('Tokens only') : usage.priced ? t('About {amount}', { amount: dollars(usage.cost) }) : t('At least {amount}', { amount: dollars(usage.cost) })}</strong>
        <span className="muted">{t('{input} tokens sent, {output} written', { input: number(usage.input), output: number(usage.output) })}</span>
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
          <span>{number(m.input)}</span>
          <span>{number(m.output)}</span>
          <span title={m.cost === null ? t('No price known for this model') : undefined}>{m.cost === null ? '—' : dollars(m.cost)}</span>
        </div>
      ))}
    </Group>
  )
}
