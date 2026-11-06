import { ArrowUpRight, BadgeCheck, Download, Ellipsis, Eye, FileLock, Globe, ImageOff, Lock, Moon, Paperclip, ShieldAlert, ShieldCheck, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { attachmentUrl, feedPageIconUrl, type Message, type Person, type Security, type Summary } from '../api'
import { TranslateOffer, Translation, type Translating } from '../ai/Translation'
import { useAppearance, useDarkScheme } from './appearance'
import type { Bodies } from './bodies'
import { Ask } from '../components/Confirm'
import { ContextMenu } from '../components/ContextMenu'
import { darken } from './dark'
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
import { trimQuote, trimTextQuote } from './quotes'
import { ForwardedText, markForwards, personOf } from './forwards'
import { linkify, linkText } from './links'
import { imagesOff, siteOfPage, useFramePictures } from './images'
import { useTrackers } from './Trackers'
import type { Props } from './Reader'
import { senderDomain, linkCommands, type Images } from './reading'
import { shownHost } from '../../../server/hosts.ts'
import { size } from '../compose/largest'
import { Strip } from '../components/Strip'
import { standingWarnings } from '../../../server/trust/warnings.ts'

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
  onQuickLook,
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
  onQuickLook: Props['onQuickLook']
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
  const blocked = useTrackers(trackers)
  // The quoted earlier messages at the end, hidden behind ••• until requested; see quotes.ts.
  const [whole, setWhole] = useState(false)
  const trimmed = useMemo(() => message && (html ? trimQuote(html, message.subject) : trimTextQuote(message.text, message.subject)), [message, html])
  // Forwarded mail turned into a card; see forwards.tsx.
  const shownHtml = useMemo(() => {
    const visible = (!whole && trimmed) || html
    return visible && (markForwards(visible, message?.subject ?? '', isOwn) ?? visible)
  }, [html, trimmed, whole])
  // The right-click menu of a file or link in the message, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // The link under the pointer (its URL shows at the reader's foot), and a clicked link that asks before opening.
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const hover = (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null)
  const [asking, setAsking] = useState<{ url: string; reasons: string[]; onOpen?: () => void } | null>(null)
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
        ...(onQuickLook ? [{ id: 'file-look', label: t('Quick Look'), group, keys: 'Space', run: () => onQuickLook(summary, a.index) }] : []),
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
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} onAnswered={onAnsweredInvite} onOpenMail={onFindMail} version={calendarVersion} />
      {message.code && !summary.draft && <CodeCard code={message.code} />}
      {message.flights && !summary.draft && <FlightsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onFindMail} />}
      {message.hotels && !summary.draft && <HotelsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onOpenMail={onFindMail} />}
      {!summary.draft && <BookingsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvents={onAddEvents} />}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onFindMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onFindMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {html && !trusted && !summary.draft && !isOwn(message.from) && hasRemoteContent(html) ? (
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
          below={blocked?.below}
        >
          <span>{asked && asked !== sender ? t('Images in the forwarded mail are off to prevent tracking.') : t('Images are off to prevent tracking.')}</span>
          {blocked?.count}
        </Strip>
      ) : (
        blocked && (
          <Strip className="images-off" icon={<ShieldCheck size={15} />} below={blocked.below}>
            {blocked.count}
          </Strip>
        )
      )}
      {!translating.shown && !summary.draft && !isOwn(message.from) && <TranslateOffer language={message.language} translating={translating} />}
      {translating.shown ? (
        <Translation summary={summary} from={message.language} by={translating.by} onOriginal={translating.onOriginal}>
          {linkify}
        </Translation>
      ) : html ? (
        <div className="mail-frame">
          <MailFrame html={shownHtml || html} remote={trusted} shown={shownOne} dark={dark && !original} onLink={linkMenu} onImage={imageMenu} onShowImage={showOne} onOpen={askFirst} onHover={hover} onPerson={onPerson} onPersonMenu={onPersonMenu} onReady={onShown} />
          {dark && (
            <button className="colours" title={original ? t('Dark colors') : t('Original colors')} aria-label={original ? t('Dark colors') : t('Original colors')} onClick={() => setOriginal(!original)}>
              {original ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      ) : (
        <div
          className="plain"
          onContextMenu={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]')
            if (link) (e.preventDefault(), linkMenu((link as HTMLAnchorElement).href, e.clientX, e.clientY))
          }}
          onClick={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
            if (link && askFirst(link.href)) e.preventDefault()
          }}
          onMouseMove={(e) => hover(((e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null)?.href ?? null, e.clientX, e.clientY)}
          onMouseLeave={() => hover(null)}
        >
          <ForwardedText text={(!whole && trimmed) || message.text} subject={message.subject} own={isOwn} onPerson={onPerson} onPersonMenu={onPersonMenu} />
        </div>
      )}
      {trimmed && !translating.shown && (
        <button className="trimmed" title={whole ? t('Hide quoted text') : t('Show quoted text')} aria-label={whole ? t('Hide quoted text') : t('Show quoted text')} aria-expanded={whole} onClick={() => setWhole(!whole)}>
          <Ellipsis size={16} />
        </button>
      )}
      {message.attachments.length > 0 && (
        <div className="files">
          {message.attachments.map((a) => (
            <span key={a.index} className="attachment" onContextMenu={(e) => (e.preventDefault(), fileMenu(a, e.clientX, e.clientY))}>
              {/* Space on a file shows it in Quick Look, like in the Finder. */}
              <a
                className="file"
                href={attachmentUrl(summary, a.index)}
                download={a.filename}
                title={a.locked ? t('Password-protected: nothing has checked what is in it') : undefined}
                onKeyDown={(e) => onQuickLook && e.key === ' ' && (e.preventDefault(), e.stopPropagation(), onQuickLook(summary, a.index))}
              >
                {a.locked ? <FileLock size={14} aria-label={t('Password-protected')} /> : <Paperclip size={14} />} {a.filename} <span className="muted">{size(a.size)}</span>
              </a>
              {onQuickLook && (
                <button className="icon" title={titled(t('Quick Look'), 'Space')} aria-label={t('Quick Look {file}', { file: a.filename })} onClick={() => onQuickLook(summary, a.index)}>
                  <Eye size={14} />
                </button>
              )}
            </span>
          ))}
          {onSaveAll && message.attachments.length > 1 && (
            <button className="save-all" title={titled(t('Save all {n} attachments in one folder', { n: message.attachments.length }), key('save-attachments'))} onClick={() => onSaveAll(summary)}>
              <Download size={14} /> {t('Save all')}
            </button>
          )}
        </div>
      )}
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
      {hovered && <LinkTip {...hovered} />}
      {asking && <LinkAsk {...asking} onClose={() => setAsking(null)} />}
    </>
  )
}

