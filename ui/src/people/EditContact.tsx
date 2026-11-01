import { ArrowUp, Plus, X } from 'lucide-react'
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { isAddress } from '../../../server/mail/addresses.js'
import type { ContactDetails } from '../../../server/contacts/details.js'
import type { PersonInfo } from '../api'
import { detailsOf, draftOf, EditDetails } from './EditDetails'
import { Avatar } from '../components/Avatar'
import { t } from '../i18n'
import { composingKey, shown as keyShown } from '../keys'

/** What Edit contact changes of a saved contact: their name, organisation, title, addresses, the main one first, and details. */
export type ContactFields = { name: string; organization: string; title: string; addresses: string[]; details: ContactDetails }

/**
 * Edit contact, in the person panel: the saved contact's name, organisation, title, addresses and what it holds besides,
 * written back where it is kept. ⌘↵ saves, Esc leaves it as it was. What went wrong saving shows under the fields.
 */
export function EditContact({ info, onSave, onCancel }: { info: PersonInfo; onSave: (fields: ContactFields) => Promise<void>; onCancel: () => void }) {
  const [fields, setFields] = useState<Omit<ContactFields, 'details'>>({
    name: info.name,
    organization: info.organization ?? '',
    title: info.title ?? '',
    addresses: [info.address, ...info.addresses],
  })
  const [draft, setDraft] = useState(() => draftOf(info.details))
  const [adding, setAdding] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<typeof fields>) => (setFields((f) => ({ ...f, ...change })), setError(null))
  const typed = adding.trim().toLowerCase()

  function add() {
    if (!typed) return
    if (!isAddress(typed)) return setError(t('{address} isn’t an address.', { address: typed }))
    if (!fields.addresses.includes(typed)) set({ addresses: [...fields.addresses, typed] })
    setAdding('')
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    if (typed) return add()
    const made = detailsOf(draft)
    if ('refusal' in made) return setError(made.refusal)
    setBusy(true)
    try {
      await onSave({ ...fields, name: fields.name.trim(), organization: fields.organization.trim(), title: fields.title.trim(), details: made.details })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // ⌘↵ saves from any field, Esc leaves it; ↵ in the address field adds what is typed.
  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (composingKey(e)) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), void submit())
    else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onCancel())
  }

  return (
    <form className="contact-edit" aria-label={t('Edit contact')} onSubmit={submit} onKeyDown={onKey}>
      <header>
        <Avatar person={{ name: fields.name, address: fields.addresses[0] }} large />
        <h2>{t('Edit contact')}</h2>
      </header>
      <label className="stacked">
        <span>{t('Name')}</span>
        <input value={fields.name} autoFocus onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="stacked">
        <span>{t('Organisation')}</span>
        <input value={fields.organization} onChange={(e) => set({ organization: e.target.value })} />
      </label>
      <label className="stacked">
        <span>{t('Title')}</span>
        <input value={fields.title} onChange={(e) => set({ title: e.target.value })} />
      </label>
      <div className="stacked">
        <span>{t('Addresses')}</span>
        <ul className="contact-edit-addresses">
          {fields.addresses.map((a, i) => (
            <li key={a}>
              <span>{a}</span>
              {i === 0 ? (
                <span className="muted small">{t('Main')}</span>
              ) : (
                <button type="button" className="icon small" title={t('Make it the main address')} aria-label={t('Make {address} the main address', { address: a })} onClick={() => set({ addresses: [a, ...fields.addresses.filter((o) => o !== a)] })}>
                  <ArrowUp size={13} />
                </button>
              )}
              {fields.addresses.length > 1 && (
                <button type="button" className="icon small" title={t('Remove')} aria-label={t('Remove {address}', { address: a })} onClick={() => set({ addresses: fields.addresses.filter((o) => o !== a) })}>
                  <X size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="contact-edit-add">
          <input
            type="email"
            value={adding}
            placeholder={t('Add an address')}
            aria-label={t('Add an address')}
            spellCheck={false}
            onChange={(e) => (setAdding(e.target.value), setError(null))}
            onKeyDown={(e) => e.key === 'Enter' && !e.metaKey && !e.ctrlKey && (e.preventDefault(), add())}
          />
          <button type="button" className="icon small" title={t('Add')} aria-label={t('Add')} disabled={!typed} onClick={add}>
            <Plus size={14} />
          </button>
        </div>
      </div>
      <EditDetails draft={draft} onChange={(d) => (setDraft(d), setError(null))} />
      {info.savedIn && <p className="muted small">{t('Saved in {place}', { place: info.savedIn })}</p>}
      {error && <p className="error small">{error}</p>}
      <div className="contact-edit-buttons">
        <button type="submit" className="primary" disabled={busy || !fields.addresses.length}>
          {t('Save')} <kbd>{keyShown('⌘↵')}</kbd>
        </button>
        <button type="button" onClick={onCancel}>
          {t('Cancel')} <kbd>{keyShown('Esc')}</kbd>
        </button>
      </div>
    </form>
  )
}
