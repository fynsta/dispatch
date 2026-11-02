import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { Note } from '../components/Note'

/** Copies the code to the clipboard; resolves to whether that worked. */
export function copyCode(code: string) {
  return navigator.clipboard?.writeText(code).then(
    () => true,
    () => false,
  ) ?? Promise.resolve(false)
}

/** A message's one-time code (see server/mail/codes.ts), one character per box, with a Copy code button. */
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
