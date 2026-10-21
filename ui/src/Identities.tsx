import { Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { accountName, type Account, type Identity, type Settings } from './api'

type Typed = { name: string; email: string }
type Changes = Required<Pick<Settings, 'identities' | 'signatures'>>

const HINT = {
  google: 'Gmail’s “Send mail as” addresses show here by themselves. Add others only if Gmail lets you send from them.',
  microsoft: 'A shared mailbox, or another address your mailbox has Send As or Send on Behalf rights to.',
  password: 'An alias or another address your mail server lets you send from.',
}

const isAddress = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

/** Only addresses that look like one, each once, in lower case. */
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
 * The addresses each account sends from besides its own, and their signatures; saved as the sheet closes, however it
 * closes. Those Gmail knows come from the server; the others are typed in here.
 */
export function IdentitySettings({
  accounts,
  identities,
  settings,
  onSave,
  onClose,
}: {
  accounts: Account[]
  identities: Record<string, Identity[]>
  settings: Settings
  onSave: (changes: Changes) => void
  onClose: () => void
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

  const edit = (id: string, i: number, change: Partial<Typed>) => setTyped((all) => ({ ...all, [id]: (all[id] ?? []).map((t, j) => (j === i ? { ...t, ...change } : t)) }))
  const signature = (account: Account, email: string) => (
    <textarea
      rows={2}
      aria-label={`Signature for ${email}`}
      value={signatures[`${account.id} ${email}`] ?? ''}
      onChange={(e) => setSignatures((all) => ({ ...all, [`${account.id} ${email}`]: e.target.value }))}
      placeholder={`Signature: the same as ${account.email}’s`}
    />
  )

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet writing" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title="Close  Esc">
          <X size={16} />
        </button>
        <h2>Send-as addresses</h2>
        <p className="muted small">Pick one in a message’s From line. A reply goes from the address the message was sent to.</p>

        {accounts.map((a) => {
          const found = (identities[a.id] ?? []).filter((i) => i.source === 'google' && i.email !== a.email)
          return (
            <section key={a.id}>
              <h3>{accountName(a)}</h3>
              <p className="muted small">{HINT[a.kind]}</p>
              {found.map((i) => (
                <div key={i.email} className="identity-edit">
                  <span className="identity-found">
                    {i.name ? `${i.name} <${i.email}>` : i.email} <span className="muted small">from Gmail</span>
                  </span>
                  {signature(a, i.email)}
                </div>
              ))}
              {(typed[a.id] ?? []).map((t, i) => (
                <div key={i} className="identity-edit">
                  <input value={t.name} onChange={(e) => edit(a.id, i, { name: e.target.value })} placeholder={a.name || 'Name'} aria-label="Name" />
                  <input
                    value={t.email}
                    onChange={(e) => edit(a.id, i, { email: e.target.value })}
                    placeholder="address@example.com"
                    aria-label="Address"
                    aria-invalid={Boolean(t.email.trim()) && !isAddress(t.email.trim())}
                    spellCheck={false}
                  />
                  <button
                    className="icon"
                    title="Remove"
                    aria-label={`Remove ${t.email || 'address'}`}
                    onClick={() => setTyped((all) => ({ ...all, [a.id]: (all[a.id] ?? []).filter((_, j) => j !== i) }))}
                  >
                    <Trash2 size={15} />
                  </button>
                  {isAddress(t.email.trim()) && signature(a, t.email.trim().toLowerCase())}
                </div>
              ))}
              <button className="ghost" onClick={() => setTyped((all) => ({ ...all, [a.id]: [...(all[a.id] ?? []), { name: a.name, email: '' }] }))}>
                <Plus size={15} /> Add address
              </button>
            </section>
          )
        })}

        <button className="primary wide" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
