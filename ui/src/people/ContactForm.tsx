import { ArrowUp, Plus, X } from 'lucide-react'
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { addressKey, isAddress } from '../../../server/text/addresses.ts'
import { cleanLabels } from '../../../server/contacts/address-labels.ts'
import type { AddressLabels } from '../../../server/api/people.ts'
import type { ContactDetails } from '../../../server/api/people.ts'
import { detailsOf, draftOf, EditDetails } from './EditDetails'
import { Action } from '../components/Action'
import { Avatar } from '../components/Avatar'
import { t } from '../i18n'
import { useWork } from '../useWork'
import { keyOf } from '../keys'
import { Kbd } from '../components/Kbd'
import { TextBox } from '../components/TextBox'
import { AllowAccess } from '../settings/Access'
import type { Account } from '../../../server/api/accounts.ts'
import type { PersonInfo } from '../../../server/api/people.ts'

export type ContactFields = { name: string; organization: string; title: string; addresses: string[]; labels: AddressLabels; details: ContactDetails }

type Start = Omit<ContactFields, 'details'> & { details: ContactDetails | null }

const NOBODY: Start = { name: '', organization: '', title: '', addresses: [], labels: {}, details: null }

export const contactOf = (info: PersonInfo): Start => ({
  name: info.name,
  organization: info.organization ?? '',
  title: info.title ?? '',
  addresses: [info.address, ...info.addresses],
  labels: info.labels,
  details: info.details,
})

export function ContactForm({ title, contact: { details, ...contact } = NOBODY, account, onSave, onCancel, children }: {
  title: string
  contact?: Start
  account?: Account
  onSave?: (fields: ContactFields) => Promise<void>
  onCancel: () => void
  children?: ReactNode
}) {
  const [fields, setFields] = useState(contact)
  const [draft, setDraft] = useState(() => draftOf(details))
  const [adding, setAdding] = useState('')
  const { busy, error, failure, setError, run } = useWork()
  const set = (change: Partial<typeof fields>) => (setFields((f) => ({ ...f, ...change })), setError(null))
  const typed = addressKey(adding)
  const addresses = !typed || fields.addresses.includes(typed) ? fields.addresses : [...fields.addresses, typed]

  function mistyped() {
    if (!typed || isAddress(typed)) return false
    setError(t('{address} isn’t an address.', { address: typed }))
    return true
  }

  function add() {
    if (mistyped()) return
    set({ addresses })
    setAdding('')
  }

  function submit(e?: FormEvent) {
    e?.preventDefault()
    if (busy || !onSave || !addresses.length || mistyped()) return
    const made = detailsOf(draft)
    if ('refusal' in made) return setError(made.refusal)
    run(() => onSave({ ...fields, name: fields.name.trim(), organization: fields.organization.trim(), title: fields.title.trim(), addresses, labels: cleanLabels(fields.labels, addresses), details: made.details }))
  }

  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (keyOf(e) === '⌘↵') (e.preventDefault(), void submit())
    else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onCancel())
  }

  return (
    <form className="contact-edit" aria-label={title} onSubmit={submit} onChange={() => setError(null)} onKeyDown={onKey} noValidate>
      <header>
        <Avatar person={{ name: fields.name, address: addresses[0] }} large />
        <h2>{title}</h2>
      </header>
      <label className="stacked">
        <span>{t('Name')}</span>
        <TextBox value={fields.name} autoFocus onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="stacked">
        <span>{t('Organization')}</span>
        <TextBox value={fields.organization} onChange={(e) => set({ organization: e.target.value })} />
      </label>
      <label className="stacked">
        <span>{t('Title')}</span>
        <TextBox value={fields.title} onChange={(e) => set({ title: e.target.value })} />
      </label>
      <div className="stacked">
        <span>{t('Addresses')}</span>
        <ul className="contact-edit-addresses">
          {fields.addresses.map((a, i) => (
            <li key={a}>
              <span>{a}</span>
              <TextBox
                className="text-box-quiet contact-edit-label"
                value={fields.labels[a] ?? ''}
                placeholder={t('Label')}
                aria-label={t('Label of {address}', { address: a })}
                onChange={(e) => set({ labels: { ...fields.labels, [a]: e.target.value } })}
              />
              {i === 0 ? (
                <span className="muted small">{t('Main')}</span>
              ) : (
                <Action
                  className="small"
                  icon={<ArrowUp size={13} />}
                  label={t('Make {address} the main address', { address: a })}
                  tip={t('Make it the main address')}
                  onClick={() => set({ addresses: [a, ...fields.addresses.filter((o) => o !== a)] })}
                />
              )}
              {fields.addresses.length > 1 && (
                <Action className="small" icon={<X size={13} />} label={t('Remove {address}', { address: a })} tip={t('Remove')} onClick={() => set({ addresses: fields.addresses.filter((o) => o !== a) })} />
              )}
            </li>
          ))}
        </ul>
        <div className="contact-edit-add">
          <TextBox
            type="email"
            value={adding}
            placeholder={t('Add an address')}
            aria-label={t('Add an address')}
            spellCheck={false}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && typed && !e.metaKey && !e.ctrlKey && (e.preventDefault(), add())}
          />
          <Action className="small" icon={<Plus size={14} />} label={t('Add')} disabled={!typed} onClick={add} />
        </div>
      </div>
      <EditDetails draft={draft} onChange={(d) => (setDraft(d), setError(null))} />
      {children}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {account && failure?.error.access && <AllowAccess account={account} permission={failure.error.permission} onAllowed={submit} />}
      <div className="contact-edit-buttons">
        <button type="submit" className="primary" disabled={busy || !onSave || !addresses.length}>
          {t('Save')} <Kbd keys="⌘↵" />
        </button>
        <button type="button" onClick={onCancel}>
          {t('Cancel')} <Kbd keys="Esc" />
        </button>
      </div>
    </form>
  )
}
