import { Languages } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiStream, call } from '../api'
import { languageName, readingLanguage, t } from '../i18n'
import { Strip } from '../components/Strip'
import { LinkTip } from '../mail/LinkTip'
import { canTranslate, sameLanguage, translatorOf, type Translator } from '../../../server/translation/translators.ts'
import type { Settings } from '../../../server/api/settings.js'
import type { StreamPart } from '../../../server/api/ai.js'

// Keyed by translator, language and the texts, so showing a translation again makes no request.
const remembered = new Map<string, (string | undefined)[]>()

/** The translator Settings picks, and whether it can translate mail in a language (unknown when left out) into the reading language. */
export type Translatable = { by: Translator; translates: (from?: string) => boolean }

export function translatableOf(settings: Settings): Translatable {
  const here = { apple: settings.appleTranslates ?? [], ai: settings.ai?.ready === true }
  return { by: translatorOf(settings.translator, here), translates: (from) => canTranslate(settings.translator, here, readingLanguage(), from) }
}

/** Whether mail in `language` can be shown translated: it is known, can be translated, and isn't the reading language. */
export const foreign = (language: string | undefined, { translates }: Translatable): language is string =>
  Boolean(language) && translates(language) && !sameLanguage(language!, readingLanguage())

/** A message's translation: whether its conversation is shown translated, and what turns that on and off. */
export type Translating = Translatable & {
  shown: boolean
  onOriginal: () => void
  /** Translates the conversation, from the language the message is in. */
  onTranslate: (from?: string) => void
  /** Translates it, and from now on mail in `language` as it opens. */
  onAlways?: (language: string) => void
  /** The languages whose mail isn't offered translated. */
  untranslated: string[]
  onUntranslated: (language: string) => void
}

/** Offers to translate a message written in `language` when it can be, and is neither the reading language nor one turned off. */
export function TranslateOffer({ language, translating }: { language?: string; translating: Translating }) {
  const { onTranslate, onAlways, untranslated, onUntranslated } = translating
  if (!foreign(language, translating) || untranslated.some((one) => sameLanguage(one, language))) return null
  const name = languageName(language)
  return (
    <Strip
      className="translate-offer"
      icon={<Languages size={15} />}
      actions={
        <>
          <button className="link" onClick={() => onTranslate(language)}>
            {t('Translate')}
          </button>
          {onAlways && (
            <button className="link" title={t('Translate {language} mail as it opens', { language: name })} onClick={() => onAlways(language)}>
              {t('Always for {language}', { language: name })}
            </button>
          )}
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

/** A translation of `texts`, the pieces of a message as it shows, into the reading language: each piece's translation by its index as it arrives. */
export type Translated = ReturnType<typeof useTranslated>

/** Translates `texts` of a message of `accountId`'s with `by`, while they are given; null `texts` translates nothing. */
export function useTranslated({ accountId, texts, from, by }: { accountId: string; texts: string[] | null; from?: string; by: Translator }) {
  const language = readingLanguage()
  const kept = texts && `${by}\n${language}\n${from ?? ''}\n${texts.join('\u0000')}`
  const [translations, setTranslations] = useState<(string | undefined)[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<{ message: string; download?: string } | null>(null)
  // Counts Try again, which asks once more.
  const [attempt, setAttempt] = useState(0)
  // The language Apple's prompt is downloading, until it is there.
  const [downloading, setDownloading] = useState<string | null>(null)

  /** Asks Apple to download `tag`, and translates once it is there; cancelled, the note stays as it was. */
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
    setError(null)
    if (!kept || !texts) return void (setTranslations([]), setRunning(false))
    const done = remembered.get(kept)
    if (done) return void (setTranslations(done), setRunning(false))
    const stop = new AbortController()
    const arrived: (string | undefined)[] = []
    setTranslations([])
    setRunning(true)
    apiStream('POST /api/translate', { accountId, texts, language, from }, stop.signal, (text, { index }) => {
      if (index !== undefined) (arrived[index] = text), setTranslations([...arrived])
    })
      .then(() => (setRunning(false), stop.signal.aborted || remembered.set(kept, arrived)))
      .catch((e: Error & { part?: StreamPart }) => stop.signal.aborted || (setRunning(false), setError({ message: e.message, download: e.part?.download })))
    return () => stop.abort()
  }, [kept, attempt])

  return { translations: kept ? translations : undefined, running, error, downloading, download, retry: () => setAttempt((n) => n + 1) }
}

/** Selected text of a message of `accountId`'s, translated into the reading language in a note at `x`, `y`. */
export function SelectionTranslation({ accountId, text, x, y, by }: { accountId: string; text: string; x: number; y: number; by: Translator }) {
  const { translations, error } = useTranslated({ accountId, texts: [text], by })
  return <LinkTip url={error?.message ?? translations?.[0] ?? t('Translating…')} x={x} y={y} note previews={false} />
}

/** The line above a translated message: what it was translated from, or why it wasn't, and Show original. */
export function TranslationNote({ translated: { running, error, downloading, download, retry }, from, onOriginal }: { translated: Translated; from?: string; onOriginal: () => void }) {
  return (
    <Strip
      className={error ? 'translation-note failed' : 'translation-note'}
      icon={<Languages size={14} />}
      busy={running || Boolean(downloading)}
      actions={
        <>
          {error?.download && (
            <button className="link" onClick={() => download(error.download as string)}>
              {t('Download {language}', { language: languageName(error.download) })}
            </button>
          )}
          {error && (
            <button className="link" onClick={retry}>
              {t('Try again')}
            </button>
          )}
          <button className="link" onClick={onOriginal}>
            {running || downloading ? t('Cancel') : t('Show original')}
          </button>
        </>
      }
    >
      <span>{downloading ? t('Downloading {language}…', { language: languageName(downloading) }) : (error?.message ?? progress(running, from, readingLanguage()))}</span>
    </Strip>
  )
}

/** What the translation's strip says: from the message's language when it is known, else into the reading language. */
function progress(running: boolean, from: string | undefined, into: string) {
  if (from) return running ? t('Translating from {language}…', { language: languageName(from) }) : t('Translated from {language}', { language: languageName(from) })
  return running ? t('Translating into {language}…', { language: languageName(into) }) : t('Translated into {language}', { language: languageName(into) })
}
