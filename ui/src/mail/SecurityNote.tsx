import { Lock, ShieldAlert } from 'lucide-react'
import { t } from '../i18n'
import type { Security } from '../../../server/api/mail.ts'

export function SecurityNote({ security: { signed, encrypted } }: { security: Security }) {
  const problems = [
    signed && !signed.ok && t('The signature doesn’t hold. {problem}', { problem: signed.problem ?? '' }),
    encrypted && !encrypted.ok && t('This message is encrypted, and Dispatch can’t open it. {problem}', { problem: encrypted.problem ?? '' }),
    encrypted?.ok && encrypted.problem,
  ].filter((p): p is string => Boolean(p))
  return (
    <>
      {problems.length > 0 && (
        <div className="caution" role="note" aria-label={t('Signature and encryption')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        </div>
      )}
      {encrypted?.ok && !encrypted.problem && (
        <div className="secured" role="note" aria-label={t('Signature and encryption')}>
          <span>
            <Lock size={13} /> {t('Encrypted')}
          </span>
        </div>
      )}
    </>
  )
}
