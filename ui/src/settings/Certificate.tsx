import { ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { call } from '../api'
import { readFile } from '../files'
import { useCalled } from '../useCalled'
import { useWork } from '../useWork'
import { t } from '../i18n'
import { dayText } from '../times'
import { shown } from '../keys'
import { mac } from '../platform'
import { FilePassword, SigningKey } from './SigningKey'
import type { Account, Certificate, KeychainIdentity } from '../../../server/api/accounts.js'

/** Who gave a certificate and how long it holds: "from Sectigo, until Wed, 3 Mar 2027". */
function validity({ issuer, expires }: { issuer?: string | null; expires: string }) {
  const date = dayText(new Date(expires), new Date(), { inSentence: true })
  if (new Date(expires) < new Date()) return issuer ? t('from {issuer}, expired {date}', { issuer, date }) : t('expired {date}', { date })
  return issuer ? t('from {issuer}, until {date}', { issuer, date }) : t('until {date}', { date })
}

/**
 * Settings for the account's S/MIME certificate: shows it and whether new mail is signed, or adds one (on a Mac from
 * the Keychain, where the key stays; otherwise from a .p12 file with its password). `onChanged` runs after a
 * certificate is added or removed, so the composer can update.
 */
export function CertificateSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [certificate, setCertificate] = useState<Certificate | null | undefined>(undefined)
  const [chosen, setChosen] = useState<File | null>(null)
  const { busy, error, setError, run } = useWork()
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

  const add = (picked: File, password: string) =>
    run(async () => {
      const { content } = await readFile(picked)
      setCertificate(await call('POST /api/accounts/:id/smime', { id: account.id }, { file: content, password }))
      setChosen(null)
      onChanged?.()
    })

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
          <SigningKey
            account={account}
            icon={<ShieldCheck size={15} />}
            owner={certificate}
            about={<span className="muted small"> {validity(certificate)}</span>}
            sign={certificate.sign}
            busy={busy}
            onSign={setSigning}
          />
          <p className="muted small hint">{shown(t('⇧⌘S in the composer switches it for a message.'))}</p>
          <button type="button" className="ghost" disabled={busy} onClick={remove}>
            {t('Remove certificate')}
          </button>
        </>
      ) : chosen ? (
        <FilePassword label={t('Password for {file}', { file: chosen.name })} add={t('Add certificate')} busy={busy} onAdd={(password) => add(chosen, password)} onCancel={() => (setChosen(null), setError(''))} />
      ) : (
        <>
          <p className="muted small hint">{t('Usually a .p12 file from your school or company.')}</p>
          {identities.length > 0 && (
            <>
              <p className="muted small hint">{t('Or one from your Keychain:')}</p>
              <ul className="keychain-identities">
                {identities.map((identity) => (
                  <li key={identity.id}>
                    <ShieldCheck size={15} />
                    <span>
                      {identity.name ?? identity.addresses[0]}
                      <span className="muted small block">
                        {identity.addresses.join(', ')} · {validity(identity)}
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