/** Whether two links are the same URL after normalization; falls back to string equality if either is unparseable. */
export function sameUrl(a: string, b: string) {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

/** Dialog to dismiss a message's warning for good: for this message only, or for all of its sender's mail (`sender` is '' when already trusted). ↵ and Esc keep the warning. */
export function DismissAsk({ sender, listed, onMessage, onSender, onClose }: { sender: string; listed: boolean; onMessage: () => void; onSender: () => void; onClose: () => void }) {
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

/** Tooltip near the pointer showing where the hovered link goes, kept inside the window. */
export function LinkTip({ url, x, y, note }: { url: string; x: number; y: number; note?: boolean }) {
  const tip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x + 14, top: y + 20 })
  useLayoutEffect(() => {
    const box = tip.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    setAt({
      left: Math.max(8, Math.min(x + 14, window.innerWidth - width - 8)),
      top: y + 20 + height > window.innerHeight - 8 ? y - height - 10 : y + 20,
    })
  }, [url, x, y])
  return (
    <div ref={tip} className="link-tip" style={at}>
      {note ? <p className="link-status footnote-tip">{url}</p> : <LinkAddress url={url} className="link-status" />}
    </div>
  )
}

/** A URL with its host in bold and the rest (path, query, hash) muted. */
export function LinkAddress({ url, className }: { url: string; className: string }) {
  let site = url
  let rest = ''
  try {
    const parsed = new URL(url)
    site = parsed.hostname
    rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    // Not a parseable URL: shown as is.
  }
  return (
    <p className={className} title={url}>
      <span className="site">{site}</span>
      <span className="rest">{rest}</span>
    </p>
  )
}

