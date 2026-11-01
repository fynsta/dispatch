import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { Note } from '../components/Note'

/** Puts a message's one-time code on the clipboard; whether it went. */
export function copyCode(code: string) {
  return navigator.clipboard?.writeText(code).then(
    () => true,
    () => false,
  ) ?? Promise.resolve(false)
}

/** The one-time code a message brings (see server/mail/codes.ts), a character to a box, with Copy code. */
export function CodeCard({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => setCopied(false), [code])
  return (
    <Note
      className="code"
      tone="accent"
      icon={<KeyRound size={18} />}
      label={t('Code')}
      title={
        <span className="code-chars" aria-label={code.split('').join(' ')}>
          {code.split('').map((c, i) => (
            <span key={i} aria-hidden="true">
              {c}
            </span>
          ))}
        </span>
      }
      actions={
        <button className="ghost" onClick={() => void copyCode(code).then(setCopied)}>
          {copied ? t('Copied') : t('Copy code')}
        </button>
      }
      role="note"
      name={t('Code {code}', { code })}
    />
  )
}
