import { Check, Minus, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DatePicker } from '../components/DatePicker'
import { Dialog } from '../components/Dialog'
import { t } from '../i18n'
import { composingKey, shown, titled } from '../keys'
import { useListKeys } from '../listKeys'
import { QuoteFrame } from '../compose/QuoteFrame'
import { useDarkScheme } from '../mail/appearance'
import type { Dispatch, Field, MessageContent, Reviewed, Values } from '../../../extensions/dispatch'

type Form = Parameters<Dispatch['ui']['form']>[0]
type Review = Parameters<Dispatch['ui']['review']>[0]

/** What an extension has asked the window to show. */
export type Asked =
  | { kind: 'form'; form: Form; resolve: (values: Values | null) => void }
  | { kind: 'review'; review: Review; resolve: (ids: string[] | null) => void }
  | { kind: 'progress'; label: string; done: number; total: number; stop: () => void }

const isSend = (e: KeyboardEvent) => e.key === 'Enter' && (e.metaKey || e.ctrlKey)

export function ExtensionDialog({ asked, onClose }: { asked: Asked; onClose: () => void }) {
  if (asked.kind === 'form') return <ExtensionForm form={asked.form} onDone={(values) => (onClose(), asked.resolve(values))} />
  if (asked.kind === 'review') return <ExtensionReview review={asked.review} onDone={(ids) => (onClose(), asked.resolve(ids))} />
  return <ExtensionProgress label={asked.label} done={asked.done} total={asked.total} onStop={() => (asked.stop(), onClose())} />
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon close" onClick={onClick} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
      <X size={16} />
    </button>
  )
}

function ExtensionForm({ form, onDone }: { form: Form; onDone: (values: Values | null) => void }) {
  const [values, setValues] = useState<Values>(() => Object.fromEntries(form.fields.map((f) => [f.id, f.value])))
  const [note, setNote] = useState('')
  const set = (id: string, value: string | string[]) => setValues((v) => ({ ...v, [id]: value }))

  useEffect(() => {
    if (!form.note) return
    let current = true
    setNote('')
    const timer = setTimeout(
      () =>
        void form.note!(values).then(
          (text) => current && setNote(text),
          (e: Error) => current && setNote(e.message),
        ),
      300,
    )
    return () => ((current = false), clearTimeout(timer))
  }, [values])

  const ready = form.fields.every((f) => !('required' in f && f.required) || String(values[f.id]).trim())
  const submit = () => ready && onDone(values)
  return (
    <Dialog
      className="sheet extension-form"
      label={form.title}
      onClose={() => onDone(null)}
      onKeyDown={(e) => !composingKey(e) && isSend(e) && (e.preventDefault(), submit())}
    >
      <CloseButton onClick={() => onDone(null)} />
      <h2>{form.title}</h2>
      {form.fields.map((field) => (
        <FormField key={field.id} field={field} values={values} onChange={(value) => set(field.id, value)} />
      ))}
      <div className="sheet-buttons extension-form-buttons">
        <span className="muted small extension-form-note" aria-live="polite">
          {note}
        </span>
        <button type="button" className="primary" disabled={!ready} onClick={submit}>
          {form.action} <kbd>{shown('⌘↵')}</kbd>
        </button>
      </div>
    </Dialog>
  )
}

