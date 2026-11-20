import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { size } from '../sizes'
import { t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { COMPOSING } from '../../../server/keys.ts'
import { Kbd } from '../components/Kbd'
import { computer } from '../platform'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import { download } from '../voice/voice'
import { OWN_NAMES } from '../voice/Dictation'
import { KeyField, ModelField, type Provider } from './ProviderFields'
import type { AiState } from '../../../server/api/ai.js'
import type { SpeechProvider, VoiceChanges, VoiceDownload, VoiceEngine, VoiceLanguage, VoiceState } from '../../../server/api/voice.js'
import { phrase } from '../../../server/text/i18n.ts'

const PROVIDERS: Record<SpeechProvider, Provider> = {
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
  const [models, setModels] = useState<string[] | null>(null)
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

  const engines = (Object.keys(ENGINES) as VoiceEngine[]).filter((e) => (e === 'apple' ? state.engines.apple : e === 'whisper' ? state.engines.whisper : true))
  const engineName = (e: VoiceEngine) => (e === 'whisper' && state.engines.apple ? t('Whisper, also for mixed languages') : computer(t(ENGINES[e])))
  const downloading = (id: string) =>
    progress[id] !== undefined && (
      <span className="nowrap">
        <progress value={progress[id]} max={1} aria-label={t('Downloaded')} /> {Math.round(progress[id] * 100)} %
      </span>
    )

  return (
    <Group title={t('Dictation')}>
      <Switch label={t('Dictate with {key}', { key: shown(COMPOSING.dictate) })} checked={state.on} onChange={(on) => save({ on })} />
      <Hint>{t('Tap to start and stop, or hold while you speak.')}</Hint>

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
            <Hint>{tx('The conversation’s to begin with; {key} switches.', { key: <Kbd key="key" keys={COMPOSING['dictate-language']} /> })}</Hint>
          </div>

          <Choice label={t('Recognise speech with')} value={state.engine ?? ('' as VoiceEngine)} options={engines.map((e) => [e, engineName(e)])} onChange={(engine) => save({ engine })} />
          {state.engine === 'provider' && <Hint>{t('Your voice goes to your provider only while you dictate, with the names of the people in the conversation.')}</Hint>}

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
                onChange={(provider) => (setModels(null), setChecked(null), save({ provider }))}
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
                <KeyField
                  key={state.provider}
                  label={state.provider === 'other' ? t('Key, if it needs one') : t('Key')}
                  saved={state.key}
                  provider={provider}
                  lent={state.borrowed ? t('The key in Settings → AI') : undefined}
                  onSave={(key) => save({ key })}
                />
              )}
              {provider && (
                <ModelField
                  key={state.provider}
                  label={t('Model')}
                  value={state.providerModel ?? ''}
                  placeholder={t('Its usual one')}
                  catalog={models && { models, names: {}, families: [] }}
                  onSave={(providerModel) => save({ providerModel })}
                  after={
                    <button className="ghost" onClick={check} disabled={busy}>
                      {busy ? t('Checking…') : t('Check')}
                    </button>
                  }
                >
                  {checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
                </ModelField>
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
                ['ask', t('When I press {key}', { key: shown(COMPOSING.ai) })],
                ['always', t('Every time I stop')],
              ]}
              onChange={(tidy) => save({ tidy })}
            />
          )}

          <Switch label={t('Spoken commands')} checked={state.commands} onChange={(commands) => save({ commands })} />
          {state.commands && <Hint>{t('“New line”, “new paragraph”, “bullet”, “quote”, “delete that”, “stop listening”; in German “neue Zeile”, “neuer Absatz”, “Aufzählung”, “Zitat”, “lösch das”, “Diktat beenden”. Said alone, between pauses.')}</Hint>}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </Group>
  )
}
