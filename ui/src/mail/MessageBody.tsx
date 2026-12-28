import { BadgeCheck, CircleAlert, Ellipsis, Moon, Sun } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { foreign, TranslateOffer, TranslationNote, useTranslated, type Translating } from '../ai/Translation'
import { useAppearance, useDarkScheme } from '../appearance'
import { useAsked } from '../useCalled'
import { paintsItself } from './dark'
import { MailFrame } from './MailFrame'
import { PlainText } from './PlainText'
import { MessageCards, type CardProps } from './MessageCards'
import { useBodyMenus } from './useBodyMenus'
import { t } from '../i18n'
import { partsOf, repeats } from './quotes'
import { markForwards } from './forwards'
import { hasRemoteContent, siteOfPage, useFramePictures } from './images'
import { Trackers } from './Trackers'
import { useLinkWarnings } from './LinkWarnings'
import type { Props } from './Reader'
import type { Bodies } from './bodies'
import { hasPreview, MessageFiles } from './MessageFiles'
import { PageLinks } from './PageLinks'
import { ImagesOff, type Held } from './ImagesOff'
import { SecurityNote } from './SecurityNote'
import { Strip } from '../components/Strip'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'

type BodyProps = CardProps & {
  earlier: Summary[]
  dismissed: string[]
  trustedSenders: string[]
  translating: Translating
  onShown?: () => void
} & Pick<
    Props,
    'bodies' | 'images' | 'safetyVersion' | 'onDismiss' | 'onLoaded' | 'quickLook' | 'thumbnails' | 'onSaveAll' | 'onOpenLink' | 'onOpenAs' | 'onWriteTo' | 'opensBehind' | 'onPerson' | 'onPersonMenu'
  >

