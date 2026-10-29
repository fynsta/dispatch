import { Languages } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { apiStream, type Summary } from '../api'
import { languageName, readingLanguage, t } from '../i18n'

// Translations made while Dispatch is open, by message and language, so showing one again asks nothing.
const translations = new Map<string, string>()

/**
 * ⌘K → Translate this message: its text, without what it quotes, in the language the user reads, in place of the message
 * as it came, with Show original above it. `children` shows the text, as the message's own plain text shows.
 */
export function Translation({ summary, onOriginal, children }: { summary: Summary; onOriginal: () => void; children: (text: string) => ReactNode }) {
  const language = readingLanguage()
  const kept = `${summary.id}\n${language}`
  const [text, setText] = useState(translations.get(kept) ?? '')
  const [running, setRunning] = useState(!translations.has(kept))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (translations.has(kept)) return
    const stop = new AbortController()
    let whole = ''
    apiStream('POST /api/ai/translate', { item: summary, subject: summary.subject, language }, stop.signal, (part) => setText((whole += part)))
      .then(() => (setRunning(false), stop.signal.aborted || translations.set(kept, whole)))
      .catch((e) => stop.signal.aborted || (setRunning(false), setError((e as Error).message)))
    return () => stop.abort()
  }, [kept])

  return (
    <>
      <div className="translation-note" role="note" aria-busy={running || undefined}>
        <Languages size={15} />
        <span>{running ? t('Translating into {language}…', { language: languageName(language) }) : t('Translated into {language}', { language: languageName(language) })}</span>
        <span className="spacer" />
        <button className="link" onClick={onOriginal}>
          {t('Show original')}
        </button>
      </div>
      {error ? <div className="error">{error}</div> : text && <div className="plain translation">{children(text)}</div>}
    </>
  )
}
