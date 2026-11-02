import { Check, Mail, X } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { gains, mergedOf } from '../../../server/contacts/duplicates.ts'
import { call, type DuplicateGroup } from '../api'
import { Avatar } from '../components/Avatar'
import { Dialog } from '../components/Dialog'
import { Empty } from '../components/EmptyArt'
import { locale, t, tn } from '../i18n'
import { titled } from '../keys'
import { ContactFacts } from './ContactFacts'

type Contact = DuplicateGroup['records'][number]

/**
 * Merge duplicate contacts: the saved contacts that are probably one person, a group at a time. ↑ and ↓ pick the one
 * kept, Space leaves the one picked out, ↵ merges, → goes on to the next. Below, the contact as the merge leaves it, what
 * it gains, and whether a picture goes.
 */
export function DuplicateContacts({ version, onMerged, onClose }: {
  /** Changes as the contacts do, to look again. */
  version: number
  /** Merged: who, and what takes it back. */
  onMerged: (name: string, id: string) => void
  onClose: () => void
}) {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null)
  // Those gone past with →, for as long as the sheet is open.
  const [skipped, setSkipped] = useState<string[]>([])
  const [keep, setKeep] = useState<string | null>(null)
  const [left, setLeft] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const look = () =>
    call('GET /api/contacts/duplicates')
      .then(setGroups)
      .catch((e) => setError(e.message))
  useEffect(() => void look(), [version])

  const shown = groups?.filter((g) => !skipped.includes(g.id)) ?? []
  const group = shown[0]
  useEffect(() => (setKeep(null), setLeft([]), setError(null)), [group?.id])

  const kept = group?.records.find((r) => r.id === keep) ?? group?.records[0]
  const merging = group && kept ? [kept, ...group.records.filter((r) => r !== kept && !left.includes(r.id))] : []
  const merged = merging.length ? mergedOf(merging) : null

  async function merge() {
    if (!kept || !merged || merging.length < 2 || busy) return
    setBusy(true)
    setError(null)
    try {
      const { id } = await call('POST /api/contacts/merge', { keep: kept.id, merge: merging.slice(1).map((r) => r.id) })
      onMerged(merged.name || merged.addresses[0] || kept.where, id)
      await look()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const step = (by: number) => {
    if (!group || !kept) return
    const at = group.records.indexOf(kept)
    setKeep(group.records[Math.min(Math.max(at + by, 0), group.records.length - 1)].id)
  }
  const leaveOut = (id: string) => setLeft((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))

  function onKey(e: KeyboardEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button') && (e.key === 'Enter' || e.key === ' ')) return
    const keys: Record<string, () => void> = {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      ' ': () => kept && leaveOut(kept.id),
      Enter: () => void merge(),
      ArrowRight: () => group && setSkipped((s) => [...s, group.id]),
    }
    const run = keys[e.key]
    if (!run || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    run()
  }

  return (
    <Dialog className="sheet contact-merge" label={t('Duplicate contacts')} onClose={onClose} onKeyDown={onKey}>
      <button type="button" className="icon close" onClick={onClose} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
        <X size={16} />
      </button>
      <h2>{t('Duplicate contacts')}</h2>
      {!groups ? (
        error ? (
          <p className="error small" role="alert">
            {error}
          </p>
        ) : (
          <div className="empty">
            <span className="spinner" />
          </div>
        )
      ) : !group || !kept || !merged ? (
        <Empty kind="people">{groups.length ? t('That was every possible duplicate.') : t('No contact is saved twice.')}</Empty>
      ) : (
        <>
          <p className="muted contact-merge-count">{tn(shown.length, '{n} person saved more than once', '{n} people saved more than once')}</p>
          <div className="contact-merge-list" role="radiogroup" aria-label={t('Keep')}>
            {group.records.map((r) => row(r))}
          </div>
          <div className="contact-merge-result" aria-live="polite">
            <div className="contact-merge-head">
              <span className="contact-merge-label">{t('After merging')}</span>
              {gained()}
            </div>
            <strong>{merged.name || merged.addresses[0]}</strong>
            {(merged.title || merged.organization) && <div className="muted">{[merged.title, merged.organization].filter(Boolean).join(' · ')}</div>}
            <dl className="person-facts">
              {merged.addresses.length > 0 && (
                <div>
                  <dt aria-label={t('Addresses')}>
                    <Mail size={15} />
                  </dt>
                  <dd className="person-lines">
                    {merged.addresses.map((a) => (
                      <span key={a}>{a}</span>
                    ))}
                  </dd>
                </div>
              )}
              <ContactFacts details={merged.details} onCopy={(text) => void navigator.clipboard?.writeText(text).catch(() => {})} />
            </dl>
            {merged.picture === 'lost' && <p className="muted small">{t('Only a contact that goes has a picture. Keep it to keep the picture.')}</p>}
          </div>
          {error && (
            <p className="error small" role="alert">
              {error}
            </p>
          )}
          <div className="sheet-buttons">
            <button type="button" className="ghost" onClick={() => setSkipped((s) => [...s, group.id])}>
              {t('Not now')} <kbd>→</kbd>
            </button>
            <button type="button" className="primary" disabled={merging.length < 2 || busy} onClick={() => void merge()}>
              {busy && <span className="spinner inline" />}
              {tn(merging.length, 'Merge {n} contact', 'Merge {n} contacts')} <kbd>↵</kbd>
            </button>
          </div>
        </>
      )}
    </Dialog>
  )

  function row(r: Contact) {
    const on = r === kept
    const out = left.includes(r.id)
    const name = r.name || r.addresses[0] || t('No name')
    const facts = [...r.addresses, ...r.details.phones.map((p) => p.value)]
    return (
      <div key={r.id} className={['contact-merge-row', on && 'contact-merge-kept', out && 'contact-merge-out'].filter(Boolean).join(' ')} role="radio" aria-checked={on} onClick={() => setKeep(r.id)}>
        <Avatar person={{ name: r.name, address: r.addresses[0] ?? '' }} small />
        <span className="contact-merge-who">
          <strong>{name}</strong>
          <span className="muted small">{facts.join(' · ') || t('Nothing but a name')}</span>
        </span>
        <span className="muted small contact-merge-where">{r.where}</span>
        {on ? (
          <span className="contact-merge-tag">{t('Kept')}</span>
        ) : (
          <button
            type="button"
            className={out ? 'contact-merge-box' : 'contact-merge-box on'}
            role="checkbox"
            aria-checked={!out}
            title={titled(out ? t('Merge this one too') : t('Leave this one out'), 'Space')}
            aria-label={t('Merge {name}', { name })}
            onClick={(e) => (e.stopPropagation(), leaveOut(r.id))}
          >
            {!out && <Check size={11} strokeWidth={3} />}
          </button>
        )}
      </div>
    )
  }

  /** What the one kept gains from the others, said in a line. */
  function gained() {
    if (!kept || !merged) return null
    const g = gains(kept, merged)
    const parts = [
      g.addresses.length && tn(g.addresses.length, '{n} address', '{n} addresses'),
      g.phones.length && tn(g.phones.length, '{n} phone number', '{n} phone numbers'),
      g.places.length && tn(g.places.length, '{n} postal address', '{n} postal addresses'),
      g.websites.length && tn(g.websites.length, '{n} website', '{n} websites'),
      g.birthday && t('a birthday'),
      g.notes && t('a note'),
    ].filter((p): p is string => Boolean(p))
    return parts.length ? <span className="muted small">{t('Gains {list}', { list: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(parts) })}</span> : null
  }
}
