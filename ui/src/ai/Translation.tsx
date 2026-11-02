import { Languages } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { apiStream, type Summary } from '../api'
import { languageName, readingLanguage, t } from '../i18n'
import { Strip } from '../components/Strip'

// In-memory cache keyed by message and language, so showing a translation again makes no request.
const translations = new Map<string, string>()

/**
 * ⌘K → Translate this message: replaces the message body (without quoted text) with its translation into the reading
 * language, under a Show original link. `children` renders the translated text.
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
      <Strip
        className="translation-note"
        icon={<Languages size={15} />}
        busy={running}
        actions={
          <button className="link" onClick={onOriginal}>
            {t('Show original')}
          </button>
        }
      >
        <span>{running ? t('Translating into {language}…', { language: languageName(language) }) : t('Translated into {language}', { language: languageName(language) })}</span>
      </Strip>
      {error ? <div className="error">{error}</div> : text && <div className="plain translation">{children(text)}</div>}
    </>
  )
}