/** Confirmation before opening a link in a suspicious message: shows where it goes (host large) and why to doubt it. ↵ and Esc don't open; opening needs a click, or Tab then ↵. */
export function LinkAsk({ url, reasons, onOpen, onClose }: { url: string; reasons: string[]; onOpen?: () => void; onClose: () => void }) {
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

// Mail is shown with its own styles in a script-free frame; links open in a new window, which the app hands to the browser.
// The frame can't read the app's CSS tokens, so its colors repeat those of styles.css, light and dark.
export const frameStyle = (dark: boolean, size: number) => {
  const [scheme, ink, page, link, line, muted] = dark
    ? ['dark', '#e6ebee', '#12171b', '#8cadf8', '#283038', '#a3aeb5']
    : ['light', '#192127', '#fff', '#245acb', '#e2e7eb', '#525e66']
  // No referrer: allowed remote images mustn't learn the local server's origin and port.
  return `<base target="_blank"><meta name="referrer" content="no-referrer"><style>
  :root { color-scheme: ${scheme}; }
  /* break-word, not anywhere: anywhere lets tables shrink a narrow column to a letter a line. */
  body { margin: 0; padding: 28px 32px; font: ${size}px/1.6 -apple-system, "Helvetica Neue", Arial, sans-serif; color: ${ink}; background: ${page}; overflow-wrap: break-word; }
  /* The padding inside a body as wide as the frame, as Postmark's width: 100% !important makes it, rather than beside it. */
  body { box-sizing: border-box; }
  /* Mail sized to its frame would grow the frame it is measured by, without end. :root outranks the mail's own
     html, body { height: 100% !important }, which comes after. */
  :root, :root > body { height: auto !important; min-height: 0 !important; }
  /* The frame is as tall as the mail: scrolling up and down is the reader's, which a frame able to would take from it. */
  html { overflow-y: hidden !important; }
  img, video { max-width: 100%; height: auto; }
  /* A long line in a pre wraps, as on the blogs that quote prompts in one, rather than shrinking the whole mail to fit it (fitWidth). */
  pre { white-space: pre-wrap; }
  /* An image left off keeps its place as a box, shown on a click. */
  img[data-blocked-src] { display: inline-block; min-width: 24px; min-height: 24px; border-radius: 4px; background: color-mix(in srgb, ${ink} 7%, transparent) url("data:image/svg+xml,${IMAGE_OFF(muted)}") center / 16px no-repeat; vertical-align: middle; cursor: pointer; }
  a { color: ${link}; }
  /* Form controls a feed sends without its site's stylesheet, as Substack's subscribe box. :where keeps them below any
     mail's own rules. */
  :where(input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image], [type=hidden]), button, select, textarea) { margin: 0 .3em .3em 0; padding: .45em .8em; border: 1px solid ${line}; border-radius: 6px; font: inherit; font-size: .9em; line-height: 1.4; color: inherit; background: ${page}; vertical-align: middle; }
  :where(button, input[type=submit], input[type=button], input[type=reset]) { border-color: ${link}; font-weight: 600; color: ${page}; background: ${link}; }
  /* What ⌘F found, and the match gone to (findInPage.ts). */
  ::highlight(find) { background-color: ${link}38; }
  ::highlight(find-current) { background-color: ${link}80; }
  blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid ${line}; color: ${muted}; }
  /* The mail a forward passes on (forwards.tsx), as styles/forwarded.css shows it in plain text. */
  .dispatch-forwarded { margin: 1.2em 0 0; border: 1px solid ${line}; border-radius: 8px; background: color-mix(in srgb, ${ink} 2.5%, ${page}); }
  .dispatch-forwarded:first-child { margin-top: 0; }
  .dispatch-forwarded .dispatch-forwarded { background: ${page}; }
  .dispatch-forwarded-head { display: flex; align-items: flex-start; gap: 10px; padding: 10px 14px; border-bottom: 1px solid ${line}; font-size: 13px; line-height: 1.45; }
  .dispatch-forwarded-avatar { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; font-size: 10.5px; font-weight: 700; background: hsl(var(--hue) ${dark ? '28% 30%' : '55% 88%'}); color: ${ink}; }
  .dispatch-forwarded-who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .dispatch-forwarded-kind { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: ${muted}; }
  .dispatch-forwarded-line { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .dispatch-forwarded-from { font-weight: 600; color: ${ink}; text-decoration: none; }
  a.dispatch-forwarded-from:hover { text-decoration: underline; }
  .dispatch-forwarded-to, .dispatch-forwarded-date { color: ${muted}; }
  .dispatch-forwarded-date { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; }
  .dispatch-forwarded-body { padding: 12px 14px 14px; }
  /* Footnotes, as Substack, Markdown and WordPress mark them: a small raised number in the text, and the notes at the end
     each beside its number, both links to the other (goTo). A sup around a number is undone, as the number raises itself. */
  sup:has(> a[href^="#"]:only-child) { vertical-align: baseline; font-size: 1em; line-height: 0; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"], a.footnote-number) { display: inline-block; min-width: 1.6em; padding: 0 .35em; box-sizing: border-box; border-radius: 999px; background: color-mix(in srgb, ${link} 14%, transparent); font-size: .7em; font-weight: 600; line-height: 1.6; text-align: center; text-decoration: none; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"]) { position: relative; top: -.5em; margin: 0 .15em; }
  .footnote { display: flex; gap: .6em; align-items: baseline; margin: .6em 0; border-radius: 6px; font-size: .9em; color: ${muted}; }
  :not(.footnote) + .footnote { margin-top: 2em; padding-top: 1.2em; border-top: 1px solid ${line}; border-radius: 0; }
  .footnote-content > :first-child { margin-top: 0; }
  .footnote-content > :last-child { margin-bottom: 0; }
  a.dispatch-back { margin-left: .3em; text-decoration: none; }
  /* Where a link in the mail went, for a moment. */
  .dispatch-arrived { animation: dispatch-arrived 1.6s ease-out; }
  @keyframes dispatch-arrived { from { background-color: ${link}40; } }
  /* Mail wider than the frame scrolls under the app's thumb (styles.css). */
  ::-webkit-scrollbar { width: 12px; height: 12px; background: transparent; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb { min-width: 32px; border: 3px solid transparent; border-radius: 999px; background: color-mix(in srgb, ${ink} 24%, transparent); background-clip: padding-box; }
  ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { border-width: 2px; background-color: color-mix(in srgb, ${ink} 45%, transparent); }
</style>`
}

// Lucide's image-off icon in a frame color, for the placeholder box of a blocked image.
export const IMAGE_OFF = (colour: string) =>
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><line x1="13.5" x2="6" y1="13.5" y2="21"/><line x1="18" x2="21" y1="12" y2="15"/><path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>`,
  )

// Mail text size in px for each app text size.
export const FRAME_TEXT = { small: 13, medium: 14, large: 16 }

// Until images are allowed the frame loads nothing from the web; images the message carries as data: URIs still show.
// Images shown one at a time are allowed by their URLs.
export const nothingRemote = (allowed: string[] = []) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:${allowed.map((source) => ` ${source}`).join('')}; style-src 'unsafe-inline'; font-src data:">`

/**
 * Renders mail in its iframe. With images off, remote images stay as boxes (images.ts) and the URLs in `shown` are
 * let through: clicking a box that isn't in a link shows it (`onShowImage`); right-click offers to (`onImage`).
 */
export function MailFrame({
  html,
  remote,
  shown,
  dark,
  onLink,
  onImage,
  onShowImage,
  onOpen,
  onHover,
  onPerson,
  onPersonMenu,
  onReady,
}: {
  html: string
  remote: boolean
  shown?: string[]
  dark: boolean
  onLink?: (url: string, x: number, y: number) => void
  onImage?: (src: string, x: number, y: number, link?: string) => void
  onShowImage?: (src: string) => void
  /** A link was clicked, before it opens; returning true prevents opening because the reader asks first. */
  onOpen?: (url: string) => boolean
  /** The link under the pointer and the pointer's window position; null when the pointer leaves it. */
  onHover?: (url: string | null, x?: number, y?: number, note?: boolean) => void
  /** The sender of a forwarded mail (forwards.tsx) was clicked (`onPerson`) or right-clicked (`onPersonMenu`). */
  onPerson?: Props['onPerson']
  onPersonMenu?: Props['onPersonMenu']
  /** The mail has loaded in the frame, so find can search it. */
  onReady?: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)
  const off = useMemo(() => (remote ? null : imagesOff(html, shown)), [html, remote, shown])
  // The frame sends no referrer (frameStyle); strip the mail's own referrer meta tags, since the last one in a page wins.
  const page = useMemo(() => (dark ? darken(off?.html ?? html) : (off?.html ?? html)).replace(/<meta\b[^<>]*\bname\s*=\s*["']?referrer\b[^<>]*>/gi, ''), [html, off, dark])
  const size = FRAME_TEXT[useAppearance().textSize ?? 'medium']
  const srcDoc = (off ? nothingRemote(off.allowed) : '') + frameStyle(dark, size) + page
  // Documents whose size the frame already follows.
  const fitted = useRef(new WeakSet<Document>())

  // The frame's load event waits for every image, which can take long from a slow site. So the size starts following
  // the mail as soon as its document is parsed, and grows as images arrive.
  useEffect(() => {
    const before = frame.current?.contentDocument
    let next = requestAnimationFrame(function check() {
      const doc = frame.current?.contentDocument
      if (doc && doc !== before && doc.URL === 'about:srcdoc' && doc.readyState !== 'loading') fit()
      else next = requestAnimationFrame(check)
    })
    return () => cancelAnimationFrame(next)
  }, [srcDoc])

  /** Sets the frame height to the mail's. A page is never shorter than its frame, so mail shorter than the frame is
   * measured by its own box, rounded up (a fraction of a pixel short would scroll). */
  function measure() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    fitWidth(doc)
    const own = Math.ceil(doc.documentElement.getBoundingClientRect().height)
    setHeight(own < frame.current!.clientHeight ? own : Math.max(own, doc.documentElement.scrollHeight))
  }

  function fit() {
    const doc = frame.current?.contentDocument
    if (!doc?.body || fitted.current.has(doc)) return
    fitted.current.add(doc)
    keepHeights(doc)
    backArrows(doc)
    linkText(doc)
    opensOutside(doc)
    // Re-measure whenever the mail changes size: an image or font arrives, or the frame narrows and text wraps.
    const view = doc.defaultView as (Window & typeof globalThis) | null
    if (view?.ResizeObserver) new view.ResizeObserver(measure).observe(doc.body)
    else measure()
    // Forwards keys typed while the mail has focus to the app's shortcuts, except keys typed into a field in the mail
    // (a survey's), which the window would otherwise see as coming from no field. Caps Lock is passed as `modifierCapsLock`.
    doc.onkeydown = (e) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return
      const { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable } = e
      const modifierCapsLock = e.getModifierState?.('CapsLock')
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable, modifierCapsLock }))
    }
    // Right-clicking a blocked image or a link shows its menu at the pointer's window position; elsewhere no menu.
    doc.oncontextmenu = (e) => {
      const target = e.target as Element | null
      const link = target?.closest?.('a[href]:not([href^="#"])') as HTMLAnchorElement | null
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      const at = frame.current!.getBoundingClientRect()
      if (link?.matches('.dispatch-forwarded-from') && onPersonMenu) (e.preventDefault(), onPersonMenu(personOf(link), { x: at.left + e.clientX, y: at.top + e.clientY }))
      else if (image && onImage) (e.preventDefault(), onImage(image, at.left + e.clientX, at.top + e.clientY, link?.href))
      else if (link && onLink) (e.preventDefault(), onLink(link.href, at.left + e.clientX, at.top + e.clientY))
    }
    // Clicking a blocked image shows it, unless it is inside a link, which opens as it would with the image loaded.
    doc.onclick = (e) => {
      const target = e.target as Element | null
      // A link to a place in the mail (a footnote, or the way back from it) scrolls there; left alone it would load the
      // app's own page in the frame.
      const place = target?.closest?.('a[href^="#"]')
      if (place) return void (e.preventDefault(), goTo(doc, place.getAttribute('href')!.slice(1)))
      const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link?.matches('.dispatch-forwarded-from') && onPerson) return void (e.preventDefault(), onPerson(personOf(link)))
      if (link && onOpen?.(link.href)) return void e.preventDefault()
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      if (image && onShowImage && !link) (e.preventDefault(), onShowImage(image))
    }
    // A middle click opens a link in a new window without a click event, so the reader's confirmation is applied here too.
    doc.onauxclick = (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && e.button === 1 && onOpen?.(link.href)) e.preventDefault()
    }
    // Reports the link under the pointer (or a footnote's text) for the reader to show.
    doc.onmousemove = (e) => {
      const at = frame.current!.getBoundingClientRect()
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      const href = link?.getAttribute('href') ?? ''
      if (link?.matches('[role="doc-noteref"], .footnote-anchor, .footnote-ref, sup > a[href^="#"]') && href.startsWith('#')) {
        let id = href.slice(1)
        try { id = decodeURIComponent(id) } catch {}
        const place = doc.getElementById(id)
        const content = place?.closest('.footnote')?.querySelector('.footnote-content') ?? place
        const note = content?.cloneNode(true) as Element | undefined
        note?.querySelectorAll('[role="doc-backlink"], .footnote-backref, .reversefootnote, .dispatch-back').forEach((back) => back.remove())
        onHover?.(note?.textContent?.trim() || null, at.left + e.clientX, at.top + e.clientY, true)
      } else onHover?.(href.startsWith('#') ? null : link?.href ?? null, at.left + e.clientX, at.top + e.clientY)
    }
    doc.documentElement.onmouseleave = () => onHover?.(null)
    onReady?.()
  }

  // Chromium answers the mail's prefers-color-scheme from the frame's own color-scheme, not its document's; left to
  // inherit the app's, mail shown as sent in the dark scheme would still take its dark styles.
  return (
    <iframe
      ref={frame}
      className="mail"
      title={t('Message')}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height, colorScheme: dark ? 'dark' : 'light' }}
      onLoad={fit}
    />
  )
}

