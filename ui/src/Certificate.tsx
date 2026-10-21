import { ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Account, type Certificate } from './api'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * The account's S/MIME certificate, which signs its mail and opens mail encrypted to it: what it is and whether new mail
 * is signed with it; or adding one from a .p12 file, as an authority or Keychain Access gives it, with its password.
 * `onChanged` once there is one, or none, so the composer knows.
 */
export function CertificateSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [certificate, setCertificate] = useState<Certificate | null | undefined>(undefined)
  const [chosen, setChosen] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<Certificate | null>(`accounts/${account.id}/smime`)
      .then((c) => setCertificate(c?.addresses ? c : null))
      .catch((e) => setError(e.message))
  }, [account.id])

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!chosen) return
    run(async () => {
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(chosen)
      })
      setCertificate(await api<Certificate>(`accounts/${account.id}/smime`, { file: content, password }))
      setChosen(null)
      setPassword('')
      onChanged?.()
    })
  }

  const setSigning = (sign: boolean) => run(async () => (setCertificate(await api<Certificate>(`accounts/${account.id}/smime`, { sign }, 'PATCH')), onChanged?.()))
  const remove = () => run(async () => (await api(`accounts/${account.id}/smime`, undefined, 'DELETE'), setCertificate(null), onChanged?.()))

  if (certificate === undefined && !error) return <span className="spinner" />
  return (
    <div className="certificate">
      {certificate ? (
        <>
          <p className="certificate-what">
            <ShieldCheck size={15} />
            <span>
              {certificate.name ?? certificate.addresses[0]} · {certificate.addresses.join(', ')}
              <span className="muted small">
                {' '}
                {certificate.issuer && `from ${certificate.issuer}, `}
                {new Date(certificate.expires) < new Date() ? 'expired' : 'until'} {day(certificate.expires)}
              </span>
            </span>
          </p>
          {!certificate.addresses.includes(account.email) && (
            <p className="muted small hint">It isn’t for {account.email}, so only mail from {certificate.addresses.join(' or ')} can be signed with it.</p>
          )}
          <label className="check">
            <input type="checkbox" checked={certificate.sign} disabled={busy} onChange={(e) => setSigning(e.target.checked)} />
            <span>Sign new mail with it</span>
          </label>
          <p className="muted small hint">The composer can send each message signed or not, with ⌘⇧S. Mail encrypted to this certificate opens in Dispatch.</p>
          <button type="button" className="ghost" disabled={busy} onClick={remove}>
            Remove certificate
          </button>
        </>
      ) : chosen ? (
        <form onSubmit={add}>
          <label className="stacked">
            <span>Password for {chosen.name}</span>
            <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <div className="mailbox-buttons">
            <button type="submit" className="primary" disabled={busy}>
              Add certificate
            </button>
            <button type="button" className="ghost" onClick={() => (setChosen(null), setPassword(''), setError(''))}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="muted small hint">
            A certificate signs your mail, so people can tell it is yours, and opens mail encrypted to you. Your school or company may give you one; Keychain Access exports it as a .p12 file.
          </p>
          <button type="button" className="ghost" onClick={() => file.current?.click()}>
            Add certificate…
          </button>
        </>
      )}
      <input
        ref={file}
        type="file"
        accept=".p12,.pfx,application/x-pkcs12"
        hidden
        aria-label="Certificate file"
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) (setChosen(picked), setError(''))
        }}
      />
      {error && <p className="error small">{error}</p>}
    </div>
  )
}
