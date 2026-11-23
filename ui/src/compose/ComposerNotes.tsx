import { FileLock } from 'lucide-react'
import { browse } from '../browser'
import { t, tn, tx } from '../i18n'
import type { useClosedLinks } from './useClosedLinks'
import type { useGroupExposure } from './useGroupExposure'
import type { useMessageSecurity } from './useMessageSecurity'
import type { Draft } from '../../../server/api/compose.js'

type Props = {
  draft: Draft
  links: ReturnType<typeof useClosedLinks>
  exposure: ReturnType<typeof useGroupExposure>
  security: ReturnType<typeof useMessageSecurity>
  /** Whether the organisation allows links for its own people alone. */
  inside: boolean
  error: string
}

/** What the composer notices while the message is written: documents recipients can't open, a group's addresses shown, why it can't be encrypted, its password. */
export function ComposerNotes({ draft, links: { closed, closedText }, exposure: { exposed, moveToBcc, setExposureSettled }, security, inside, error }: Props) {
  const { own, fromAddress, canSign, encrypting, unencryptable, lookForKeys, toggleProtect, protecting, copyPassword, copied, looked } = security
  return (
    <>
      {closed.length > 0 && (
        <div className="note unencryptable closed-documents">
          {closed.map((c) => (
            <span key={c.link}>
              {closedText(c)}{' '}
              <button className="link" onClick={() => browse(c.link)}>
                {c.people ? t('Open it to share it') : t('Open it')}
              </button>
            </span>
          ))}
        </div>
      )}
      {exposed && (
        <div className="note unencryptable exposed">
          {tn(exposed.addresses.size, '{n} person from {group} will see the others’ addresses.', '{n} people from {group} will see each other’s addresses.', { group: exposed.group.name })}
          <button className="link" onClick={moveToBcc}>
            {t('Move to Bcc')}
          </button>
          <button className="link" onClick={() => setExposureSettled(true)}>
            {t('Leave them')}
          </button>
        </div>
      )}
      {inside && <div className="note unencryptable">{t('Your organisation allows no links for anyone, so only its people can open them.')}</div>}
      {error && <div className="error">{error}</div>}
      {encrypting && unencryptable && !error && (
        <div className="note unencryptable">
          {unencryptable.problem}
          {own?.pgp && (
            <button className="link" onClick={lookForKeys}>
              {t('Look for their keys')}
            </button>
          )}
          <button className="link" onClick={toggleProtect}>
            {t('Protect it with a password instead')}
          </button>
        </div>
      )}
      {draft.encrypt && !canSign && (
        <div className="note unencryptable">
          {t('It won’t be encrypted: there is no certificate or key for {address}, so what it quotes goes out readable.', { address: fromAddress })}
        </div>
      )}
      {protecting && (
        <div className="protected">
          <FileLock size={15} />
          <div>
            <p>
              {tx('Its text and files go in files that open with {password}', { password: <strong className="password">{draft.protect!.password}</strong> })}
              <button className="link" onClick={copyPassword}>
                {copied ? t('Copied') : t('Copy')}
              </button>
            </p>
            <p className="muted small">{t('Send the password another way, by text or call. Dispatch doesn’t keep it; your copy in Sent needs it too.')}</p>
          </div>
        </div>
      )}
      {encrypting && looked === 'looking' && <div className="note unencryptable">{t('Looking for their keys…')}</div>}
    </>
  )
}
