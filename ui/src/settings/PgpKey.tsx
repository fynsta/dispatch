import { KeyRound } from 'lucide-react'
import { useRef, useState } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { useWork } from '../useWork'
import { t } from '../i18n'
import { dayText } from '../times'
import { useCopied } from '../clipboard'
import { FilePassword, SigningKey } from './SigningKey'
import type { Account, PgpKey } from '../../../server/api/accounts.js'

const dayOn = (iso: string) => dayText(new Date(iso), new Date(), { inSentence: true })

/** Splits a fingerprint into groups of four so two can be compared by eye. */
const grouped = (fingerprint: string) => fingerprint.match(/.{1,4}/g)?.join(' ') ?? fingerprint

/**
 * Settings for the account's PGP key: shows it, whether new mail is signed and its public key, or creates one for the
 * account's address or imports one with its passphrase. Removing asks first, because mail encrypted to a key made here
 * opens with no other. `onChanged` runs after a key is added or removed, so the composer can update.
 */
export function PgpSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [key, setKey] = useState<PgpKey | null | undefined>(undefined)
  const [chosen, setChosen] = useState<{ name: string; text: string } | null>(null)
  const [removing, setRemoving] = useState(false)
  const { copied, copy } = useCopied()
  const { busy, error, setError, run } = useWork()
  const file = useRef<HTMLInputElement>(null)

  useCalled('GET /api/accounts/:id/pgp', [{ id: account.id }], [account.id], (k) => setKey(k?.fingerprint ? k : null), { failed: (e) => setError(e.message) })

  const added = (k: PgpKey) => (setKey(k), setChosen(null), onChanged?.())
  const make = () => run(async () => added(await call('POST /api/accounts/:id/pgp', { id: account.id }, { generate: true })))
  const setSigning = (sign: boolean) => run(async () => (setKey(await call('PATCH /api/accounts/:id/pgp', { id: account.id }, { sign })), onChanged?.()))
  const remove = () => run(async () => (await call('DELETE /api/accounts/:id/pgp', { id: account.id }), setKey(null), setRemoving(false), onChanged?.()))
  const copyPublicKey = () =>
    run(async () => {
      const { key: armored } = await call('GET /api/accounts/:id/pgp/public', { id: account.id })
      if (armored) await copy(armored)
    })

  if (key === undefined && !error) return <span className="spinner" />
  return (
    <div className="certificate">
      {key ? (
        <>
          <SigningKey
            account={account}
            icon={<KeyRound size={15} />}
            owner={key}
            about={
              <>
                <span className="muted small">
                  {' '}
                  {!key.expires
                    ? t('made {date}', { date: dayOn(key.created) })
                    : new Date(key.expires) < new Date()
                      ? t('made {date}, expired {until}', { date: dayOn(key.created), until: dayOn(key.expires) })
                      : t('made {date}, until {until}', { date: dayOn(key.created), until: dayOn(key.expires) })}
                </span>
                <span className="fingerprint muted small" title={t('Its fingerprint, to compare with what its owner sees')}>
                  {grouped(key.fingerprint)}
                </span>
              </>
            }
            sign={key.sign}
            busy={busy}
            onSign={setSigning}
          />
          {removing ? (
            <div className="ask">
              <span>{t('Mail encrypted to this key won’t open any more, unless another app has it too.')}</span>
              <button type="button" className="ghost danger" disabled={busy} onClick={remove}>
                {t('Remove key')}
              </button>
              <button type="button" className="ghost" onClick={() => setRemoving(false)}>
                {t('Keep it')}
              </button>
            </div>
          ) : (
            <div className="mailbox-buttons">
              <button type="button" className="ghost" disabled={busy} onClick={copyPublicKey}>
                {copied ? t('Copied') : t('Copy public key')}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                {t('Remove key…')}
              </button>
            </div>
          )}
        </>
      ) : chosen ? (
        <FilePassword
          label={t('Passphrase for {file}, if it has one', { file: chosen.name })}
          add={t('Add key')}
          busy={busy}
          onAdd={(passphrase) => run(async () => added(await call('POST /api/accounts/:id/pgp', { id: account.id }, { key: chosen.text, passphrase })))}
          onCancel={() => (setChosen(null), setError(''))}
        />
      ) : (
        <>
          <div className="mailbox-buttons">
            <button type="button" className="ghost" disabled={busy} onClick={make}>
              {t('Make a key')}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => file.current?.click()}>
              {t('Add key…')}
            </button>
          </div>
        </>
      )}
      <input
        ref={file}
        type="file"
        accept=".asc,.gpg,.key,.txt,application/pgp-keys"
        hidden
        aria-label={t('Key file')}
        onChange={async (e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) (setChosen({ name: picked.name, text: await picked.text() }), setError(''))
        }}
      />
      {busy && !key && <span className="spinner" />}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}
