import { KeyRound } from 'lucide-react'
import { t } from '../i18n'
import { Note } from '../components/Note'
import { useCopied } from '../clipboard'

/** A message's one-time code (see server/mail/codes.ts), one character per box, with a Copy code button. */
export function CodeCard({ code }: { code: string }) {
  const { copied, copy } = useCopied(code)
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
        <button className="ghost" onClick={() => void copy(code)}>
          {copied ? t('Copied') : t('Copy code')}
        </button>
      }
      role="note"
      name={t('Code {code}', { code })}
    />
  )
}
