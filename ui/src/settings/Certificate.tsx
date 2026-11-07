import { ShieldCheck } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { language, locale, t } from '../i18n'
import { shown } from '../keys'
import { mac } from '../platform'
import { Switch } from '../components/Controls'
import type { Account, Certificate, KeychainIdentity } from '../../../server/api/accounts.js'
import { phrase } from '../../../server/text/i18n.ts'

// English uses the en-GB format ("3 November 2026"); other languages use their own locale.
const day = (iso: string) => new Date(iso).toLocaleDateString(language() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'long', year: 'numeric' })
const either = (addresses: string[]) => new Intl.ListFormat(locale(), { type: 'disjunction' }).format(addresses)

/**
 * Settings for the account's S/MIME certificate: shows it and whether new mail is signed, or adds one (on a Mac from
 * the Keychain, where the key stays; otherwise from a .p12 file with its password). `onChanged` runs after a
 * certificate is added or removed, so the composer can update.
 */
export function CertificateSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [certificate, setCertificate] = useState<Certificate | null | undefined>(undefined)
  const [chosen, setChosen] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [identities, setIdentities] = useState<KeychainIdentity[]>([])
  const file = useRef<HTMLInputElement>(null)

  // While there is no certificate, a Mac lists the Keychain's identities, those matching this address first.
  const hasNone = certificate === null
  useCalled(
    'GET /api/keychain/identities',
    mac && hasNone ? [] : null,
    [account.email, hasNone],
    (found) => setIdentities([...(found?.identities ?? [])].sort((a, b) => Number(b.addresses.includes(account.email)) - Number(a.addresses.includes(account.email)))),
    { failed: () => setIdentities([]) },
  )
  useCalled('GET /api/accounts/:id/smime', [{ id: account.id }], [account.id], (c) => setCertificate(c?.addresses ? c : null), { failed: (e) => setError(e.message) })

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
      setCertificate(await call('POST /api/accounts/:id/smime', { id: account.id }, { file: content, password }))
      setChosen(null)
      setPassword('')
      onChanged?.()
    })
  }

  const useFromKeychain = (id: string) =>
    run(async () => {
      setCertificate(await call('POST /api/accounts/:id/smime', { id: account.id }, { keychain: id }))
      onChanged?.()
    })

  const setSigning = (sign: boolean) => run(async () => (setCertificate(await call('PATCH /api/accounts/:id/smime', { id: account.id }, { sign })), onChanged?.()))
  const remove = () => run(async () => (await call('DELETE /api/accounts/:id/smime', { id: account.id }), setCertificate(null), onChanged?.()))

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
          <Switch label={t('Sign new mail with it')} checked={certificate.sign} disabled={busy} onChange={setSigning} />
          <p className="muted small hint">
            {shown(t('Sign each message or not with ⇧⌘S in the composer. Encrypted mail opens in Dispatch.'))}
            {certificate.keychain && ` ${t('Its key stays in your Keychain; macOS asks once whether Dispatch may use it.')}`}
          </p>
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
                ? phrase('A certificate signs your mail and opens mail encrypted to you. Your school or company may give you one; Keychain Access exports it as a .p12 file.')
                : phrase('A certificate signs your mail and opens mail encrypted to you. Your school or company may give you one, as a .p12 file.'),
            )}
          </p>
          {identities.length > 0 && (
            <>
              <p className="muted small hint">{t('Or use one from your Keychain, where Mail finds them too:')}</p>
              <ul className="keychain-identities">
                {identities.map((identity) => (
                  <li key={identity.id}>
                    <ShieldCheck size={15} />
                    <span>
                      {identity.name ?? identity.addresses[0]}
                      <span className="muted small block">
                        {identity.addresses.join(', ')} · {identity.issuer ? t('from {issuer}, until {date}', { issuer: identity.issuer, date: day(identity.expires) }) : t('until {date}', { date: day(identity.expires) })}
                      </span>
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
