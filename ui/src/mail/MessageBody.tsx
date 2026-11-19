import { ArrowUpRight, BadgeCheck, Ellipsis, Globe, ImageOff, Lock, Moon, ShieldAlert, Sun } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { attachmentUrl, feedPageIconUrl } from '../api'
import { foreign, SelectionTranslation, TranslateOffer, TranslationNote, useTranslated, type Translating } from '../ai/Translation'
import { useAppearance, useDarkScheme } from './appearance'
import type { Bodies } from './bodies'
import { Ask } from '../components/Confirm'
import { ContextMenu } from '../components/ContextMenu'
import { paintsItself } from './dark'
import { MailFrame } from './MailFrame'
import type { Command } from '../components/Palette'
import { BounceCard } from './Bounce'
import { FlightsCard } from './Flights'
import { HotelsCard } from './Hotels'
import { BookingsCard } from './Bookings'
import { CodeCard } from './Code'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import { MessageInvite } from '../calendar/Invite'
import { t, tx } from '../i18n'
import { titled, useKey } from '../keys'
import { trimQuote } from './quotes'
import { ForwardedText, markForwards } from './forwards'
import { linkify } from './links'
import { siteOfPage, useFramePictures } from './images'
import { Trackers } from './Trackers'
import { LinkAddress, LinkTip } from './LinkTip'
import type { Props } from './Reader'
import { senderDomain, linkCommands, type Images } from './reading'
import { shownHost } from '../../../server/net/hosts.ts'
import { MessageFiles } from './MessageFiles'
import { Strip } from '../components/Strip'
import { standingWarnings } from '../../../server/trust/warnings.ts'
import type { Message, Person, Summary } from '../../../server/api/mail.js'
import type { Security } from '../../../server/api/trust.js'
import { trimTextQuote } from '../../../server/mail/quoting.ts'

function PageIcon({ uid, fallback = false }: { uid: number; fallback?: boolean }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [uid])
  if (failed) return fallback ? <Globe size={18} className="linked-page-icon" /> : null
  return <img className="page-icon" src={feedPageIconUrl(uid)} alt="" onError={() => setFailed(true)} />
}

