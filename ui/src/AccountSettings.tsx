import { Check } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Permissions } from './Access'
import { COLORS, hueOf, shortName, type Account } from './api'
import { CertificateSettings } from './Certificate'
import { Confirm } from './Confirm'
import { t } from './i18n'
import { PgpSettings } from './PgpKey'
import { AccountBadge } from './Sidebar'

type Fields = { label: string; name: string; color: number; signature: string }
/** What changed, for the account and for its signature. */
export type AccountChanges = { account: Partial<Pick<Account, 'label' | 'name' | 'color'>>; signature?: string }

const KIND = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

/**
 * What Dispatch calls an account and its color, the name its mail is sent with, its signature, and for Google and
 * Microsoft, what they allow it, and its S/MIME certificate.
 * Saved as the page closes, however it closes; `onSave` hears only what changed.
 */
export function AccountSettings({
  account,
  accounts,
  signature,
  onSave,
  onMailbox,
  onRemove,
  onCertificate,
}: {
  account: Account
  accounts: Account[]
  signature: string
  onSave: (changes: AccountChanges) => void
  /** Opens the account's auto-reply or filters, which are kept with its mail. */
  onMailbox?: (sheet: 'autoreply' | 'filters') => void
  onRemove: () => void
  /** Once a certificate is added or removed, or signing with it turned on or off. */
  onCertificate?: () => void
}) {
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
            {KIND[account.kind]}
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
            <button type="button" className="ghost" onClick={() => onMailbox('autoreply')}>
              {t('Auto-reply…')}
            </button>
            <button type="button" className="ghost" onClick={() => onMailbox('filters')}>
              {t('Filters…')}
            </button>
          </div>
        </>
      )}

      <details className="advanced">
        <summary>{t('Advanced')}</summary>
        <h3>{t('Signing and encryption')}</h3>
        <div className="stacked">
          <span>{t('Certificate (S/MIME)')}</span>
          <CertificateSettings account={account} onChanged={onCertificate} />
        </div>

        <div className="stacked">
          <span>{t('PGP key')}</span>
          <PgpSettings account={account} onChanged={onCertificate} />
        </div>
      </details>

      {account.kind !== 'password' && (
        <>
          <h3>{t('Connected to {provider}', { provider: KIND[account.kind] })}</h3>
          <Permissions account={account} />
        </>
      )}

      <div className="danger-zone">
        <button type="button" className="ghost danger" onClick={() => setRemoving(true)}>
          {t('Remove account')}
        </button>
        <span className="muted small">{t('Its mail stays on the server.')}</span>
      </div>
      {removing && (
        <Confirm
          title={t('Remove {address} from Dispatch?', { address: account.email })}
          detail={t('Its mail stays on the server.')}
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
