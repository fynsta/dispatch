import { KeyRound } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api'
import { useFilePicker } from '../useFilePicker'
import { useCalled } from '../useCalled'
import { useWork } from '../useWork'
import { useSettingsUndo } from './undoing'
import { t } from '../i18n'
import { dayText } from '../times'
import { useCopied } from '../clipboard'
import { Confirm } from '../components/Confirm'
import { FilePassword, SigningKey } from './SigningKey'
import type { Account, PgpKey } from '../../../server/api/accounts.ts'

const dayOn = (iso: string) => dayText(new Date(iso), new Date(), { inSentence: true })

const grouped = (fingerprint: string) => fingerprint.match(/.{1,4}/g)?.join(' ') ?? fingerprint

export function PgpSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [key, setKey] = useState<PgpKey | null | undefined>(undefined)
  const [chosen, setChosen] = useState<{ name: string; text: string } | null>(null)
  const [removing, setRemoving] = useState(false)
  const { copied, copy } = useCopied()
  const { undoable, cannotUndo } = useSettingsUndo()
  const { busy, error, setError, run } = useWork()
  const picker = useFilePicker(async ([picked]) => (setChosen({ name: picked.name, text: await picked.text() }), setError(null)), {
    accept: '.asc,.gpg,.key,.txt,application/pgp-keys',
    label: t('Key file'),
  })

  useCalled('GET /api/accounts/:id/pgp', [{ id: account.id }], [account.id], (k) => setKey(k?.fingerprint ? k : null), { failed: (e) => setError(e.message) })

  const added = (k: PgpKey) => (setKey(k), setChosen(null), onChanged?.())
  const make = () => run(async () => added(await cannotUndo(call('POST /api/accounts/:id/pgp', { id: account.id }, { generate: true }))))
  const sign = async (on: boolean) => (setKey(await call('PATCH /api/accounts/:id/pgp', { id: account.id }, { sign: on })), onChanged?.())
  const setSigning = (on: boolean) => run(() => undoable(sign(on), () => sign(!on)))
  const remove = () => run(async () => (await cannotUndo(call('DELETE /api/accounts/:id/pgp', { id: account.id })), setKey(null), onChanged?.()))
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
          <div className="settings-buttons">
            <button type="button" className="ghost" disabled={busy} onClick={copyPublicKey}>
              {copied ? t('Copied') : t('Copy public key')}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setRemoving(true)}>
              {t('Remove key…')}
            </button>
          </div>
          {removing && (
            <Confirm
              title={t('Remove this key?')}
              detail={t('Mail encrypted to this key won’t open any more, unless another app has it too.')}
              confirm={t('Remove key')}
              cancel={t('Keep')}
              danger
              onConfirm={remove}
              onClose={() => setRemoving(false)}
            />
          )}
        </>
      ) : chosen ? (
        <FilePassword
          label={t('Passphrase for {file}, if it has one', { file: chosen.name })}
          add={t('Add key')}
          busy={busy}
          onAdd={(passphrase) => run(async () => added(await cannotUndo(call('POST /api/accounts/:id/pgp', { id: account.id }, { key: chosen.text, passphrase }))))}
          onCancel={() => (setChosen(null), setError(''))}
        />
      ) : (
        <>
          <div className="settings-buttons">
            <button type="button" className="ghost" disabled={busy} onClick={make}>
              {t('Make a key')}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={picker.open}>
              {t('Add key…')}
            </button>
          </div>
        </>
      )}
      {picker.input}
      {busy && !key && <span className="spinner" />}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}
