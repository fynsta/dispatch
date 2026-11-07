import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { isAddress } from '../../../server/text/addresses.ts'
import { accountName } from '../api'
import { t } from '../i18n'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

type Typed = { name: string; email: string }
type Changes = Required<Pick<Settings, 'identities' | 'signatures'>>

// English source phrases; translated where they render.
const HINT = {
  google: phrase('Gmail’s “Send mail as” addresses appear here. Add others only if Gmail lets you send from them.'),
  microsoft: phrase('A shared mailbox, or another address your mailbox has Send As or Send on Behalf rights to.'),
  password: phrase('An alias or another address your mail server lets you send from.'),
}

/** Keeps only valid addresses, lower-cased and deduplicated per account. */
const cleaned = (typed: Record<string, Typed[]>) =>
  Object.fromEntries(
    Object.entries(typed).map(([id, list]) => [
      id,
      list
        .map((i) => ({ name: i.name.trim(), email: i.email.trim().toLowerCase() }))
        .filter((i, n, all) => isAddress(i.email) && all.findIndex((other) => other.email === i.email) === n),
    ]),
  )

/**
 * Settings section for the extra send-as addresses of each account and their signatures. Saved when the section
 * unmounts. Gmail's addresses come from the server; the others are typed here.
 */
export function IdentitySettings({
  accounts,
  identities,
  settings,
  onSave,
}: {
  accounts: Account[]
  identities: Record<string, Identity[]>
  settings: Settings
  onSave: (changes: Changes) => void
}) {
  const [typed, setTyped] = useState<Record<string, Typed[]>>(settings.identities ?? {})
  const [signatures, setSignatures] = useState(settings.signatures ?? {})
  const latest = useRef({ typed, signatures })
  latest.current = { typed, signatures }

  useEffect(() => {
    const before = JSON.stringify({ identities: cleaned(settings.identities ?? {}), signatures: settings.signatures ?? {} })
    return () => {
      const after = { identities: cleaned(latest.current.typed), signatures: latest.current.signatures }
      if (JSON.stringify(after) !== before) onSave(after)
    }
  }, [])

  const edit = (id: string, i: number, change: Partial<Typed>) => setTyped((all) => ({ ...all, [id]: (all[id] ?? []).map((one, j) => (j === i ? { ...one, ...change } : one)) }))
  const signature = (account: Account, email: string) => (
    <textarea
      rows={2}
      aria-label={t('Signature for {email}', { email })}
      value={signatures[`${account.id} ${email}`] ?? ''}
      onChange={(e) => setSignatures((all) => ({ ...all, [`${account.id} ${email}`]: e.target.value }))}
      placeholder={t('Signature: the same as {email}’s', { email: account.email })}
    />
  )

  return (
    <div className="writing">
      <h2>{t('Send-as addresses')}</h2>
      <p className="muted small">{t('Pick one in a message’s From line. A reply goes from the address the message was sent to.')}</p>

      {accounts.map((a) => {
        const found = (identities[a.id] ?? []).filter((i) => i.source === 'google' && i.email !== a.email)
        return (
          <section key={a.id}>
            <h3 className="account">{accountName(a)}</h3>
            <p className="muted small">{t(HINT[a.kind])}</p>
            <div className="settings-card">
              {found.map((i) => (
                <div key={i.email} className="identity-edit">
                  <span className="identity-found">
                    {i.name ? `${i.name} <${i.email}>` : i.email} <span className="muted small">{t('from Gmail')}</span>
                  </span>
                  {signature(a, i.email)}
                </div>
              ))}
              {(typed[a.id] ?? []).map((one, i) => (
                <div key={i} className="identity-edit">
                  <input value={one.name} onChange={(e) => edit(a.id, i, { name: e.target.value })} placeholder={a.name || t('Name')} aria-label={t('Name')} />
                  <input
                    value={one.email}
                    onChange={(e) => edit(a.id, i, { email: e.target.value })}
                    placeholder="address@example.com"
                    aria-label={t('Address')}
                    aria-invalid={Boolean(one.email.trim()) && !isAddress(one.email.trim())}
                    spellCheck={false}
                  />
                  <button
                    className="icon"
                    title={t('Remove')}
                    aria-label={one.email ? t('Remove {address}', { address: one.email }) : t('Remove address')}
                    onClick={() => setTyped((all) => ({ ...all, [a.id]: (all[a.id] ?? []).filter((_, j) => j !== i) }))}
                  >
                    <Trash2 size={15} />
                  </button>
                  {isAddress(one.email.trim())
                    ? signature(a, one.email.trim().toLowerCase())
                    : one.email.trim() && <p className="identity-note small">{t('Not an address yet, such as name@example.com, so it isn’t kept.')}</p>}
                </div>
              ))}
              <button className="settings-card-add" onClick={() => setTyped((all) => ({ ...all, [a.id]: [...(all[a.id] ?? []), { name: a.name, email: '' }] }))}>
                <Plus size={15} /> {t('Add address')}
              </button>
            </div>
          </section>
        )
      })}

    </div>
  )
}