/** Notes on a message's security: a quiet "Encrypted" line when it was encrypted, and a caution for a failed signature or a message that couldn't be decrypted. */
export function SecurityNote({ security: { signed, encrypted } }: { security: Security }) {
  const problems = [
    signed && !signed.ok && t('The signature doesn’t hold. {problem}', { problem: signed.problem ?? '' }),
    encrypted && !encrypted.ok && t('This message is encrypted, and Dispatch can’t open it. {problem}', { problem: encrypted.problem ?? '' }),
  ].filter((p): p is string => Boolean(p))
  return (
    <>
      {problems.length > 0 && (
        <div className="caution" role="note" aria-label={t('Signature and encryption')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        </div>
      )}
      {encrypted?.ok && (
        <div className="secured" role="note" aria-label={t('Signature and encryption')}>
          <span>
            <Lock size={13} /> {t('Encrypted')}
          </span>
        </div>
      )}
    </>
  )
}

/** One message's body and attachments; shown immediately if prefetched, otherwise fetched when opened. */
export function MessageBody({
  summary,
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
  calendarVersion,
  onFindMail,
  onShowEvent,
  onAddEvents,
  onPerson,
  onPersonMenu,
  onShown,
}: {
  summary: Summary
  bodies: Bodies
  safetyVersion: Props['safetyVersion']
  images: Images
  dismissed: string[]
  trustedSenders: string[]
  onDismiss: Props['onDismiss']
  translating: Translating
  isOwn: (p: Person) => boolean
  onLoaded: Props['onLoaded']
  quickLook: Props['quickLook']
  thumbnails: Props['thumbnails']
  onSaveAll: Props['onSaveAll']
  onOpenLink: Props['onOpenLink']
  onOpenAs: Props['onOpenAs']
  opensBehind: Props['opensBehind']
  onShowInvite: Props['onShowInvite']
  onInvite: Props['onInvite']
  onRemoveInvite: Props['onRemoveInvite']
  onAnsweredInvite: Props['onAnsweredInvite']
  calendarVersion: Props['calendarVersion']
  onFindMail: Props['onFindMail']
  onShowEvent: Props['onShowEvent']
  onAddEvents: Props['onAddEvents']
  /** The original sender of a forwarded mail was clicked (`onPerson`) or right-clicked (`onPersonMenu`). */
  onPerson?: Props['onPerson']
  onPersonMenu?: Props['onPersonMenu']
  /** The frame's mail has loaded, so find can search it. */
  onShown?: () => void
}) {
  const key = useKey()
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const dark = useDarkScheme()
  // In the dark scheme, HTML mail is shown with dark colors, or as sent (original) when the user chose that or Settings do.
  const [original, setOriginal] = useState(useAppearance().darkMail === false)
  // The trackers (never loaded), the HTML without them, and the images shown one at a time; see images.ts.
  const { trackers, html, shown: shownOne, showOne } = useFramePictures(message?.html, summary.feed ? siteOfPage(message?.link) : undefined)
  // The quoted earlier messages at the end, hidden behind ••• until requested; see quotes.ts.
  const [whole, setWhole] = useState(false)
  const trimmed = useMemo(() => message && (html ? trimQuote(html, message.subject) : trimTextQuote(message.text, message.subject)), [message, html])
  // Forwarded mail turned into a card; see forwards.tsx.
  const shownHtml = useMemo(() => {
    const visible = (!whole && trimmed) || html
    return visible && (markForwards(visible, message?.subject ?? '', isOwn) ?? visible)
  }, [html, trimmed, whole])
  // What the message shows, in the pieces it is translated in: the frame's (inPlace.ts), or a plain text's paragraphs.
  const plainShown = (!whole && trimmed) || message?.text || ''
  const paragraphs = useMemo(() => plainShown.split(/\n{2,}/), [plainShown])
  const coloured = useMemo(() => dark && !!shownHtml && paintsItself(shownHtml), [dark, shownHtml])
  const asSent = coloured && original
  const [framed, setFramed] = useState<string[] | null>(null)
  // Others' messages, unless they are known to be in the reading language or one nothing here translates.
  const translatedHere = translating.shown && (!message?.language || foreign(message.language, translating))
  const translated = useTranslated({ accountId: summary.accountId, texts: translatedHere ? (html ? framed : paragraphs) : null, from: message?.language, by: translating.by })
  // The right-click menu of a file or link in the message, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // The link under the pointer (its URL shows at the reader's foot), and a clicked link that asks before opening.
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const hover = (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null)
  const [asking, setAsking] = useState<{ url: string; reasons: string[]; onOpen?: () => void } | null>(null)
  // Selected text being translated in a note beside it, until the next click or Esc.
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!picked) return
    const close = () => setPicked(null)
    // Caught before the app's keys, so Esc closes the note and not the conversation too.
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close())
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', escape, true)
    }
  }, [picked])
  const [dismissing, setDismissing] = useState(false)
  // Dismissal hides a message's note. Current URL reputation evidence still guards its links.
  // Trusting the sender keeps authentication failures and warnings about forwarded messages visible.
  const from = message?.from.address?.toLowerCase() ?? ''
  const senderTrusted = Boolean(from) && trustedSenders.includes(from)
  const dismissedHere = Boolean(message?.messageId && dismissed.includes(message.messageId))
  const { hints, deceptive } = message
    ? standingWarnings(
        { messageId: message.messageId, sender: from, hints: message.hints ?? [], whenTrusted: message.whenTrusted ?? [], deceptive: message.deceptive ?? [] },
        { dismissedWarnings: dismissed, trustedSenders },
      )
    : { hints: [], deceptive: [] }
  // Identity trust and per-message dismissals never erase current URL reputation evidence.
  const unsafeLinks = (message?.unsafeLinks ?? []).filter((link) => link.expires > Date.now())
  const shownUnsafeLinks = dismissedHere ? [] : unsafeLinks
  const reputationReason = (link: NonNullable<Message['unsafeLinks']>[number]) => t('{source} lists {url} as a phishing link.', { source: link.source, url: link.url })

  /**
   * Asks for confirmation before opening a web link when there is a reason to doubt it: its text shows an address on
   * another site, or the message itself looks suspicious. Returns whether it asked.
   */
  function askFirst(url: string, onOpen?: () => void) {
    if (!message || !/^https?:/i.test(url)) return false
    const deceptiveLink = deceptive.find((d) => sameUrl(d.href, url))
    const listed = unsafeLinks.filter((link) => link.expires > Date.now() && sameUrl(link.href, url)).map(reputationReason)
    const reasons = [...listed, ...(deceptiveLink ? [t('The link says {says}, but goes to {goes}.', { says: deceptiveLink.says, goes: deceptiveLink.goes })] : []), ...hints]
    if (!reasons.length) return false
    setAsking({ url, reasons, onOpen })
    return true
  }

  /** File menu: Quick Look, Save…, and Save all when the message has more files. */
  function fileMenu(a: Message['attachments'][number], x: number, y: number) {
    const group = t('File')
    const href = attachmentUrl(summary, a.index)
    const save = () => {
      const link = document.createElement('a')
      link.href = href
      link.download = a.filename
      link.click()
    }
    setMenu({
      x,
      y,
      items: [
        ...(quickLook?.shows(a) ? [{ id: 'file-look', label: t('Quick Look'), group, keys: 'Space', run: () => quickLook.open(summary, a.index) }] : []),
        { id: 'file-save', label: t('Save…'), group, run: save },
        ...(onSaveAll && (message?.attachments.length ?? 0) > 1
          ? [{ id: 'file-save-all', label: t('Save all {n} attachments…', { n: message!.attachments.length }), group, keys: key('save-attachments'), run: () => onSaveAll(summary) }]
          : []),
      ],
    })
  }

  function linkMenu(url: string, x: number, y: number) {
    setMenu({ x, y, items: linkCommands(url, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(url, open)) })
  }

  /** Menu for selected text: copy it, or translate it into the reading language when something translates. */
  function selectionMenu(text: string, x: number, y: number) {
    const group = t('Selection')
    setMenu({
      x,
      y,
      items: [
        { id: 'selection-copy', label: t('Copy'), group, run: () => void navigator.clipboard?.writeText(text).catch(() => {}) },
        ...(translating.translates() ? [{ id: 'selection-translate', label: t('Translate'), group, run: () => setPicked({ text, x, y }) }] : []),
      ],
    })
  }

  /** Menu for a blocked image: show just it, copy its URL, plus the commands of the link it sits in, if any. */
  function imageMenu(src: string, x: number, y: number, link?: string) {
    const group = t('Image')
    setMenu({
      x,
      y,
      items: [
        { id: 'image-show', label: t('Show image'), group, run: () => showOne(src) },
        { id: 'image-copy', label: t('Copy image address'), group, run: () => void navigator.clipboard?.writeText(src).catch(() => {}) },
        ...(link ? linkCommands(link, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(link, open)) : []),
      ],
    })
  }

  // An invitation is read again when the calendars change, as it may have been answered since, on another of the
  // meeting's mails or in the calendar.
  const answerVersion = message?.invite ? calendarVersion : null
  useEffect(() => {
    let current = true
    // Shows what the feed sent while its article is fetched, then the article.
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

  if (error) return <div className="error">{error}</div>
  if (!message)
    return (
      <div className="empty empty-small">
        <span className="spinner" />
      </div>
    )
  const sender = message.from.address?.toLowerCase() ?? ''
  const trusted = images.shows(summary, message)
  const asked = images.asks(summary, message)
  const domain = senderDomain(asked)
  // A post about an external page links there with a full-width card (the page is what the post is about); the post's
  // title links to the post.
  const page = message.external ?? message.link
  const externalAddress = message.external ? message.external.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '') : ''
  return (
    <>
      {message.external ? (
        <a
          className="linked-page"
          href={message.external}
          target="_blank"
          rel="noopener noreferrer"
          title={titled(t('Open in the browser'), key('browser'))}
          onClick={(e) => onOpenLink && (e.preventDefault(), onOpenLink(message.external!))}
          onContextMenu={(e) => (e.preventDefault(), linkMenu(message.external!, e.clientX, e.clientY))}
        >
          <PageIcon uid={summary.uid} fallback />
          <span className="linked-page-text">
            <span className="host">{shownHost(message.external)}</span>
            {externalAddress !== shownHost(message.external) && <span className="address">{externalAddress}</span>}
          </span>
          <ArrowUpRight size={18} />
        </a>
      ) : (
        page && (
          <a
            className="item-link"
            href={page}
            target="_blank"
            rel="noopener noreferrer"
            title={titled(t('Open in the browser'), key('browser'))}
            onClick={(e) => onOpenLink && (e.preventDefault(), onOpenLink(page))}
            onContextMenu={(e) => (e.preventDefault(), linkMenu(page, e.clientX, e.clientY))}
          >
            <PageIcon uid={summary.uid} />
            {tx('Read on {site}', {
              site: (
                <span key="site" className="host">
                  {shownHost(page)}
                </span>
              ),
            })}
            <ArrowUpRight size={14} />
          </a>
        )
      )}
      {message.action && (
        <a className="item-link" href={message.action.url} target="_blank" rel="noopener noreferrer" title={titled(message.action.url, key('browser'))} onContextMenu={(e) => (e.preventDefault(), linkMenu(message.action!.url, e.clientX, e.clientY))}>
          {tx('{action} on {site}', { action: message.action.name || t('View page'), site: <span key="site" className="host">{shownHost(message.action.url)}</span> })}
          <ArrowUpRight size={14} />
        </a>
      )}
      {hints.length + deceptive.length + shownUnsafeLinks.length > 0 && (
        <div className="caution" role="note" aria-label={t('Reasons to be careful')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {[...new Set([...shownUnsafeLinks.map(reputationReason), ...hints, ...deceptive.map((d) => t('A link says {says}, but goes to {goes}.', { says: d.says, goes: d.goes }))])].map((hint) => (
              <p key={hint}>{hint}</p>
            ))}
          </div>
          {onDismiss && message.messageId && (
            <button className="link caution-dismiss" onClick={() => setDismissing(true)}>
              {t('Dismiss')}
            </button>
          )}
        </div>
      )}
      {dismissing && onDismiss && message.messageId && (
        <DismissAsk sender={senderTrusted || unsafeLinks.length ? '' : from} listed={unsafeLinks.length > 0} onMessage={() => onDismiss({ messageId: message.messageId! })} onSender={() => onDismiss({ sender: from })} onClose={() => setDismissing(false)} />
      )}
      {message.security && <SecurityNote security={message.security} />}
      {message.mark && (
        <Strip className="brand-mark" icon={<BadgeCheck size={15} />}>
          <span>{t('Your mail provider validated a brand mark for {domain}.', { domain: message.mark.domain })}</span>
        </Strip>
      )}
      {message.attachments.length > 0 && <MessageFiles summary={summary} message={message} thumbnails={thumbnails} quickLook={quickLook} onSaveAll={onSaveAll} onMenu={fileMenu} />}
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} onAnswered={onAnsweredInvite} onOpenMail={onFindMail} version={calendarVersion} />
      {message.code && !summary.draft && <CodeCard code={message.code} />}
      {message.flights && !summary.draft && <FlightsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onFindMail} />}
      {message.hotels && !summary.draft && <HotelsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onFindMail} />}
      {!summary.draft && <BookingsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} />}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onFindMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onFindMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {html && !trusted && !summary.draft && !isOwn(message.from) && hasRemoteContent(html) && (
        <Strip
          className="images-off"
          icon={<ImageOff size={15} />}
          actions={
            <>
              <button className="link" onClick={() => images.show(summary.id)}>
                {t('Show')}
              </button>
              {asked && (
                <button className="link" title={t('Always show images from {sender}', { sender: asked })} onClick={() => images.allow(asked)}>
                  {t('Allow sender')}
                </button>
              )}
              {domain && (
                <button className="link" title={t('Always show images from anyone at {domain}', { domain })} onClick={() => images.allow(`@${domain}`)}>
                  {t('Allow domain')}
                </button>
              )}
            </>
          }
        >
          <span>{asked && asked !== sender ? t('Images in the forwarded mail are off to prevent tracking.') : t('Images are off to prevent tracking.')}</span>
        </Strip>
      )}
      {!translating.shown && !summary.draft && !isOwn(message.from) && <TranslateOffer language={message.language} translating={translating} />}
      {translatedHere && <TranslationNote translated={translated} from={message.language} onOriginal={translating.onOriginal} />}
      {html ? (
        <div className="mail-frame">
          <MailFrame html={shownHtml || html} remote={trusted} shown={shownOne} dark={dark && !asSent} translations={translated.translations} onPieces={setFramed} onLink={linkMenu} onSelection={selectionMenu} onImage={imageMenu} onShowImage={showOne} onOpen={askFirst} onHover={hover} onPerson={onPerson} onPersonMenu={onPersonMenu} onReady={onShown} />
          <Trackers trackers={trackers} />
          {coloured && (
            <button className="colours" title={asSent ? t('Dark colors') : t('Original colors')} aria-label={asSent ? t('Dark colors') : t('Original colors')} onClick={() => setOriginal(!asSent)}>
              {asSent ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      ) : (
        <div
          className="plain"
          onContextMenu={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]')
            const chosen = getSelection()?.toString().trim()
            if (link) (e.preventDefault(), linkMenu((link as HTMLAnchorElement).href, e.clientX, e.clientY))
            else if (chosen) (e.preventDefault(), selectionMenu(chosen, e.clientX, e.clientY))
          }}
          onClick={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
            if (link && askFirst(link.href)) e.preventDefault()
          }}
          onMouseMove={(e) => {
            const target = e.target as HTMLElement
            const link = (target.closest('a[href]') as HTMLAnchorElement | null)?.href
            const piece = translated.translations && target.closest('[data-piece]')?.getAttribute('data-piece')
            if (link || !piece) hover(link ?? null, e.clientX, e.clientY)
            else hover(paragraphs[Number(piece)], e.clientX, e.clientY, true)
          }}
          onMouseLeave={() => hover(null)}
        >
          {translated.translations ? (
            paragraphs.map((text, i) => (
              <span key={i} data-piece={i} data-dispatch-pending={translated.translations![i] === undefined || undefined}>
                {i > 0 && '\n\n'}
                {linkify(translated.translations![i] ?? text)}
              </span>
            ))
          ) : (
            <ForwardedText text={plainShown} subject={message.subject} own={isOwn} onPerson={onPerson} onPersonMenu={onPersonMenu} />
          )}
        </div>
      )}
      {trimmed && (
        <button className="trimmed" title={whole ? t('Hide quoted text') : t('Show quoted text')} aria-label={whole ? t('Hide quoted text') : t('Show quoted text')} aria-expanded={whole} onClick={() => setWhole(!whole)}>
          <Ellipsis size={16} />
        </button>
      )}
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
      {hovered && <LinkTip {...hovered} previews={Boolean(summary.feed)} />}
      {picked && <SelectionTranslation accountId={summary.accountId} {...picked} by={translating.by} />}
      {asking && <LinkAsk {...asking} onClose={() => setAsking(null)} />}
    </>
  )
}

