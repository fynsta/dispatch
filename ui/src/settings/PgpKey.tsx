import { KeyRound } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { language, locale, t } from '../i18n'
import { Switch } from '../components/Controls'
import type { Account, PgpKey } from '../../../server/api/accounts.js'

// English uses the en-GB format ("3 November 2026"); other languages use their own locale.
const day = (iso: string) => new Date(iso).toLocaleDateString(language() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'long', year: 'numeric' })
const either = (addresses: string[]) => new Intl.ListFormat(locale(), { type: 'disjunction' }).format(addresses)

/** Splits a fingerprint into groups of four so two can be compared by eye. */
export const grouped = (fingerprint: string) => fingerprint.match(/.{1,4}/g)?.join(' ') ?? fingerprint

/**
 * Settings for the account's PGP key: shows it, whether new mail is signed and its public key, or creates one for the
 * account's address or imports one with its passphrase. Removing asks first, because mail encrypted to a key made here
 * opens with no other. `onChanged` runs after a key is added or removed, so the composer can update.
 */
export function PgpSettings({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const [key, setKey] = useState<PgpKey | null | undefined>(undefined)
  const [chosen, setChosen] = useState<{ name: string; text: string } | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [removing, setRemoving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  useCalled('GET /api/accounts/:id/pgp', [{ id: account.id }], [account.id], (k) => setKey(k?.fingerprint ? k : null), { failed: (e) => setError(e.message) })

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

  const added = (k: PgpKey) => (setKey(k), setChosen(null), setPassphrase(''), onChanged?.())
  const make = () => run(async () => added(await call('POST /api/accounts/:id/pgp', { id: account.id }, { generate: true })))
  const bring = (e: FormEvent) => {
    e.preventDefault()
    if (chosen) run(async () => added(await call('POST /api/accounts/:id/pgp', { id: account.id }, { key: chosen.text, passphrase })))
  }
  const setSigning = (sign: boolean) => run(async () => (setKey(await call('PATCH /api/accounts/:id/pgp', { id: account.id }, { sign })), onChanged?.()))
  const remove = () => run(async () => (await call('DELETE /api/accounts/:id/pgp', { id: account.id }), setKey(null), setRemoving(false), onChanged?.()))
  const copy = () =>
    run(async () => {
      const { key: armored } = await call('GET /api/accounts/:id/pgp/public', { id: account.id })
      if (armored) await navigator.clipboard.writeText(armored)
      setCopied(true)
    })

  if (key === undefined && !error) return <span className="spinner" />
  return (
    <div className="certificate">
      {key ? (
        <>
          <p className="certificate-what">
            <KeyRound size={15} />
            <span>
              {key.name ?? key.addresses[0]} · {key.addresses.join(', ')}
              <span className="muted small">
                {' '}
                {!key.expires
                  ? t('made {date}', { date: day(key.created) })
                  : new Date(key.expires) < new Date()
                    ? t('made {date}, expired {until}', { date: day(key.created), until: day(key.expires) })
                    : t('made {date}, until {until}', { date: day(key.created), until: day(key.expires) })}
              </span>
              <span className="fingerprint muted small" title={t('Its fingerprint, to compare with what its owner sees')}>
                {grouped(key.fingerprint)}
              </span>
            </span>
          </p>
          {!key.addresses.includes(account.email) && (
            <p className="muted small hint">
              {t('It isn’t for {email}, so only mail from {addresses} can be signed with it.', { email: account.email, addresses: either(key.addresses) })}
            </p>
          )}
          <Switch label={t('Sign new mail with it')} checked={key.sign} disabled={busy} onChange={setSigning} />
          <p className="muted small hint">
            {t('Mail from this account carries the public key, so others can encrypt their answers. Mail encrypted to it opens in Dispatch.')}
          </p>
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
              <button type="button" className="ghost" disabled={busy} onClick={copy}>
                {copied ? t('Copied') : t('Copy public key')}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                {t('Remove key…')}
              </button>
            </div>
          )}
        </>
      ) : chosen ? (
        <form onSubmit={bring}>
          <label className="stacked">
            <span>{t('Passphrase for {file}, if it has one', { file: chosen.name })}</span>
            <input type="password" autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </label>
          <div className="mailbox-buttons">
            <button type="submit" className="primary" disabled={busy}>
              {t('Add key')}
            </button>
            <button type="button" className="ghost" onClick={() => (setChosen(null), setPassphrase(''), setError(''))}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="muted small hint">{t('A PGP key signs your mail and opens mail encrypted to you. Make one here, or bring your secret key from another app.')}</p>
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