/** Scrolls to the element a `#id` link names (centered in the reader) and highlights it briefly: a whole footnote rather than just its number. */
export function goTo(doc: Document, id: string) {
  let name = id
  try {
    name = decodeURIComponent(id)
  } catch {}
  const place = name ? (doc.getElementById(name) ?? doc.getElementsByName(name)[0]) : null
  if (!place) return
  const reducedMotion = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  place.scrollIntoView?.({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
  const highlighted = place.closest('.footnote') ?? place
  highlighted.classList.remove('dispatch-arrived')
  void (highlighted as HTMLElement).offsetWidth
  highlighted.classList.add('dispatch-arrived')
}

/** Makes every link in the mail open in a new window (which the app hands to the browser), whatever target the mail names:
 * `_self` or a frame name would load the page inside the reader. */
export function opensOutside(doc: Document) {
  for (const link of doc.querySelectorAll('a[href], area[href]')) if (!link.getAttribute('href')!.startsWith('#')) link.setAttribute('target', '_blank')
}

/** Substack footnotes only link back from their numbers; adds a ↩ link at the end of each note, like Markdown footnotes have. */
export function backArrows(doc: Document) {
  for (const note of doc.querySelectorAll('.footnote')) {
    const number = note.querySelector(':scope > a.footnote-number[href^="#"]')
    if (!number || note.querySelector('a.dispatch-back, a.footnote-backref, a[role="doc-backlink"]')) continue
    const back = doc.createElement('a')
    back.className = 'dispatch-back'
    back.href = number.getAttribute('href')!
    back.textContent = '↩'
    back.setAttribute('aria-label', t('Back to the text'))
    const content = note.querySelector('.footnote-content') ?? note
    ;(content.lastElementChild ?? content).append(back)
  }
}

// Minimum zoom: mail wider than this shrinks no further and scrolls sideways, since smaller text would be unreadable.
export const SMALLEST = 0.5

/** Shrinks mail laid out wider than its frame (newsletters' fixed-width tables) to fit, like Gmail's apps, instead of
 * scrolling sideways. Measured at natural size each time, adding the right padding that overflow leaves out. */
export function fitWidth(doc: Document) {
  const root = doc.documentElement
  doc.body.style.zoom = ''
  const wide = root.scrollWidth + (parseFloat(doc.defaultView?.getComputedStyle(doc.body).paddingRight ?? '') || 0)
  if (root.scrollWidth > root.clientWidth + 1) doc.body.style.zoom = String(Math.max(root.clientWidth / wide, SMALLEST))
}

/** Keeps the height of images sized by height alone (GitHub's avatars: `height="60"` with `width: auto`). The frame's
 * `height: auto`, which keeps shrunk images in proportion, would otherwise show them at their file size. */
export function keepHeights(doc: Document) {
  for (const img of doc.images) {
    const height = img.getAttribute('height')?.trim()
    if (!height || !/^\d+(?:\.\d+)?(?:px)?$/.test(height) || img.style.height) continue
    if (img.hasAttribute('width') && img.style.width !== 'auto') continue
    img.style.height = `${parseFloat(height)}px`
  }
}
