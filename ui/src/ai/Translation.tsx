import { Languages } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { apiStream, call } from '../api'
import { languageName, readingLanguage, t } from '../i18n'
import { Strip } from '../components/Strip'
import { canTranslate, sameLanguage, translatorOf, type Translator } from '../../../server/translation/translators.ts'
import type { Settings } from '../../../server/api/settings.js'
import type { StreamPart } from '../../../server/api/ai.js'
import type { Summary } from '../../../server/api/mail.js'

// In-memory cache keyed by message, language and translator, so showing a translation again makes no request.
const translations = new Map<string, string>()

/** The translator Settings picks, and whether it can translate mail in a language (unknown when left out) into the reading language. */
export type Translatable = { by: Translator; translates: (from?: string) => boolean }

export function translatableOf(settings: Settings): Translatable {
  const here = { apple: settings.appleTranslates ?? [], ai: settings.ai?.ready === true }
  return { by: translatorOf(settings.translator, here), translates: (from) => canTranslate(settings.translator, here, readingLanguage(), from) }
}

/** A message's translation: whether it is shown, and what turns it on and off. */
export type Translating = Translatable & {
  shown: boolean
  onOriginal: () => void
  onTranslate: () => void
  /** The languages whose mail isn't offered translated. */
  untranslated: string[]
  onUntranslated: (language: string) => void
}

/** Offers to translate a message written in `language` when it can be, and is neither the reading language nor one turned off. */
export function TranslateOffer({ language, translating }: { language?: string; translating: Translating }) {
  const { onTranslate, untranslated, onUntranslated } = translating
  if (!language || !translating.translates(language) || sameLanguage(language, readingLanguage()) || untranslated.some((one) => sameLanguage(one, language))) return null
  const name = languageName(language)
  return (
    <Strip
      className="translate-offer"
      icon={<Languages size={15} />}
      actions={
        <>
          <button className="link" onClick={onTranslate}>
            {t('Translate')}
          </button>
          <button className="link" title={t('Don’t offer to translate {language} again', { language: name })} onClick={() => onUntranslated(language)}>
            {t('Never for {language}', { language: name })}
          </button>
        </>
      }
    >
      <span>{t('Written in {language}', { language: name })}</span>
    </Strip>
  )
}

/**
 * ⌘K → Translate this message: replaces the message body (without quoted text) with its translation into the reading
 * language, under a Show original link. `children` renders the translated text.
 */
export function Translation({ summary, from, by, onOriginal, children }: { summary: Summary; from?: string; by: Translator; onOriginal: () => void; children: (text: string) => ReactNode }) {
  const language = readingLanguage()
  const kept = `${summary.id}\n${language}\n${by}`
  const [text, setText] = useState(translations.get(kept) ?? '')
  const [running, setRunning] = useState(!translations.has(kept))
  const [error, setError] = useState<{ message: string; download?: string } | null>(null)
  // Counts Try again, which asks once more.
  const [attempt, setAttempt] = useState(0)
  // The language Apple's prompt is downloading, until it is there.
  const [downloading, setDownloading] = useState<string | null>(null)

  /** Asks Apple to download `tag`, and translates once it is there; cancelled, the strip stays as it was. */
  function download(tag: string) {
    const was = error
    setError(null)
    setDownloading(tag)
    call('POST /api/translate/download', { from: tag, to: language })
      .then(({ installed }) => (installed ? setAttempt((n) => n + 1) : setError(was)))
      .catch((e: Error) => setError({ message: e.message }))
      .finally(() => setDownloading(null))
  }

  useEffect(() => {
    if (translations.has(kept)) return
    const stop = new AbortController()
    let whole = ''
    setRunning(true)
    setError(null)
    apiStream('POST /api/translate', { item: summary, subject: summary.subject, language, from }, stop.signal, (part) => setText((whole += part)))
      .then(() => (setRunning(false), stop.signal.aborted || translations.set(kept, whole)))
      .catch((e: Error & { part?: StreamPart }) => stop.signal.aborted || (setRunning(false), setError({ message: e.message, download: e.part?.download })))
    return () => stop.abort()
  }, [kept, attempt])

  return (
    <>
      <Strip
        className={error ? 'translation-note failed' : 'translation-note'}
        icon={<Languages size={15} />}
        busy={running || Boolean(downloading)}
        actions={
          <>
            {error?.download && (
              <button className="link" onClick={() => download(error.download as string)}>
                {t('Download {language}', { language: languageName(error.download) })}
              </button>
            )}
            {error && (
              <button className="link" onClick={() => setAttempt((n) => n + 1)}>
                {t('Try again')}
              </button>
            )}
            <button className="link" onClick={onOriginal}>
              {t('Show original')}
            </button>
          </>
        }
      >
        <span>{downloading ? t('Downloading {language}…', { language: languageName(downloading) }) : (error?.message ?? progress(running, from, language))}</span>
      </Strip>
      {!error && text && <div className="plain translation">{children(text)}</div>}
    </>
  )
}

/** What the translation's strip says: from the message's language when it is known, else into the reading language. */
function progress(running: boolean, from: string | undefined, into: string) {
  if (from) return running ? t('Translating from {language}…', { language: languageName(from) }) : t('Translated from {language}', { language: languageName(from) })
  return running ? t('Translating into {language}…', { language: languageName(into) }) : t('Translated into {language}', { language: languageName(into) })
}
