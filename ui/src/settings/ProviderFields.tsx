import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t, tn, tx } from '../i18n'
import { stepOf, useListKeys } from '../listKeys'
import { Action } from '../components/Action'
import { Hint } from '../components/Controls'
import type { AiCatalog } from '../../../server/api/ai.js'
import { hasWords } from '../../../server/text/fold.ts'

/** A provider's name, the page where its API keys are made (`keys`), and how one starts (`looks`), shown as placeholder. */
export type Provider = { name: string; keys?: string; looks?: string }

/** OpenAI, which Settings → AI and Dictation both offer. */
export const OPENAI: Provider = { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' }

/** What checking a provider found: how many models it answers with, or why it failed. */
export type Checked = { ok: boolean; text: string }

export const answering = (models: string[]): Checked => ({ ok: true, text: tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') })

export const CheckedLine = ({ checked }: { checked: Checked | null }) => checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>

/** Saves a section's changes with `put`, giving `onChange` what the server then holds; `error` says why the last one failed. */
export function useSaving<C, S>(put: (changes: C) => Promise<S>, onChange: (state: S) => void) {
  const [error, setError] = useState<string | null>(null)
  async function save(changes: C) {
    setError(null)
    try {
      onChange(await put(changes))
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }
  return { error, setError, save }
}

/**
 * A provider's API key: the end of the one saved, with Replace and Remove, else a field to paste one, and where keys are
 * made. `lent` says where a key lent by another setting is changed instead. `children` go below.
 */
export function KeyField({ label, saved, provider, lent, onSave, children }: { label: string; saved: string | null; provider: Provider; lent?: string; onSave: (key: string) => Promise<boolean>; children?: ReactNode }) {
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)

  async function saveKey() {
    if (!key.trim() || !(await onSave(key))) return
    setKey('')
    setReplacing(false)
  }

  return (
    <div className="stacked">
      <span>{label}</span>
      {saved && !replacing ? (
        <div className="ai-key">
          <code>…{saved}</code>
          {lent ? (
            <span className="muted small">{lent}</span>
          ) : (
            <>
              <button className="ghost" onClick={() => setReplacing(true)}>
                {t('Replace')}
              </button>
              <button className="ghost" onClick={() => onSave('')}>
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
      {children}
    </div>
  )
}

type Catalog = Pick<AiCatalog, 'models' | 'names' | 'families'>
type ModelOption = { value: string; note?: string }

/** Suggestions matching the typed text: model families first (with the model each stands for), then individual models. */
function optionsFor(catalog: Catalog | null, typed: string): ModelOption[] {
  if (!catalog) return []
  const fits = (...texts: (string | undefined)[]) => hasWords(texts.join(' '), typed)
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
export function ModelField({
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
  /** The model the typed family currently stands for. */
  resolved?: string | null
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
          <Action
            className="small"
            icon={<ChevronDown size={14} />}
            label={t('All models')}
            tabIndex={-1}
            disabled={!catalog}
            // Keeps focus in the field instead of moving it to the button.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (setOpen((o) => (o === 'all' ? null : 'all')), setActive(-1), field.current?.focus())}
          />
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