function FormField({ field, values, onChange }: { field: Field; values: Values; onChange: (value: string | string[]) => void }) {
  const value = values[field.id]
  if (field.kind === 'days') {
    const [first, last] = value as string[]
    return (
      <div className="stacked extension-form-field" role="group" aria-label={field.label}>
        <span>{field.label}</span>
        <span className="extension-days">
          <DatePicker label={t('First day')} value={first} onChange={(day) => onChange([day, last < day ? day : last])} />
          –
          <DatePicker label={t('Last day')} value={last} min={first} onChange={(day) => onChange([first, day])} />
        </span>
      </div>
    )
  }
  if (field.kind === 'text')
    return (
      <label className="stacked extension-form-field">
        <span>{field.label}</span>
        <textarea autoFocus rows={3} value={value as string} onChange={(e) => onChange(e.target.value)} />
      </label>
    )
  const ticked = value as string[]
  return (
    <div className="stacked extension-form-field" role="group" aria-label={field.label}>
      <span>{field.label}</span>
      <div className="extension-choices-list">
        {groupsOf(field.options).map(([group, options]) => (
          <div key={group} className="extension-choices">
            {group && <GroupTick label={group} ids={options.map((o) => o.value)} ticked={ticked} onTick={onChange} />}
            <div className="extension-chips">
              {options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className="extension-chip"
                  role="checkbox"
                  aria-checked={ticked.includes(o.value)}
                  onClick={() => onChange(flipped(ticked, [o.value]))}
                >
                  {ticked.includes(o.value) && <Check size={13} strokeWidth={3} />}
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** The items in their groups, in the order the groups first come. */
const groupsOf = <T extends { group?: string }>(items: T[]): [string, T[]][] =>
  [...new Set(items.map((i) => i.group ?? ''))].map((group) => [group, items.filter((i) => (i.group ?? '') === group)])

/** `ticked` with `ids` unticked when all of them were ticked, else with all of them ticked. */
const flipped = (ticked: string[], ids: string[]) =>
  ids.every((id) => ticked.includes(id)) ? ticked.filter((id) => !ids.includes(id)) : [...new Set([...ticked, ...ids])]

/** A group's heading, ticked when all of its `ids` are, which ticks or unticks them all. */
function GroupTick({
  label,
  ids,
  ticked,
  onTick,
  selected,
  onPoint,
}: {
  label: string
  ids: string[]
  ticked: string[]
  onTick: (ticked: string[]) => void
  selected?: boolean
  onPoint?: () => void
}) {
  const on = ids.filter((id) => ticked.includes(id)).length
  return (
    <button
      type="button"
      className="extension-group"
      role="checkbox"
      aria-checked={on === ids.length ? true : on ? 'mixed' : false}
      data-selected={selected || undefined}
      onMouseEnter={onPoint}
      onClick={() => onTick(flipped(ticked, ids))}
    >
      <span className="extension-group-box">{on === ids.length ? <Check size={12} strokeWidth={3} /> : on ? <Minus size={12} strokeWidth={3} /> : null}</span>
      {label} <span className="muted small">{on}</span>
    </button>
  )
}

function ExtensionReview({ review, onDone }: { review: Review; onDone: (ids: string[] | null) => void }) {
  const grouped = groupsOf(review.rows)
  // What ↑ and ↓ go through: each group's heading, then its rows.
  const stops = grouped.flatMap(([group, inGroup]) => [
    ...(group ? [{ ids: inGroup.map((r) => r.id), row: inGroup[0] }] : []),
    ...inGroup.map((row) => ({ ids: [row.id], row })),
  ])
  const [ticked, setTicked] = useState(() => review.rows.map((r) => r.id))
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const move = useListKeys({ count: stops.length, index, onIndex: setIndex, list })
  const at = stops[index]

  function onKey(e: KeyboardEvent) {
    if (isSend(e)) return (e.preventDefault(), ticked.length > 0 && onDone(ticked))
    if (e.key === ' ' && at && !(e.target as HTMLElement).closest('button')) return (e.preventDefault(), setTicked(flipped(ticked, at.ids)))
    if (move(e)) e.preventDefault()
  }
  const stopOf = (ids: string[]) => stops.findIndex((s) => s.ids.length === ids.length && s.ids.every((id, i) => id === ids[i]))

  return (
    <Dialog className="sheet extension-review" label={review.title} onClose={() => onDone(null)} onKeyDown={onKey}>
      <CloseButton onClick={() => onDone(null)} />
      <h2>{review.title}</h2>
      {!review.rows.length ? (
        <p className="muted">{review.empty}</p>
      ) : (
        <div className={review.read ? 'extension-review-body read' : 'extension-review-body'}>
          <div className="extension-review-list" ref={list} role="listbox" aria-multiselectable aria-label={review.title}>
            {grouped.map(([group, inGroup]) => (
              <div key={group} role="group" aria-label={group || undefined}>
                {group && (
                  <GroupTick
                    label={group}
                    ids={inGroup.map((r) => r.id)}
                    ticked={ticked}
                    onTick={setTicked}
                    selected={stopOf(inGroup.map((r) => r.id)) === index}
                    onPoint={() => setIndex(stopOf(inGroup.map((r) => r.id)))}
                  />
                )}
                {inGroup.map((r) => {
                  const stop = stopOf([r.id])
                  return (
                    <div
                      key={r.id}
                      className="extension-review-row"
                      role="option"
                      aria-selected={ticked.includes(r.id)}
                      data-selected={stop === index || undefined}
                      onMouseEnter={() => setIndex(stop)}
                      onClick={() => setTicked(flipped(ticked, [r.id]))}
                    >
                      <input type="checkbox" tabIndex={-1} readOnly checked={ticked.includes(r.id)} aria-hidden />
                      <span className="extension-review-text">
                        <strong>{r.title}</strong>
                        {r.detail && <span className="muted small">{r.detail}</span>}
                      </span>
                      {r.note && <span className="muted small extension-review-note">{r.note}</span>}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
          {review.read && at && <ReviewPreview row={at.row} read={review.read} />}
        </div>
      )}
      <div className="sheet-buttons">
        <span className="muted small extension-form-note">{t('Space ticks and unticks one.')}</span>
        <button type="button" className="primary danger" disabled={!ticked.length} onClick={() => onDone(ticked)}>
          {review.action(ticked.length)} <kbd>{shown('⌘↵')}</kbd>
        </button>
      </div>
    </Dialog>
  )
}

/** What `read` gives for the row at hand, as the reader shows mail with its images held back, kept for each row once read. */
function ReviewPreview({ row, read }: { row: Reviewed; read: (id: string) => Promise<MessageContent> }) {
  const kept = useRef(new Map<string, Promise<MessageContent>>())
  const [shown, setShown] = useState<{ id: string; content: MessageContent } | null>(null)
  const dark = useDarkScheme()
  useEffect(() => {
    let current = true
    if (!kept.current.has(row.id)) kept.current.set(row.id, read(row.id))
    kept.current.get(row.id)!.then(
      (content) => current && setShown({ id: row.id, content }),
      (e: Error) => current && setShown({ id: row.id, content: { html: null, text: e.message } }),
    )
    return () => void (current = false)
  }, [row.id])
  const content = shown?.id === row.id ? shown.content : null
  return (
    <article className="extension-review-preview" aria-label={row.title} aria-busy={!content}>
      <strong>{row.title}</strong>
      {row.detail && <span className="muted small">{row.detail}</span>}
      {!content ? <span className="spinner" /> : content.html ? <QuoteFrame html={content.html} images={false} dark={dark} /> : <p>{content.text}</p>}
    </article>
  )
}

function ExtensionProgress({ label, done, total, onStop }: { label: string; done: number; total: number; onStop: () => void }) {
  return (
    <Dialog className="sheet extension-progress" label={label} onClose={onStop} onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), onStop())}>
      <p>{label}</p>
      <progress max={total || undefined} value={total ? done : undefined} aria-label={label} />
      <div className="sheet-buttons">
        <span className="muted small extension-form-note">{total ? t('{done} of {total}', { done: String(done), total: String(total) }) : ''}</span>
        <button type="button" className="ghost" onClick={onStop}>
          {t('Stop')} <kbd>Esc</kbd>
        </button>
      </div>
    </Dialog>
  )
}
