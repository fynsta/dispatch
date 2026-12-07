import { BadgeCheck, Ellipsis, Moon, Sun } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { attachmentUrl } from '../api'
import { foreign, SelectionTranslation, TranslateOffer, TranslationNote, useTranslated, type Translating } from '../ai/Translation'
import { useAppearance, useDarkScheme } from '../appearance'
import { useContextMenu } from '../components/ContextMenu'
import { download } from '../files'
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
import { useKey } from '../keys'
import { repeats, trimmedOf } from './quotes'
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
import { ImagesOff } from './ImagesOff'
import { SecurityNote } from './SecurityNote'
import { Strip } from '../components/Strip'
import type { Message, Person, Summary } from '../../../server/api/mail.js'
import { toClipboard } from '../clipboard'
import { sizeOf } from '../components/FileCard'
import { kindOf } from '../../../server/mail/filekinds.ts'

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
  opensBehind,
  onShowInvite,
  onInvite,
  onRemoveInvite,
  onAnsweredInvite,
  cardsVersion,
  onOpenMail,
  onShowEvent,
  onAddEvents,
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
  | 'bodies' | 'images' | 'safetyVersion' | 'onDismiss' | 'onLoaded' | 'quickLook' | 'thumbnails' | 'onSaveAll' | 'onOpenLink' | 'onOpenAs'
  | 'opensBehind' | 'onShowInvite' | 'onInvite' | 'onRemoveInvite' | 'onAnsweredInvite' | 'cardsVersion' | 'onOpenMail'
  | 'onShowEvent' | 'onAddEvents' | 'onPerson' | 'onPersonMenu'
