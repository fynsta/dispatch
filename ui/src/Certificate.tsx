import { ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Account, type Certificate, type KeychainIdentity } from './api'
import { language, locale, phrase, t } from './i18n'
import { shown } from './keys'
import { mac } from './platform'

// In English as the British write it, 3 November 2026; otherwise as the language shown does.
const day = (iso: string) => new Date(iso).toLocaleDateString(language() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'long', year: 'numeric' })
const either = (addresses: string[]) => new Intl.ListFormat(locale(), { type: 'disjunction' }).format(addresses)

/**
 * The account's S/MIME certificate, which signs its mail and opens mail encrypted to it: what it is and whether new mail
 * is signed with it; or adding one: on a Mac one from the Keychain, where its key stays, or one from a .p12 file, as an
 * authority or Keychain Access gives it, with its password. `onChanged` once there is one, or none, so the composer knows.
 */
export function CertificateSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [certificate, setCertificate] = useState<Certificate | null | undefined>(undefined)
  const [chosen, setChosen] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [identities, setIdentities] = useState<KeychainIdentity[]>([])
  const file = useRef<HTMLInputElement>(null)

  // The Keychain's own, for a Mac, while there is no certificate: those for this address first.
  const without = certificate === null
  useEffect(() => {
    if (!mac || !without) return
    api<{ identities: KeychainIdentity[] }>('keychain/identities')
      .then((found) => setIdentities([...(found?.identities ?? [])].sort((a, b) => Number(b.addresses.includes(account.email)) - Number(a.addresses.includes(account.email)))))
      .catch(() => setIdentities([]))
  }, [account.email, without])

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

  const useFromKeychain = (id: string) =>
    run(async () => {
      setCertificate(await api<Certificate>(`accounts/${account.id}/smime`, { keychain: id }))
      onChanged?.()
    })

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
                {new Date(certificate.expires) < new Date()
                  ? certificate.issuer
                    ? t('from {issuer}, expired {date}', { issuer: certificate.issuer, date: day(certificate.expires) })
                    : t('expired {date}', { date: day(certificate.expires) })
                  : certificate.issuer
                    ? t('from {issuer}, until {date}', { issuer: certificate.issuer, date: day(certificate.expires) })
                    : t('until {date}', { date: day(certificate.expires) })}
              </span>
            </span>
          </p>
          {!certificate.addresses.includes(account.email) && (
            <p className="muted small hint">
              {t('It isn’t for {email}, so only mail from {addresses} can be signed with it.', { email: account.email, addresses: either(certificate.addresses) })}
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={certificate.sign} disabled={busy} onChange={(e) => setSigning(e.target.checked)} />
            <span>{t('Sign new mail with it')}</span>
          </label>
          <p className="muted small hint">{shown(t('The composer can send each message signed or not, with ⌘⇧S. Mail encrypted to this certificate opens in Dispatch.'))}</p>
          {certificate.keychain && <p className="muted small hint">{t('Its key stays in your Keychain, so macOS decides whether Dispatch may use it, and asks you once. Choose Always Allow to be asked no more.')}</p>}
          <button type="button" className="ghost" disabled={busy} onClick={remove}>
            {t('Remove certificate')}
          </button>
        </>
      ) : chosen ? (
        <form onSubmit={add}>
          <label className="stacked">
            <span>{t('Password for {file}', { file: chosen.name })}</span>
            <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <div className="mailbox-buttons">
            <button type="submit" className="primary" disabled={busy}>
              {t('Add certificate')}
            </button>
            <button type="button" className="ghost" onClick={() => (setChosen(null), setPassword(''), setError(''))}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="muted small hint">
            {t(
              mac
                ? phrase('A certificate signs your mail, so people can tell it is yours, and opens mail encrypted to you. Your school or company may give you one; Keychain Access exports it as a .p12 file.')
                : phrase('A certificate signs your mail, so people can tell it is yours, and opens mail encrypted to you. Your school or company may give you one, as a .p12 file.'),
            )}
          </p>
          {identities.length > 0 && (
            <>
              <p className="muted small hint">{t('These are in your Keychain, where Mail finds them too. Dispatch signs and opens mail with the key where it is.')}</p>
              <ul className="keychain-identities">
                {identities.map((identity) => (
                  <li key={identity.id}>
                    <ShieldCheck size={15} />
                    <span>
                      {identity.name ?? identity.addresses[0]} · {identity.addresses.join(', ')}
                      <span className="muted small"> {identity.issuer ? t('from {issuer}, until {date}', { issuer: identity.issuer, date: day(identity.expires) }) : t('until {date}', { date: day(identity.expires) })}</span>
                    </span>
                    <button type="button" className="ghost" disabled={busy} onClick={() => useFromKeychain(identity.id)}>
                      {t('Use')}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <button type="button" className="ghost" onClick={() => file.current?.click()}>
            {t('Add certificate…')}
          </button>
        </>
      )}
      <input
        ref={file}
        type="file"
        accept=".p12,.pfx,application/x-pkcs12"
        hidden
        aria-label={t('Certificate file')}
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
