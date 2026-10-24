import { Check, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AllowAccess, Permissions } from './Access'
import { api, COLORS, hueOf, shortName, type Account } from './api'
import { Confirm } from './Confirm'
import { t } from './i18n'
import { AccountBadge } from './Sidebar'

type Fields = { label: string; name: string; color: number; signature: string }
/** What changed, for the account and for its signature. */
export type AccountChanges = { account: Partial<Pick<Account, 'label' | 'name' | 'color'>>; signature?: string }

const KIND = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

/**
 * A Microsoft account's shared mailboxes, each an account of its own that opens through this one, and a field to add one
 * by its address. Where Microsoft hasn't allowed shared mailboxes yet, it offers to sign in again for them, then adds it.
 */
function SharedMailboxes({ account, accounts, onChanged, onOpen }: { account: Account; accounts: Account[]; onChanged: () => void; onOpen?: (id: string) => void }) {
  const [address, setAddress] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [needsAccess, setNeedsAccess] = useState(false)
  const shared = accounts.filter((a) => a.via === account.id)

  async function add() {
    if (!address.trim() || adding) return
    setAdding(true)
    setError('')
    try {
      await api(`accounts/${account.id}/shared`, { email: address.trim() })
      setAddress('')
      setNeedsAccess(false)
      onChanged()
    } catch (e) {
      const { access, message } = e as Error & { access?: string }
      if (access) setNeedsAccess(true)
      else setError(message)
    } finally {
      setAdding(false)
    }
  }

  return (
    <>
      <h3>{t('Shared mailboxes')}</h3>
      {shared.length > 0 && (
        <ul className="shared-mailboxes">
          {shared.map((a) => (
            <li key={a.id}>
              <button type="button" className="account-row" disabled={!onOpen} onClick={() => onOpen?.(a.id)} aria-label={t('Settings for {name}', { name: a.label || a.email })}>
                <AccountBadge account={a} />
                <span className="shared-name">{a.label || a.email}</span>
                {onOpen && <ChevronRight size={15} className="chevron" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="shared-add"
        aria-label={t('Add shared mailbox')}
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          type="email"
          value={address}
          onChange={(e) => (setAddress(e.target.value), setError(''))}
          placeholder={t('The shared mailbox’s address')}
          aria-label={t('The shared mailbox’s address')}
          spellCheck={false}
        />
        <button type="submit" className="ghost" disabled={!address.trim() || adding}>
          {adding ? t('Opening…') : t('Add')}
        </button>
      </form>
      {error && <p className="error small">{error}</p>}
      {needsAccess && <AllowAccess account={account} permission="shared" onAllowed={add} />}
      <p className="muted small hint">{t('A mailbox your team shares, such as info@, opened through this account. Its notifications start off.')}</p>
    </>
  )
}

/**
 * What Dispatch calls an account and its color, the name its mail is sent with, its signature, and for Google and
 * Microsoft, what they allow it, and its S/MIME certificate; for a Microsoft account, its shared mailboxes.
 * Saved as the page closes, however it closes; `onSave` hears only what changed.
 */
export function AccountSettings({
  account,
  accounts,
  signature,
  onSave,
  onMailbox,
  onRemove,
  onChanged,
  onOpen,
}: {
  account: Account
  accounts: Account[]
  signature: string
  onSave: (changes: AccountChanges) => void
  /** Opens the account's auto-reply or filters, which are kept with its mail. */
  onMailbox?: (sheet: 'autoreply' | 'filters') => void
  onRemove: () => void
  /** The accounts changed, as when a shared mailbox was added. */
  onChanged?: () => void
  /** Opens another account's settings, as a shared mailbox's from its account's. */
  onOpen?: (id: string) => void
}) {
  const through = account.via ? accounts.find((a) => a.id === account.via) : undefined
  const shared = accounts.filter((a) => a.via === account.id)
  const initial: Fields = { label: account.label ?? '', name: account.name, color: hueOf(account), signature }
  const [fields, setFields] = useState(initial)
  const [removing, setRemoving] = useState(false)
  const latest = useRef({ fields, removed: false })
  latest.current.fields = fields

  useEffect(
    () => () => {
      const { fields: after, removed } = latest.current
      if (removed) return
      const changes: AccountChanges['account'] = {}
      if (after.label.trim() !== initial.label) changes.label = after.label.trim()
      if (after.name.trim() !== initial.name) changes.name = after.name.trim()
      if (after.color !== initial.color) changes.color = after.color
      const signature = after.signature !== initial.signature ? after.signature : undefined
      if (Object.keys(changes).length || signature !== undefined) onSave({ account: changes, signature })
    },
    [],
  )

  const set = (change: Partial<Fields>) => setFields((f) => ({ ...f, ...change }))
  const shown = { ...account, label: fields.label.trim(), color: fields.color }

  function remove() {
    latest.current.removed = true
    onRemove()
  }

  return (
    <div className="account-settings">
      <div className="account-title">
        <AccountBadge account={shown} large />
        <div>
          <h2>{shown.label || account.email}</h2>
          <div className="muted small">
            {shown.label ? `${account.email} · ` : ''}
            {account.via ? t('Shared mailbox, through {address}', { address: through?.email ?? '' }) : KIND[account.kind]}
          </div>
        </div>
      </div>

      <h3>{t('Profile')}</h3>
      <label className="stacked">
        <span>{t('Name in Dispatch')}</span>
        <input autoFocus value={fields.label} onChange={(e) => set({ label: e.target.value })} placeholder={shortName({ ...account, label: '' }, accounts)} />
      </label>
      <p className="muted small hint">{t('In the sidebar, and beside its mail in All accounts.')}</p>

      <div className="stacked">
        <span id="account-color">{t('Color')}</span>
        <div className="swatches" role="radiogroup" aria-labelledby="account-color">
          {COLORS.map((c) => (
            <button
              key={c.hue}
              type="button"
              role="radio"
              aria-checked={fields.color === c.hue}
              aria-label={t(c.name)}
              title={t(c.name)}
              className="swatch"
              style={{ '--hue': c.hue } as CSSProperties}
              onClick={() => set({ color: c.hue })}
            >
              {fields.color === c.hue && <Check size={13} strokeWidth={3} />}
            </button>
          ))}
        </div>
      </div>

      <label className="stacked">
        <span>{t('Your name, as recipients see it')}</span>
        <input value={fields.name} onChange={(e) => set({ name: e.target.value })} placeholder={t('None, just the address')} />
      </label>

      <label className="stacked">
        <span>{t('Signature')}</span>
        <textarea rows={4} value={fields.signature} onChange={(e) => set({ signature: e.target.value })} placeholder={t('No signature')} />
      </label>
      <p className="muted small hint">{t('Added below new messages, replies and forwards from this account.')}</p>

      {onMailbox && (
        <>
          <h3>{t('With the mail on the server')}</h3>
          <div className="mailbox-buttons">
            {!account.via && (
              <button type="button" className="ghost" onClick={() => onMailbox('autoreply')}>
                {t('Auto-reply…')}
              </button>
            )}
            <button type="button" className="ghost" onClick={() => onMailbox('filters')}>
              {t('Filters…')}
            </button>
          </div>
          {/* What Microsoft lets no app but its own change in a shared mailbox, and where it can be changed. */}
          {account.via && (
            <p className="muted small hint">
              {t('Microsoft doesn’t let apps change a shared mailbox’s auto-reply, Outlook rules or tasks. Outlook on the web does, with the mailbox opened there.')}
            </p>
          )}
          {account.via && account.sendsOnBehalf && (
            <p className="muted small hint">{t('Its messages go on its behalf, as Exchange doesn’t let you send as it: they show your name too, and their copies are in your own Sent.')}</p>
          )}
        </>
      )}

      {account.kind !== 'password' && !account.via && (
        <>
          <h3>{t('Connected to {provider}', { provider: KIND[account.kind] })}</h3>
          <Permissions account={account} />
        </>
      )}

      {account.kind === 'microsoft' && !account.via && onChanged && <SharedMailboxes account={account} accounts={accounts} onChanged={onChanged} onOpen={onOpen} />}

      <div className="danger-zone">
        <button type="button" className="ghost danger" onClick={() => setRemoving(true)}>
          {t('Remove account')}
        </button>
        <span className="muted small">{t('Its mail stays on the server.')}</span>
      </div>
      {removing && (
        <Confirm
          title={t('Remove {address} from Dispatch?', { address: account.email })}
          detail={shared.length ? t('Its mail stays on the server. Its shared mailboxes go with it.') : t('Its mail stays on the server.')}
          confirm={t('Remove account')}
          cancel={t('Keep')}
          danger
          onConfirm={remove}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  )
}
