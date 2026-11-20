import { Check, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AllowAccess, Permissions } from './Access'
import { CertificateSettings } from './Certificate'
import { PgpSettings } from './PgpKey'
import { COLORS, hueOf } from '../../../server/colors.ts'
import { call } from '../api'
import { ACCOUNT_KINDS, accountName, shortName } from '../../../server/accounts/names.ts'
import { Confirm } from '../components/Confirm'
import { Group, Hint } from '../components/Controls'
import { t } from '../i18n'
import { AccountBadge } from '../components/AccountBadge'
import type { Account } from '../../../server/api/accounts.js'

type Fields = { label: string; name: string; color: number; signature: string }
/** Changed account fields, and the new signature if it changed. */
export type AccountChanges = { account: Partial<Pick<Account, 'label' | 'name' | 'color'>>; signature?: string }

/**
 * A Microsoft account's shared mailboxes (each an account of its own, opened through this one) and a field to add one
 * by address. If Microsoft hasn't granted the shared-mailbox permission yet, offers to sign in again, then adds it.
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
      await call('POST /api/accounts/:id/shared', { id: account.id }, { email: address.trim() })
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
    <Group title={t('Shared mailboxes')} hint={t('A mailbox your team shares, such as info@, opened through this account. Its notifications start off.')}>
      {shared.length > 0 && (
        <ul className="shared-mailboxes">
          {shared.map((a) => (
            <li key={a.id}>
              <button type="button" className="account-row" disabled={!onOpen} onClick={() => onOpen?.(a.id)} aria-label={t('Settings for {name}', { name: accountName(a) })}>
                <AccountBadge account={a} />
                <span className="shared-name">{accountName(a)}</span>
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
    </Group>
  )
}

/**
 * Settings page for one account: display name and color, sender name, signature, the permissions Google or Microsoft
 * granted it, its certificate and PGP key, and for a Microsoft account its shared mailboxes. Saved when the page unmounts; `onSave` receives only
 * what changed.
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
  onCertificate,
}: {
  account: Account
  accounts: Account[]
  signature: string
  onSave: (changes: AccountChanges) => void
  /** Opens the account's auto-reply or filters, which are kept with its mail. */
  onMailbox?: (sheet: 'autoreply' | 'filters') => void
  onRemove: () => void
  /** Called after the account list changed, such as a shared mailbox being added. */
  onChanged?: () => void
  /** Opens another account's settings, such as a shared mailbox from its parent account. */
  onOpen?: (id: string) => void
  /** Runs when a certificate or key is added or removed, or signing is switched on or off. */
  onCertificate?: () => void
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
          <h2>{accountName(shown)}</h2>
          <div className="muted small">
            {shown.label ? `${account.email} · ` : ''}
            {account.via ? t('Shared mailbox, through {address}', { address: through?.email ?? '' }) : ACCOUNT_KINDS[account.kind]}
          </div>
        </div>
      </div>

      <Group title={t('Profile')}>
        <label className="stacked">
          <span>{t('Name in Dispatch')}</span>
          <input autoFocus value={fields.label} onChange={(e) => set({ label: e.target.value })} placeholder={shortName({ ...account, label: '' }, accounts)} />
        </label>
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
      </Group>

      {onMailbox && (
        <Group title={t('With the mail on the server')}>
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
          {/* Microsoft allows only its own apps to change these in a shared mailbox. */}
          {account.via && (
            <>
              <Hint>{t('Its auto-reply, Outlook rules and tasks are set in Outlook on the web.')}</Hint>
              {account.sendsOnBehalf && <Hint>{t('Its messages go on its behalf, and their copies to your own Sent.')}</Hint>}
            </>
          )}
        </Group>
      )}

      {account.kind !== 'password' && !account.via && (
        <Group title={t('Connected to {provider}', { provider: ACCOUNT_KINDS[account.kind] })}>
          <Permissions account={account} />
        </Group>
      )}

      <Group title={t('Signing and encryption')}>
        <div className="stacked">
          <span>{t('Certificate (S/MIME)')}</span>
          <CertificateSettings account={account} onChanged={onCertificate} />
        </div>
        <div className="stacked">
          <span>{t('PGP key')}</span>
          <PgpSettings account={account} onChanged={onCertificate} />
        </div>
      </Group>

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