/** Whether two links are the same URL after normalization; falls back to string equality if either is unparseable. */
function sameUrl(a: string, b: string) {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

/** Dialog to dismiss a message's warning for good: for this message only, or for all of its sender's mail (`sender` is '' when already trusted). ↵ and Esc keep the warning. */
function DismissAsk({ sender, listed, onMessage, onSender, onClose }: { sender: string; listed: boolean; onMessage: () => void; onSender: () => void; onClose: () => void }) {
  return (
    <Ask
      className="confirm-alarm"
      icon={<ShieldAlert size={20} />}
      title={t('Dismiss this warning for good?')}
      detail={
        listed
          ? t('Hide this note for this message. Listed links will still ask before opening.')
          : sender
            ? t('Only if you know who sent it. Trusting {sender} hides the warnings on all their mail.', { sender })
            : t('Only if you know who sent it. The warning won’t show again, and the message’s links will open without asking.')
      }
      answers={[
        { label: t('This message only'), danger: true, run: onMessage },
        ...(sender ? [{ label: t('Always trust {sender}', { sender }), danger: true, run: onSender }] : []),
        { label: t('Keep warning') },
      ]}
      onClose={onClose}
    />
  )
}

/** Confirmation before opening a link in a suspicious message: shows where it goes (host large) and why to doubt it. ↵ and Esc don't open; opening needs a click, or Tab then ↵. */
function LinkAsk({ url, reasons, onOpen, onClose }: { url: string; reasons: string[]; onOpen?: () => void; onClose: () => void }) {
  const open = () => (onOpen ? onOpen() : void window.open(url, '_blank', 'noreferrer'))
  return (
    <Ask className="confirm-alarm link-ask" icon={<ShieldAlert size={20} />} title={t('Open this link?')} answers={[{ label: t('Open anyway'), danger: true, run: open }, { label: t('Don’t open') }]} onClose={onClose}>
      <p className="link-goes">{t('It goes to')}</p>
      <LinkAddress url={url} className="link-where" />
      <div className="link-why">
        {reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
      </div>
    </Ask>
  )
}

/** Whether the mail would load anything from the web (images, backgrounds, styles, fonts), any of which can tell the sender it was opened. */
export const hasRemoteContent = (html: string) =>
  // Whitespace and quotes are each matched in only one way, so long runs of whitespace take linear time.
  /\b(?:src|srcset|background|poster)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|<link\b[^<>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i.test(html)