export function MessageBody(props: BodyProps) {
  const { summary, earlier, bodies, safetyVersion, cardsVersion, images, dismissed, trustedSenders, onDismiss, translating, isOwn, onLoaded, quickLook, thumbnails, onSaveAll, onOpenLink, onOpenAs, onWriteTo, opensBehind, onPerson, onPersonMenu, onShown } = props
  const { message, error, retry } = useMessage(summary, bodies, onLoaded, safetyVersion, cardsVersion)
  const dark = useDarkScheme()
  const [original, setOriginal] = useState(!useAppearance().darkMail)
  const { trackers, html, shown: shownOne, showOne } = useFramePictures(message?.html, summary.feed ? siteOfPage(message?.link) : undefined)
  const [unfolded, setUnfolded] = useState(false)
  const repeated = useRepeated(message, earlier, bodies)
  const parts = useMemo(() => message && partsOf(message, html, repeated), [message, html, repeated])
  const translatedHere = translating.shown && (!message?.language || foreign(message.language, translating))
  const reading = { isHtml: Boolean(html), subject: message?.subject ?? '', isOwn, dark, accountId: summary.accountId, translate: translatedHere, from: message?.language, by: translating.by }
  const own = usePart(parts?.own ?? null, reading)
  const folded = usePart((unfolded && parts?.folded) || null, reading)
  const translated = folded.translated.running || folded.translated.error || folded.translated.downloading ? folded.translated : own.translated
  const { note, askFirst, asking } = useLinkWarnings(message, { dismissed, trustedSenders, onDismiss })
  const { openMenu, onLink, onSelection, onImage, onHover, menus } = useBodyMenus({ summary, translating, askFirst, onShowImage: showOne, onOpenLink, onOpenAs, opensBehind })

  if (error) return <div className="error">{error}</div>
  const spinner = (
    <div className="empty empty-small">
      <span className="spinner" />
    </div>
  )
  if (!message) return spinner
  const showsImages = images.shows(summary, message)
  const onOpen = (url: string) => (/^mailto:/i.test(url) && onWriteTo ? (onWriteTo(url, summary.accountId, message), true) : askFirst(url))
  const pointing = { onLink, onSelection, onHover, onOpen, onPerson, onPersonMenu }
  const held = showsImages || summary.draft || isOwn(message.from) ? null : heldBack(html, Boolean(thumbnails) && message.attachments.some(hasPreview))

  function shownPart(part: Part) {
    if (part.content === null) return null
    const { translations } = part.translated
    if (!html) return <PlainText text={part.content} subject={message!.subject} isOwn={isOwn} paragraphs={part.paragraphs} translations={translations} {...pointing} />
    const asSent = part.coloured && original
    const colours = asSent ? t('Dark colors') : t('Original colors')
    return (
      <div className="mail-frame">
        <MailFrame html={part.content} images={showsImages} shown={shownOne} dark={dark && !asSent} translations={translations} onPieces={part.setFramed} onImage={onImage} onShowImage={showOne} onPicture={quickLook?.picture} onReady={onShown} {...pointing} />
        {(part === own || repeated) && <Trackers trackers={trackers} />}
        {part.coloured && (
          <button className="colours" title={colours} aria-label={colours} onClick={() => setOriginal(!asSent)}>
            {asSent ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        )}
      </div>
    )
  }

  return (
    <>
      <PageLinks summary={summary} message={message} onOpenLink={onOpenLink} onMenu={onLink} />
      {note}
      {message.security && <SecurityNote security={message.security} />}
      {message.mark && (
        <Strip className="brand-mark" icon={<BadgeCheck size={15} />}>
          <span>{t('Your mail provider validated a brand mark for {domain}.', { domain: message.mark.domain })}</span>
        </Strip>
      )}
      {held && <ImagesOff held={held} asked={images.asks(summary, message)} sender={message.from.address} onShow={() => images.show(summary.id)} onAllow={images.allow} />}
      {message.attachments.length > 0 && <MessageFiles summary={summary} message={message} previews={Boolean(thumbnails) && showsImages} quickLook={quickLook} onSaveAll={onSaveAll} openMenu={openMenu} />}
      <MessageCards {...props} message={message} />
      {!translating.shown && !summary.draft && !isOwn(message.from) && <TranslateOffer language={message.language} translating={translating} />}
      {translatedHere && <TranslationNote translated={translated} from={message.language} onOriginal={translating.onOriginal} />}
      {shownPart(own)}
      {parts?.folded != null && <FoldToggle repeated={repeated} unfolded={unfolded} onToggle={() => setUnfolded(!unfolded)} />}
      {shownPart(folded)}
      {message.fetching && spinner}
      {message.articleFailed && !message.html && !message.text && (
        <Strip
          icon={<CircleAlert size={15} />}
          actions={
            <button className="link" onClick={retry}>
              {t('Try again')}
            </button>
          }
        >
          <span>{t('Couldn’t load the article.')}</span>
        </Strip>
      )}
      {menus}
      {asking}
    </>
  )
}

type Part = ReturnType<typeof usePart>

function usePart(
  text: string | null,
  { isHtml, subject, isOwn, dark, accountId, translate, from, by }: { isHtml: boolean; subject: string; isOwn: (p: Person) => boolean; dark: boolean; accountId: string; translate: boolean; from?: string; by: Translating['by'] },
) {
  const content = useMemo(() => (text !== null && isHtml ? (markForwards(text, subject, isOwn) ?? text) : text), [text, isHtml, subject])
  const paragraphs = useMemo(() => (content ?? '').split(/\n{2,}/), [content])
  const coloured = useMemo(() => dark && isHtml && content !== null && paintsItself(content), [dark, isHtml, content])
  const [framed, setFramed] = useState<string[] | null>(null)
  const translated = useTranslated({ accountId, texts: translate && content !== null ? (isHtml ? framed : paragraphs) : null, from, by })
  return { content, paragraphs, coloured, setFramed, translated }
}

function heldBack(html: string | null | undefined, previews: boolean): Held | null {
  if (html && hasRemoteContent(html)) return 'images'
  return previews ? 'previews' : null
}

function useMessage(summary: Summary, bodies: Bodies, onLoaded: Props['onLoaded'], safetyVersion: Props['safetyVersion'], cardsVersion: Props['cardsVersion']) {
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const answerVersion = message?.invite ? cardsVersion : null
  useEffect(() => {
    let current = true
    const show = (m: Message): void => {
      if (!current) return
      setMessage(m)
      setError(null)
      onLoaded(summary, m)
      if (m.fetching) bodies.whole(summary).then(show, () => current && setMessage({ ...m, fetching: false }))
    }
    bodies
      .get(summary)
      .then(show)
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [summary.id, summary.version, safetyVersion, answerVersion, attempt])
  return { message, error, retry: () => (setMessage(null), setAttempt(attempt + 1)) }
}

function useRepeated(message: Message | null, earlier: Summary[], bodies: Bodies) {
  const [repeated, setRepeated] = useState(false)
  const earlierIds = earlier.map((m) => m.id).join(' ')
  const readEarlier = message && earlier.length > 0 ? () => Promise.all(earlier.map((m) => bodies.get(m).catch(() => undefined))) : null
  useAsked(readEarlier, [message, earlierIds], (said) => setRepeated(repeats(message!, said)))
  return Boolean(readEarlier) && repeated
}

function FoldToggle({ repeated, unfolded, onToggle }: { repeated: boolean; unfolded: boolean; onToggle: () => void }) {
  const label = repeated ? (unfolded ? t('Hide repeated text') : t('Show repeated text')) : unfolded ? t('Hide quoted text') : t('Show quoted text')
  return (
    <button className="trimmed" title={label} aria-label={label} aria-expanded={unfolded} onClick={onToggle}>
      <Ellipsis size={16} />
    </button>
  )
}
