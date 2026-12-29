import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api'
import { readFile } from '../files'
import { useFilePicker } from '../useFilePicker'
import { useCalled } from '../useCalled'
import { useWork } from '../useWork'
import { useSettingsUndo } from './undoing'
import { t } from '../i18n'
import { dayText } from '../times'
import { shown } from '../keys'
import { mac } from '../platform'
import { Confirm } from '../components/Confirm'
import { FilePassword, SigningKey } from './SigningKey'
import type { Account, Certificate, KeychainIdentity } from '../../../server/api/accounts.ts'

function validity({ issuer, expires }: { issuer?: string | null; expires: string }) {
  const date = dayText(new Date(expires), new Date(), { inSentence: true })
  if (new Date(expires) < new Date()) return issuer ? t('from {issuer}, expired {date}', { issuer, date }) : t('expired {date}', { date })
  return issuer ? t('from {issuer}, until {date}', { issuer, date }) : t('until {date}', { date })
}

export function CertificateSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [certificate, setCertificate] = useState<Certificate | null | undefined>(undefined)
  const [chosen, setChosen] = useState<File | null>(null)
  const [removing, setRemoving] = useState(false)
  const { undoable, cannotUndo } = useSettingsUndo()
  const { busy, error, setError, run } = useWork()
  const [identities, setIdentities] = useState<KeychainIdentity[]>([])
  const picker = useFilePicker(([picked]) => (setChosen(picked), setError(null)), { accept: '.p12,.pfx,application/x-pkcs12', label: t('Certificate file') })

  const hasNone = certificate === null
  useCalled(
    'GET /api/keychain/identities',
    mac && hasNone ? [] : null,
    [account.email, hasNone],
    (found) => setIdentities([...found.identities].sort((a, b) => Number(b.addresses.includes(account.email)) - Number(a.addresses.includes(account.email)))),
    { failed: () => setIdentities([]) },
  )
  useCalled('GET /api/accounts/:id/smime', [{ id: account.id }], [account.id], (c) => setCertificate(c?.addresses ? c : null), { failed: (e) => setError(e.message) })

  const add = (picked: File, password: string) =>
    run(async () => {
      const { content } = await readFile(picked)
      setCertificate(await cannotUndo(call('POST /api/accounts/:id/smime', { id: account.id }, { file: content, password })))
      setChosen(null)
      onChanged?.()
    })

  const useFromKeychain = (id: string) =>
    run(async () => {
      setCertificate(await cannotUndo(call('POST /api/accounts/:id/smime', { id: account.id }, { keychain: id })))
      onChanged?.()
    })

  const sign = async (on: boolean) => (setCertificate(await call('PATCH /api/accounts/:id/smime', { id: account.id }, { sign: on })), onChanged?.())
  const setSigning = (on: boolean) => run(() => undoable(sign(on), () => sign(!on)))
  const remove = () => run(async () => (await cannotUndo(call('DELETE /api/accounts/:id/smime', { id: account.id })), setCertificate(null), onChanged?.()))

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
          <button type="button" className="ghost" disabled={busy} onClick={() => setRemoving(true)}>
            {t('Remove certificate')}
          </button>
          {removing && (
            <Confirm
              title={t('Remove this certificate?')}
              detail={t('Mail encrypted to this certificate won’t open any more, unless another app has it too.')}
              confirm={t('Remove certificate')}
              cancel={t('Keep')}
              danger
              onConfirm={remove}
              onClose={() => setRemoving(false)}
            />
          )}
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
          <button type="button" className="ghost" onClick={picker.open}>
            {t('Add certificate…')}
          </button>
        </>
      )}
      {picker.input}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}