>) {
  const key = useKey()
  const { message, error } = useMessage(summary, bodies, onLoaded, safetyVersion, cardsVersion)
  const dark = useDarkScheme()
  const [original, setOriginal] = useState(useAppearance().darkMail === false)
  const { trackers, html, shown: shownOne, showOne } = useFramePictures(message?.html, summary.feed ? siteOfPage(message?.link) : undefined)
  const [whole, setWhole] = useState(false)
  const trimmed = useMemo(() => message && trimmedOf(message, html), [message, html])
  const folded = !whole && trimmed !== null
  const repeated = useRepeated(message, earlier, bodies)
  const shownHtml = useMemo(() => {
    const visible = folded ? trimmed : html
    return visible && (markForwards(visible, message?.subject ?? '', isOwn) ?? visible)
  }, [html, trimmed, folded])
  const plainShown = (folded ? trimmed : message?.text) || ''
  const paragraphs = useMemo(() => plainShown.split(/\n{2,}/), [plainShown])
  const coloured = useMemo(() => dark && !!shownHtml && paintsItself(shownHtml), [dark, shownHtml])
  const asSent = coloured && original
  const [framed, setFramed] = useState<string[] | null>(null)
  const translatedHere = translating.shown && (!message?.language || foreign(message.language, translating))
  const translated = useTranslated({ accountId: summary.accountId, texts: translatedHere ? (html ? framed : paragraphs) : null, from: message?.language, by: translating.by })
  const { openAt, menu } = useContextMenu({ withKeys: true })
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const hover = (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null)
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null)
  useClosedFromOutside(Boolean(picked), () => setPicked(null))
  const { note, askFirst, asking } = useLinkWarnings(message, { dismissed, trustedSenders, onDismiss })

  function fileMenu(a: Message['attachments'][number], x: number, y: number) {
    const group = t('File')
    const about = (
      <>
        <strong>{a.filename}</strong>
        <span>{[kindOf(a.filename, a.contentType).label, sizeOf(a)].filter(Boolean).join(' · ')}</span>
      </>
    )
    openAt(
      x,
      y,
      [
        ...(quickLook?.shows(a) ? [{ id: 'file-look', label: t('Quick Look'), group, keys: 'Space', run: () => quickLook.open(summary, a.index) }] : []),
        { id: 'file-save', label: t('Save…'), group, run: () => download(attachmentUrl(summary, a.index), a.filename) },
        ...(onSaveAll && (message?.attachments.length ?? 0) > 1
          ? [{ id: 'file-save-all', label: t('Save all {n} attachments…', { n: message!.attachments.length }), group, keys: key('save-attachments'), run: () => onSaveAll(summary) }]
          : []),
        { id: 'file-copy-name', label: t('Copy name'), group, run: () => void toClipboard(a.filename) },
      ],
      about,
    )
  }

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
  if (!message)
    return (
      <div className="empty empty-small">
        <span className="spinner" />
      </div>
    )
  const showsImages = images.shows(summary, message)
  const asked = images.asks(summary, message)
  const remoteImages = Boolean(html && hasRemoteContent(html))
  const previews = Boolean(thumbnails) && message.attachments.some(hasPreview)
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
      {!showsImages && !summary.draft && !isOwn(message.from) && (remoteImages || previews) && (
        <ImagesOff previewsOnly={!remoteImages} asked={asked} forwarded={Boolean(asked) && asked !== message.from.address?.toLowerCase()} onShow={() => images.show(summary.id)} onAllow={images.allow} />
      )}
      {message.attachments.length > 0 && <MessageFiles summary={summary} message={message} thumbnails={thumbnails && showsImages} quickLook={quickLook} onSaveAll={onSaveAll} onMenu={fileMenu} />}
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} onAnswered={onAnsweredInvite} onOpenMail={onOpenMail} version={cardsVersion} />
      {message.code && !summary.draft && <CodeCard code={message.code} />}
      {message.flights && !summary.draft && <FlightsCard message={message} summary={summary} version={cardsVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onOpenMail} />}
      {message.hotels && !summary.draft && <HotelsCard message={message} summary={summary} version={cardsVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onOpenMail} />}
      {!summary.draft && <BookingsCard message={message} summary={summary} version={cardsVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} />}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onOpenMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onOpenMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {!translating.shown && !summary.draft && !isOwn(message.from) && <TranslateOffer language={message.language} translating={translating} />}
      {translatedHere && <TranslationNote translated={translated} from={message.language} onOriginal={translating.onOriginal} />}
      {repeated && !whole ? null : html ? (
        <div className="mail-frame">
          <MailFrame html={shownHtml || html} images={showsImages} shown={shownOne} dark={dark && !asSent} translations={translated.translations} onPieces={setFramed} onLink={linkMenu} onSelection={selectionMenu} onImage={imageMenu} onShowImage={showOne} onPicture={quickLook?.picture} onOpen={askFirst} onHover={hover} onPerson={onPerson} onPersonMenu={onPersonMenu} onReady={onShown} />
          <Trackers trackers={trackers} />
          {coloured && (
            <button className="colours" title={asSent ? t('Dark colors') : t('Original colors')} aria-label={asSent ? t('Dark colors') : t('Original colors')} onClick={() => setOriginal(!asSent)}>
              {asSent ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      ) : (
        <PlainText paragraphs={paragraphs} translations={translated.translations} onLink={linkMenu} onSelection={selectionMenu} onOpen={askFirst} onHover={hover}>
          <ForwardedText text={plainShown} subject={message.subject} own={isOwn} onPerson={onPerson} onPersonMenu={onPersonMenu} />
        </PlainText>
      )}
      {(trimmed !== null || repeated) && <WholeText repeated={repeated} whole={whole} onToggle={() => setWhole(!whole)} />}
      {menu}
      {hovered && <LinkTip {...hovered} previews={Boolean(summary.feed)} />}
      {picked && <SelectionTranslation accountId={summary.accountId} {...picked} by={translating.by} />}
      {asking}
    </>
  )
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

function useClosedFromOutside(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close())
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', escape, true)
    }
  }, [open])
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
