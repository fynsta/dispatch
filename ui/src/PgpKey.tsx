import { KeyRound } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Account, type PgpKey } from './api'
import { language, locale, t } from './i18n'

// In English as the British write it, 3 November 2026; otherwise as the language shown does.
const day = (iso: string) => new Date(iso).toLocaleDateString(language() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'long', year: 'numeric' })
const either = (addresses: string[]) => new Intl.ListFormat(locale(), { type: 'disjunction' }).format(addresses)

/** A fingerprint as apps show it, in groups of four, so two can be compared by eye. */
export const grouped = (fingerprint: string) => fingerprint.match(/.{1,4}/g)?.join(' ') ?? fingerprint

/**
 * The account's PGP key, which signs its mail and opens mail encrypted to it: what it is, whether new mail is signed with
 * it, and its public key to give people; or making one for the account's address, or bringing one from another app with
 * its passphrase. Removing it asks first, as mail encrypted to a key made here opens with no other.
 * `onChanged` once there is one, or none, so the composer knows.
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

  useEffect(() => {
    api<PgpKey | null>(`accounts/${account.id}/pgp`)
      .then((k) => setKey(k?.fingerprint ? k : null))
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

  const added = (k: PgpKey) => (setKey(k), setChosen(null), setPassphrase(''), onChanged?.())
  const make = () => run(async () => added(await api<PgpKey>(`accounts/${account.id}/pgp`, { generate: true })))
  const bring = (e: FormEvent) => {
    e.preventDefault()
    if (chosen) run(async () => added(await api<PgpKey>(`accounts/${account.id}/pgp`, { key: chosen.text, passphrase })))
  }
  const setSigning = (sign: boolean) => run(async () => (setKey(await api<PgpKey>(`accounts/${account.id}/pgp`, { sign }, 'PATCH')), onChanged?.()))
  const remove = () => run(async () => (await api(`accounts/${account.id}/pgp`, undefined, 'DELETE'), setKey(null), setRemoving(false), onChanged?.()))
  const copy = () =>
    run(async () => {
      const { key: armored } = await api<{ key: string | null }>(`accounts/${account.id}/pgp/public`)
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
          <label className="check">
            <input type="checkbox" checked={key.sign} disabled={busy} onChange={(e) => setSigning(e.target.checked)} />
            <span>{t('Sign new mail with it')}</span>
          </label>
          <p className="muted small hint">
            {t('Mail from this account carries the public key, so people whose apps read it can encrypt their answers. Mail encrypted to it opens in Dispatch.')}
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
          <p className="muted small hint">{t('A PGP key signs your mail and opens mail encrypted to you. Make one here, or bring the secret key another app exports.')}</p>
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
