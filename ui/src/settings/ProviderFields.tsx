import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t, tn, tx } from '../i18n'
import { stepOf, useListKeys } from '../listKeys'
import { Action } from '../components/Action'
import { Hint } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import { Suggestions } from '../components/Suggestions'
import { useSettingsUndo } from './undoing'
import type { AiCatalog } from '../../../server/api/ai.ts'
import type { Provider } from '../../../server/ai/providers.ts'
import { hasWords } from '../../../server/text/fold.ts'

const CAN_BE_EMPTY = ['model', 'quick', 'providerModel', 'url']

export function useProviderSaving<Changes extends { provider?: string | null; key?: string }>(
  state: { [field in Exclude<keyof Changes, 'key'>]?: unknown },
  save: (changes: Changes) => Promise<unknown>,
  resetByProvider: Exclude<keyof Changes, 'key'>[],
) {
  const { undoable, cannotUndo } = useSettingsUndo()
  return (changes: Changes) => {
    const fields = [...Object.keys(changes), ...(changes.provider ? resetByProvider : [])] as (keyof typeof state & string)[]
    const neverSet = fields.some((field) => state[field] === null && !CAN_BE_EMPTY.includes(field))
    if (changes.key !== undefined || neverSet) return cannotUndo(save(changes))
    const was = Object.fromEntries(fields.map((field) => [field, state[field] ?? ''])) as Changes
    return undoable(save(changes), () => save(was))
  }
}

export type Checked = { ok: boolean; text: string }

export const answering = (models: string[]): Checked => ({ ok: true, text: tn(models.length, 'It answers, with {n} model.', 'It answers, with {n} models.') })

export const CheckedLine = ({ checked }: { checked: Checked | null }) => checked && <p className={checked.ok ? 'muted small hint' : 'error'}>{checked.text}</p>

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
          <TextBox type="password" aria-label={t('Key')} value={key} placeholder={provider.looks ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), saveKey())} />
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

function optionsFor(catalog: Catalog | null, typed: string): ModelOption[] {
  if (!catalog) return []
  const fits = (...texts: (string | undefined)[]) => hasWords(texts.join(' '), typed)
  return [
    ...catalog.families.filter((f) => fits(f.name, f.id)).map((f) => ({ value: f.name, note: t('now {model}', { model: f.id }) })),
    ...catalog.models.filter((id) => fits(id, catalog.names[id])).map((id) => ({ value: id, note: catalog.names[id] !== id ? catalog.names[id] : undefined })),
  ]
}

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
          <TextBox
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
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (setOpen((o) => (o === 'all' ? null : 'all')), setActive(-1), field.current?.focus())}
          />
          <Suggestions className="model-options" id={id} label={label} items={options} index={active} keyOf={(o) => o.value} onIndex={setActive} onPick={(o) => take(o.value)}>
            {(o) => (
              <>
                <span>{o.value}</span>
                {o.note && <span className="muted">{o.note}</span>}
              </>
            )}
          </Suggestions>
        </div>
        {after}
      </div>
      {resolved && value.trim() && <Hint>{t('Now {model}', { model: resolved })}</Hint>}
      {children}
    </div>
  )
}
