import { BadgeCheck, Ellipsis, Moon, Sun } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { foreign, SelectionTranslation, TranslateOffer, TranslationNote, useTranslated, type Translating } from '../ai/Translation'
import { useAppearance, useDarkScheme } from '../appearance'
import { useContextMenu } from '../components/ContextMenu'
import { paintsItself } from './dark'
import { MailFrame } from './MailFrame'
import { BounceCard } from './Bounce'
import { FlightsCard } from './Flights'
import { HotelsCard } from './Hotels'
import { BookingsCard } from './Bookings'
import { CodeCard } from './Code'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import { MessageInvite } from '../calendar/Invite'
import { t } from '../i18n'
import { partsOf, repeats } from './quotes'
import { ForwardedText, markForwards } from './forwards'
import { linkify } from './links'
import { hasRemoteContent, siteOfPage, useFramePictures } from './images'
import { Trackers } from './Trackers'
import { LinkTip } from './LinkTip'
import { useLinkWarnings } from './LinkWarnings'
import type { Props } from './Reader'
import type { Bodies } from './bodies'
import { linkCommands } from './reading'
import { hasPreview, MessageFiles } from './MessageFiles'
import { PageLinks } from './PageLinks'
import { ImagesOff, type Held } from './ImagesOff'
import { SecurityNote } from './SecurityNote'
import { Strip } from '../components/Strip'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import type { EventDraft } from '../../../server/api/calendar.ts'
import { toClipboard } from '../clipboard'

