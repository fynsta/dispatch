import { useState, type ReactNode } from 'react'
import { Switch } from '../components/Controls'
import { either, t } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'

/**
 * A certificate or PGP key of an account: `icon`, whose it is and its addresses, `about` it, a hint when it isn't for the
 * account's own address, and the switch that signs new mail with it.
 */
export function SigningKey({ account, icon, owner, about, sign, busy, onSign }: {
  account: Account
  icon: ReactNode
  owner: { name?: string | null; addresses: string[] }
  about: ReactNode
  sign: boolean
  busy: boolean
  onSign: (sign: boolean) => void
}) {
  return (
    <>
      <p className="certificate-what">
        {icon}
        <span>
          {owner.name ?? owner.addresses[0]} · {owner.addresses.join(', ')}
          {about}
        </span>
      </p>
      {!owner.addresses.includes(account.email) && (
        <p className="muted small hint">{t('It isn’t for {email}, so only mail from {addresses} can be signed with it.', { email: account.email, addresses: either(owner.addresses) })}</p>
      )}
      <Switch label={t('Sign new mail with it')} checked={sign} disabled={busy} onChange={onSign} />
    </>
  )
}

/** The password a picked file opens with, asked for under `label`; the button says `add`, and Cancel puts the file back. */
export function FilePassword({ label, add, busy, onAdd, onCancel }: { label: string; add: string; busy: boolean; onAdd: (password: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState('')
  return (
    <form onSubmit={(e) => (e.preventDefault(), onAdd(password))}>
      <label className="stacked">
        <span>{label}</span>
        <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <div className="mailbox-buttons">
        <button type="submit" className="primary" disabled={busy}>
          {add}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  )
}
