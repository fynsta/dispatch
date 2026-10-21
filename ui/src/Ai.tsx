import { Sparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { api, type Account, type AiProvider, type AiState } from './api'
import { Choice, Hint, Switch } from './Settings'

/** Each provider, as Settings → AI names it, where its keys are made, and what its keys look like. */
const PROVIDERS: Record<AiProvider, { name: string; keys?: string; looks?: string }> = {
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys', looks: 'sk-ant-…' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' },
  gemini: { name: 'Google Gemini', keys: 'https://aistudio.google.com/apikey', looks: 'AIza…' },
  other: { name: 'Other' },
}

export const OFF: AiState = { on: false, provider: null, model: null, url: null, style: '', left: [], key: null, ready: false, usage: { input: 0, output: 0 } }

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
      setChecked({ ok: true, text: state.provider === 'other' ? `It answers, with ${count(models.length, 'model')}.` : `The key works, with ${count(models.length, 'model')}.` })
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
      <Switch label="Write with AI" checked={state.on} onChange={(on) => save({ on })} />
      <Hint>
        With a key of your own. Only what you ask about goes to the provider you pick, when you press <kbd>⌘J</kbd>: what you’ve written and the message you
        answer. Nothing is sent in the background. Off, nothing of it shows.
      </Hint>

      {state.on && (
        <>
          <Choice
            label="Provider"
            value={state.provider ?? ('' as AiProvider)}
            options={(Object.keys(PROVIDERS) as AiProvider[]).map((p) => [p, PROVIDERS[p].name])}
            onChange={(provider) => save({ provider })}
          />
          {state.provider === 'gemini' && <Hint>Google may use what is sent with a free Gemini key to improve its models; a key with billing set up keeps it out.</Hint>}
          {state.provider === 'other' && (
            <>
              <label className="stacked">
                <span>Address</span>
                <input
                  key={state.url ?? ''}
                  defaultValue={state.url ?? ''}
                  placeholder="http://localhost:11434/v1"
                  spellCheck={false}
                  onBlur={(e) => e.target.value.trim() !== (state.url ?? '') && save({ url: e.target.value })}
                />
              </label>
              <Hint>Any server that speaks OpenAI’s API: Ollama or LM Studio on this Mac, which keep your mail on it, or OpenRouter and the like.</Hint>
            </>
          )}

          {provider && (
            <div className="stacked">
              <span>{state.provider === 'other' ? 'Key, if it needs one' : 'Key'}</span>
              {state.key && !replacing ? (
                <div className="ai-key">
                  <code>…{state.key}</code>
                  <button className="ghost" onClick={() => setReplacing(true)}>
                    Replace
                  </button>
                  <button className="ghost" onClick={() => save({ key: '' })}>
                    Remove
                  </button>
                </div>
              ) : (
                <div className="ai-key">
                  <input type="password" aria-label="Key" value={key} placeholder={provider.looks ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={onKeyField} />
                  <button className="primary" disabled={!key.trim()} onClick={saveKey}>
                    Save
                  </button>
                </div>
              )}
              {provider.keys && (
                <p className="muted small hint">
                  Made at <a href={provider.keys}>{provider.keys.replace(/^https:\/\//, '')}</a>. Kept encrypted on this Mac, with a key macOS keeps in the Keychain.
                </p>
              )}
            </div>
          )}

          {provider && (
            <div className="stacked">
              <span>Model</span>
              <div className="ai-key">
                <input
                  key={`${state.provider} ${state.model}`}
                  aria-label="Model"
                  list={list}
                  defaultValue={state.model ?? ''}
                  placeholder={models[0] ?? 'Check, then pick one'}
                  spellCheck={false}
                  onBlur={(e) => e.target.value.trim() !== (state.model ?? '') && save({ model: e.target.value })}
                />
                <datalist id={list}>
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <button className="ghost" onClick={check} disabled={busy}>
                  {busy ? 'Checking…' : 'Check'}
                </button>
              </div>
              {checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>}
            </div>
          )}

          <label className="stacked">
            <span>How you write</span>
            <textarea
              key={state.style}
              rows={3}
              defaultValue={state.style}
              placeholder="Short and friendly. First names, no “Dear”. German to Germans, English to everyone else."
              onBlur={(e) => e.target.value.trim() !== state.style && save({ style: e.target.value })}
            />
          </label>
          <Hint>Goes with everything AI writes for you.</Hint>

          {accounts.length > 0 && (
            <div className="stacked">
              <span>Mail it may send</span>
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
              <Hint>An account left out is never sent, such as one whose organisation doesn’t allow it.</Hint>
            </div>
          )}

          <div className="stacked">
            <span>This month</span>
            <p className="setting-status">
              {state.usage.input || state.usage.output
                ? `${state.usage.input.toLocaleString()} tokens sent, ${state.usage.output.toLocaleString()} written`
                : 'Nothing asked yet.'}
            </p>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** What Write with AI does, by what is in the draft: write it, write a reply, rewrite all of it, or rewrite what is selected. */
export type WriteMode = 'new' | 'reply' | 'rewrite' | 'selection'

const PROMPTS: Record<WriteMode, string> = {
  new: 'What should it say?',
  reply: 'What should the reply say? ↵ alone drafts one.',
  rewrite: 'How should it change? ↵ alone fixes spelling.',
  selection: 'How should the selection change? ↵ alone fixes spelling.',
}

/** Quick instructions for a rewrite, on ⌘1 to ⌘4. */
export const QUICK = ['Shorter', 'Longer', 'Friendlier', 'More formal']

/**
 * The line above the composer's text that takes what Write with AI should do: ↵ asks, ⌘1–⌘4 ask one of the quick
 * instructions for a rewrite, and Esc stops it while it writes, keeping what came, or else closes the line.
 */
export function WriteBar({ mode, running, error, onAsk, onClose }: { mode: WriteMode; running: boolean; error: string | null; onAsk: (instruction: string) => void; onClose: () => void }) {
  const [instruction, setInstruction] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const rewriting = mode === 'rewrite' || mode === 'selection'

  useEffect(() => field.current?.focus(), [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const quick = rewriting && (e.metaKey || e.ctrlKey) ? QUICK[Number(e.key) - 1] : undefined
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !running) onAsk(instruction)
    else if (quick && !running) onAsk(quick)
    else if (e.key === 'Escape') onClose()
    // ⌘↵ and the composer's other keys still work from here.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="write-bar" role="group" aria-label="Write with AI" aria-busy={running || undefined}>
      <Sparkles size={15} />
      <input ref={field} value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={onKeyDown} placeholder={PROMPTS[mode]} aria-label={PROMPTS[mode]} readOnly={running} />
      {running ? (
        <span className="muted small">
          Writing… <kbd>Esc</kbd> stops
        </span>
      ) : (
        rewriting &&
        !instruction && (
          <span className="write-quick">
            {QUICK.map((q, i) => (
              <button key={q} className="ghost small" onMouseDown={(e) => e.preventDefault()} onClick={() => onAsk(q)} title={`⌘${i + 1}`}>
                {q}
              </button>
            ))}
          </span>
        )
      )}
      {error && <span className="error small">{error}</span>}
    </div>
  )
}
