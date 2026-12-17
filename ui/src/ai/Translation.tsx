import { Languages } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiStream, call } from '../api'
import { languageName, readingLanguage, t } from '../i18n'
import { Strip } from '../components/Strip'
import { LinkTip } from '../mail/LinkTip'
import type { Translator } from '../../../server/api/settings.ts'
import { canTranslate, sameLanguage, translatorOf } from '../../../server/translation/translators.ts'
import type { ShownSettings } from '../../../server/api/settings.ts'
import type { StreamPart } from '../../../server/api/ai.ts'

const remembered = new Map<string, (string | undefined)[]>()

export type Translatable = { by: Translator; translates: (from?: string) => boolean }

export function translatableOf(settings: ShownSettings): Translatable {
  const here = { apple: settings.appleTranslates, ai: settings.ai.ready }
  return { by: translatorOf(settings.translator, here), translates: (from) => canTranslate(settings.translator, here, readingLanguage(), from) }
}

export const foreign = (language: string | undefined, { translates }: Translatable): language is string =>
  Boolean(language) && translates(language) && !sameLanguage(language!, readingLanguage())

export type Translating = Translatable & {
  shown: boolean
  onOriginal: () => void
  onTranslate: (from?: string) => void
  onAlways?: (language: string) => void
  untranslated: string[]
  onUntranslated: (language: string) => void
}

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

export type Translated = ReturnType<typeof useTranslated>

export function useTranslated({ accountId, texts, from, by }: { accountId: string; texts: string[] | null; from?: string; by: Translator }) {
  const language = readingLanguage()
  const kept = texts && `${by}\n${language}\n${from ?? ''}\n${texts.join('\u0000')}`
  const [translations, setTranslations] = useState<(string | undefined)[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<{ message: string; download?: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [downloading, setDownloading] = useState<string | null>(null)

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

export function SelectionTranslation({ accountId, text, x, y, by, onClose }: { accountId: string; text: string; x: number; y: number; by: Translator; onClose: () => void }) {
  const { translations, error } = useTranslated({ accountId, texts: [text], by })
  useClosedFromOutside(onClose)
  return <LinkTip url={error?.message ?? translations?.[0] ?? t('Translating…')} x={x} y={y} note previews={false} />
}

function useClosedFromOutside(close: () => void) {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close())
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', escape, true)
    }
  }, [])
}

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

function progress(running: boolean, from: string | undefined, into: string) {
  if (from) return running ? t('Translating from {language}…', { language: languageName(from) }) : t('Translated from {language}', { language: languageName(from) })
  return running ? t('Translating into {language}…', { language: languageName(into) }) : t('Translated into {language}', { language: languageName(into) })
}
