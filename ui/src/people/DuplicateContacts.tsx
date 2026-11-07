import { Check, Mail, X } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { gains, mergedOf, planOf } from '../../../server/contacts/duplicates.ts'
import { call } from '../api'
import { Avatar } from '../components/Avatar'
import { Dialog } from '../components/Dialog'
import { Empty } from '../components/EmptyArt'
import { listed, t, tn } from '../i18n'
import { titled } from '../keys'
import { AllowAccess } from '../settings/Access'
import { ContactFacts } from './ContactFacts'
import type { Account } from '../../../server/api/accounts.js'
import type { DuplicateGroup } from '../../../server/api/people.js'

type Contact = DuplicateGroup['records'][number]
/** A merge error; `accountId` is set when that account hasn't allowed Dispatch to change its contacts. */
type Failure = { text: string; accountId?: string }

/**
 * Merge duplicate contacts: one group of saved contacts that are probably the same person at a time. ↑ and ↓ pick the
 * one to keep, Space excludes the picked one, ↵ merges, → skips to the next group, D marks them as different people.
 * Each row says what the merge does with it: copies in one account or address book merge into one there; copies in other
 * accounts stay in sync. Below is the merged contact and what it gains.
 */
export function DuplicateContacts({ accounts, version, onMerged, onClose }: {
  accounts: Account[]
  /** Changes with the contacts, to trigger a reload. */
  version: number
  /** Called after a merge with the merged name and an ID used to undo it. */
  onMerged: (name: string, id: string) => void
  onClose: () => void
}) {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null)
  // Groups skipped with →, until the sheet closes.
  const [skipped, setSkipped] = useState<string[]>([])
  const [keep, setKeep] = useState<string | null>(null)
  const [left, setLeft] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)

  const look = () =>
    call('GET /api/contacts/duplicates')
      .then(setGroups)
      .catch((e) => setFailure({ text: e.message }))
  useEffect(() => void look(), [version])

  const shown = groups?.filter((g) => !skipped.includes(g.id)) ?? []
  const group = shown[0]
  useEffect(() => (setKeep(null), setLeft([]), setFailure(null)), [group?.id])

  const kept = group?.records.find((r) => r.id === keep) ?? group?.records[0]
  const merging = group && kept ? [kept, ...group.records.filter((r) => r !== kept && !left.includes(r.id))] : []
  const merged = merging.length ? mergedOf(merging) : null
  const plan = planOf(merging)
  const deleted = plan.flatMap((p) => p.gone)
  const synced = plan.map((p) => p.stays).filter((r) => r !== kept)
  const asking = failure?.accountId ? accounts.find((a) => a.id === failure.accountId) : undefined

  /** Runs `work`, showing any error in the sheet. */
  async function act(work: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      await work()
      await look()
    } catch (e) {
      const error = e as Error & { access?: string; accountId?: string }
      setFailure({ text: error.message, accountId: error.access ? error.accountId : undefined })
    } finally {
      setBusy(false)
    }
  }

  const merge = () =>
    kept && merged && merging.length > 1 &&
    act(async () => {
      const { id } = await call('POST /api/contacts/merge', { keep: kept.id, merge: merging.slice(1).map((r) => r.id) })
      onMerged(merged.name || merged.addresses[0] || kept.where, id)
    })
  const apart = () => group && act(() => call('POST /api/contacts/duplicates/apart', { id: group.id }))
  const skip = () => group && setSkipped((s) => [...s, group.id])

  const step = (by: number) => {
    if (!group || !kept) return
    const at = group.records.indexOf(kept)
    setKeep(group.records[Math.min(Math.max(at + by, 0), group.records.length - 1)].id)
  }
  const leaveOut = (id: string) => setLeft((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))

  function onKey(e: KeyboardEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button') && (e.key === 'Enter' || e.key === ' ')) return
    const keys: Record<string, () => unknown> = { ArrowDown: () => step(1), ArrowUp: () => step(-1), ' ': () => kept && leaveOut(kept.id), Enter: merge, ArrowRight: skip, d: apart }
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
        failure ? (
          <p className="error small" role="alert">
            {failure.text}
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
          {synced.length > 0 && <p className="muted small contact-merge-note">{t('Other accounts keep their own copy, with everything in it.')}</p>}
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
          </div>
          {failure && (
            <div className="contact-merge-failure">
              <p className="error small" role="alert">
                {failure.text}
              </p>
              {asking && <AllowAccess account={asking} permission="save-contacts" onAllowed={() => void merge()} />}
            </div>
          )}
          <div className="sheet-buttons">
            <button type="button" className="ghost" title={t('They aren’t shown together again')} onClick={() => void apart()}>
              {t('Different people')} <kbd>D</kbd>
            </button>
            <button type="button" className="ghost" onClick={skip}>
              {t('Not now')} <kbd>→</kbd>
            </button>
            <button type="button" className="primary" disabled={merging.length < 2 || busy} onClick={() => void merge()}>
              {busy && <span className="spinner inline" />}
              {deleted.length ? t('Merge') : t('Sync')} <kbd>↵</kbd>
            </button>
          </div>
        </>
      )}
    </Dialog>
  )

  function row(r: Contact) {
    const on = r === kept
    const out = !merging.includes(r)
    const name = r.name || r.addresses[0] || t('No name')
    const facts = [...r.addresses, ...r.details.phones.map((p) => p.value)]
    const fate = on ? t('Kept') : out ? t('Left as it is') : deleted.includes(r) ? t('Merged in and deleted') : t('Kept in sync')
    return (
      <div key={r.id} className={['contact-merge-row', on && 'contact-merge-kept', out && 'contact-merge-out'].filter(Boolean).join(' ')} role="radio" aria-checked={on} onClick={() => setKeep(r.id)}>
        <Avatar person={{ name: r.name, address: r.addresses[0] ?? '' }} small />
        <span className="contact-merge-who">
          <strong>{name}</strong>
          <span className="muted small">{facts.join(' · ') || t('Nothing but a name')}</span>
        </span>
        <span className="contact-merge-where">
          <span className="muted small">{r.where}</span>
          <span className={on ? 'contact-merge-tag' : 'contact-merge-fate small'}>{fate}</span>
        </span>
        {on ? (
          <span className="contact-merge-box-space" />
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

  /** One-line summary of what the kept contact gains from the others. */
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
      !kept.photo && merging.some((r) => r.photo) && t('a picture'),
    ].filter((p): p is string => Boolean(p))
    return parts.length ? <span className="muted small">{t('Gains {list}', { list: listed(parts) })}</span> : null
  }
}