export function MessageBody({
  summary,
  earlier,
  bodies,
  safetyVersion,
  images,
  dismissed,
  trustedSenders,
  onDismiss,
  translating,
  isOwn,
  onLoaded,
  quickLook,
  thumbnails,
  onSaveAll,
  onOpenLink,
  onOpenAs,
  onWriteTo,
  opensBehind,
  onShowInvite,
  onInvite,
  onRemoveInvite,
  onAnsweredInvite,
  cardsVersion = 0,
  onOpenMail,
  onShowEvent,
  onAddEvents,
  onImportEvents,
  onPerson,
  onPersonMenu,
  onShown,
}: {
  summary: Summary
  earlier: Summary[]
  dismissed: string[]
  trustedSenders: string[]
  translating: Translating
  isOwn: (p: Person) => boolean
  onShown?: () => void
} & Pick<
  Props,
  | 'bodies' | 'images' | 'safetyVersion' | 'onDismiss' | 'onLoaded' | 'quickLook' | 'thumbnails' | 'onSaveAll' | 'onOpenLink' | 'onOpenAs' | 'onWriteTo'
  | 'opensBehind' | 'onShowInvite' | 'onInvite' | 'onRemoveInvite' | 'onAnsweredInvite' | 'cardsVersion' | 'onOpenMail'
  | 'onShowEvent' | 'onAddEvents' | 'onImportEvents' | 'onPerson' | 'onPersonMenu'
>) {
  const { message, error } = useMessage(summary, bodies, onLoaded, safetyVersion, cardsVersion)
  const { messageId } = summary
  const addEvents = onAddEvents && messageId ? (drafts: Partial<EventDraft>[]) => onAddEvents(drafts.map((draft) => ({ ...draft, mail: { messageId, subject: summary.subject || null } }))) : onAddEvents
  const dark = useDarkScheme()
  const [original, setOriginal] = useState(!useAppearance().darkMail)
  const { trackers, html, shown: shownOne, showOne } = useFramePictures(message?.html, summary.feed ? siteOfPage(message?.link) : undefined)
  const [whole, setWhole] = useState(false)
  const repeated = useRepeated(message, earlier, bodies)
  const parts = useMemo(() => message && partsOf(message, html, repeated), [message, html, repeated])
  const translatedHere = translating.shown && (!message?.language || foreign(message.language, translating))
  const reading = { isHtml: Boolean(html), subject: message?.subject ?? '', isOwn, dark, accountId: summary.accountId, translate: translatedHere, from: message?.language, by: translating.by }
  const own = usePart(parts?.own ?? null, reading)
  const unfolded = usePart((whole && parts?.folded) || null, reading)
  const translated = unfolded.translated.running || unfolded.translated.error || unfolded.translated.downloading ? unfolded.translated : own.translated
  const { openAt, menu } = useContextMenu({ withKeys: true })
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const hover = (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null)
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null)
  const { note, askFirst, asking } = useLinkWarnings(message, { dismissed, trustedSenders, onDismiss })

  const linkItems = (url: string) => linkCommands(url, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(url, open))
  const linkMenu = (url: string, x: number, y: number) => openAt(x, y, linkItems(url))

  function selectionMenu(text: string, x: number, y: number) {
    const group = t('Selection')
    openAt(x, y, [
      { id: 'selection-copy', label: t('Copy'), group, run: () => void toClipboard(text) },
      ...(translating.translates() ? [{ id: 'selection-translate', label: t('Translate'), group, run: () => setPicked({ text, x, y }) }] : []),
    ])
  }

  function imageMenu(src: string, x: number, y: number, link?: string) {
    const group = t('Image')
    openAt(x, y, [
      { id: 'image-show', label: t('Show image'), group, run: () => showOne(src) },
      { id: 'image-copy', label: t('Copy image address'), group, run: () => void toClipboard(src) },
      ...(link ? linkItems(link) : []),
    ])
  }

  if (error) return <div className="error">{error}</div>
  const spinner = (
    <div className="empty empty-small">
      <span className="spinner" />
    </div>
  )
  if (!message) return spinner
  const showsImages = images.shows(summary, message)
  const open = (url: string) => (/^mailto:/i.test(url) && onWriteTo ? (onWriteTo(url, summary.accountId, message), true) : askFirst(url))
  const held = showsImages || summary.draft || isOwn(message.from) ? null : heldBack(html, Boolean(thumbnails) && message.attachments.some(hasPreview))

  function shownPart(part: Part) {
    if (part.content === null) return null
    const { translations } = part.translated
    if (!html)
      return (
        <PlainText paragraphs={part.paragraphs} translations={translations} onLink={linkMenu} onSelection={selectionMenu} onOpen={open} onHover={hover}>
          <ForwardedText text={part.content} subject={message!.subject} isOwn={isOwn} onPerson={onPerson} onPersonMenu={onPersonMenu} />
        </PlainText>
      )
    const asSent = part.coloured && original
    const colours = asSent ? t('Dark colors') : t('Original colors')
    return (
      <div className="mail-frame">
        <MailFrame html={part.content} images={showsImages} shown={shownOne} dark={dark && !asSent} translations={translations} onPieces={part.setFramed} onLink={linkMenu} onSelection={selectionMenu} onImage={imageMenu} onShowImage={showOne} onPicture={quickLook?.picture} onOpen={open} onHover={hover} onPerson={onPerson} onPersonMenu={onPersonMenu} onReady={onShown} />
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
      <PageLinks summary={summary} message={message} onOpenLink={onOpenLink} onMenu={linkMenu} />
      {note}
      {message.security && <SecurityNote security={message.security} />}
      {message.mark && (
        <Strip className="brand-mark" icon={<BadgeCheck size={15} />}>
          <span>{t('Your mail provider validated a brand mark for {domain}.', { domain: message.mark.domain })}</span>
        </Strip>
      )}
      {held && <ImagesOff held={held} asked={images.asks(summary, message)} sender={message.from.address} onShow={() => images.show(summary.id)} onAllow={images.allow} />}
      {message.attachments.length > 0 && <MessageFiles summary={summary} message={message} previews={Boolean(thumbnails) && showsImages} quickLook={quickLook} onSaveAll={onSaveAll} openMenu={openAt} />}
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} onAnswered={onAnsweredInvite} onOpenMail={onOpenMail} onAddEvents={addEvents} onImportEvents={onImportEvents} version={cardsVersion} />
      {!summary.draft && (
        <>
          {message.code && <CodeCard code={message.code} />}
          {message.flights && <FlightsCard message={message} summary={summary} version={cardsVersion} onShowEvent={onShowEvent} onAddEvents={addEvents} onOpenMail={onOpenMail} />}
          {message.hotels && <HotelsCard message={message} summary={summary} version={cardsVersion} onShowEvent={onShowEvent} onAddEvents={addEvents} onOpenMail={onOpenMail} />}
          <BookingsCard message={message} summary={summary} version={cardsVersion} onShowEvent={onShowEvent} onAddEvents={addEvents} />
        </>
      )}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onOpenMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onOpenMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {!translating.shown && !summary.draft && !isOwn(message.from) && <TranslateOffer language={message.language} translating={translating} />}
      {translatedHere && <TranslationNote translated={translated} from={message.language} onOriginal={translating.onOriginal} />}
      {shownPart(own)}
      {parts?.folded != null && <WholeText repeated={repeated} whole={whole} onToggle={() => setWhole(!whole)} />}
      {shownPart(unfolded)}
      {message.fetching && spinner}
      {menu}
      {hovered && <LinkTip {...hovered} previews={Boolean(summary.feed)} />}
      {picked && <SelectionTranslation accountId={summary.accountId} {...picked} by={translating.by} onClose={() => setPicked(null)} />}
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

const linkAt = (target: EventTarget) => (target as HTMLElement).closest<HTMLAnchorElement>('a[href]')?.href

function PlainText({
  paragraphs,
  translations,
  onLink,
  onSelection,
  onOpen,
  onHover,
  children,
}: {
  paragraphs: string[]
  translations?: (string | undefined)[]
  onLink: (url: string, x: number, y: number) => void
  onSelection: (text: string, x: number, y: number) => void
  onOpen: (url: string) => boolean
  onHover: (url: string | null, x?: number, y?: number, note?: boolean) => void
  children: ReactNode
}) {
  return (
    <div
      className="plain"
      onContextMenu={(e) => {
        const link = linkAt(e.target)
        const chosen = getSelection()?.toString().trim()
        if (link) (e.preventDefault(), onLink(link, e.clientX, e.clientY))
        else if (chosen) (e.preventDefault(), onSelection(chosen, e.clientX, e.clientY))
      }}
      onClick={(e) => {
        const link = linkAt(e.target)
        if (link && onOpen(link)) e.preventDefault()
      }}
      onMouseMove={(e) => {
        const link = linkAt(e.target)
        const piece = translations && (e.target as HTMLElement).closest('[data-piece]')?.getAttribute('data-piece')
        if (link || !piece) onHover(link ?? null, e.clientX, e.clientY)
        else onHover(paragraphs[Number(piece)], e.clientX, e.clientY, true)
      }}
      onMouseLeave={() => onHover(null)}
    >
      {translations
        ? paragraphs.map((text, i) => (
            <span key={i} data-piece={i} data-dispatch-pending={translations[i] === undefined || undefined}>
              {i > 0 && '\n\n'}
              {linkify(translations[i] ?? text)}
            </span>
          ))
        : children}
    </div>
  )
}

function useMessage(summary: Summary, bodies: Bodies, onLoaded: Props['onLoaded'], safetyVersion: Props['safetyVersion'], cardsVersion: Props['cardsVersion']) {
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const answerVersion = message?.invite ? cardsVersion : null
  useEffect(() => {
    let current = true
    const show = (m: Message): void => {
      if (!current) return
      setMessage(m)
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
  }, [summary.id, summary.version, safetyVersion, answerVersion])
  return { message, error }
}

function useRepeated(message: Message | null, earlier: Summary[], bodies: Bodies) {
  const [repeated, setRepeated] = useState(false)
  const earlierIds = earlier.map((m) => m.id).join(' ')
  useEffect(() => {
    if (!message || !earlier.length) return setRepeated(false)
    let current = true
    Promise.all(earlier.map((m) => bodies.get(m).catch(() => undefined))).then((said) => current && setRepeated(repeats(message, said)))
    return () => {
      current = false
    }
  }, [message, earlierIds])
  return repeated
}

function WholeText({ repeated, whole, onToggle }: { repeated: boolean; whole: boolean; onToggle: () => void }) {
  const label = repeated ? (whole ? t('Hide repeated text') : t('Show repeated text')) : whole ? t('Hide quoted text') : t('Show quoted text')
  return (
    <button className="trimmed" title={label} aria-label={label} aria-expanded={whole} onClick={onToggle}>
      <Ellipsis size={16} />
    </button>
  )
}
