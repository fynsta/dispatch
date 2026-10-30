import { ArrowUpRight, Download, Ellipsis, Eye, FileLock, Globe, ImageOff, Lock, Moon, Paperclip, ShieldAlert, ShieldCheck, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { attachmentUrl, feedPageIconUrl, type Message, type Person, type Security, type Summary } from '../api'
import { Translation } from '../ai/Translation'
import { useAppearance, useDarkScheme } from './appearance'
import type { Bodies } from './bodies'
import { ContextMenu } from '../components/ContextMenu'
import { darken } from './dark'
import type { Command } from '../components/Palette'
import { BounceCard } from './Bounce'
import { FlightsCard } from './Flights'
import { HotelsCard } from './Hotels'
import { CodeCard } from './Code'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import { MessageInvite } from '../calendar/Invite'
import { t, tn, tx } from '../i18n'
import { titled, useKey } from '../keys'
import { trimQuote, trimTextQuote } from './quotes'
import { ForwardedText, markForwards, personOf } from './forwards'
import { imagesOff, trackersBy, trackersIn, withoutTrackers } from './images'
import type { Props } from './Reader'
import { domainOf, hostOf, imagesOn, linkCommands, size } from './reading'

function PageIcon({ uid, fallback = false }: { uid: number; fallback?: boolean }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [uid])
  if (failed) return fallback ? <Globe size={18} className="linked-page-icon" /> : null
  return <img className="page-icon" src={feedPageIconUrl(uid)} alt="" onError={() => setFailed(true)} />
}

/**
 * That a message was encrypted, in a quiet line while that holds; what doesn't hold, a signature or what couldn't be
 * decrypted, as a caution.
 */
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

/** One message's body and attachments, shown at once where it was fetched ahead, else fetched as it opens. */
export function MessageBody({
  summary,
  bodies,
  safetyVersion,
  imagesFrom,
  dismissed,
  trustedSenders,
  onDismiss,
  imagesShown,
  onShowImages,
  translated,
  onOriginal,
  isOwn,
  onLoaded,
  onTrust,
  onQuickLook,
  onSaveAll,
  onOpenLink,
  onOpenAs,
  opensBehind,
  onShowInvite,
  onInvite,
  onRemoveInvite,
  calendarVersion,
  onFindMail,
  onShowEvent,
  onAddEvent,
  onPerson,
  onPersonMenu,
  onShown,
}: {
  summary: Summary
  bodies: Bodies
  safetyVersion: Props['safetyVersion']
  imagesFrom: string[]
  dismissed: string[]
  trustedSenders: string[]
  onDismiss: Props['onDismiss']
  imagesShown: boolean
  onShowImages: () => void
  /** Whether it shows translated, and what goes back to the message as it came. */
  translated: boolean
  onOriginal: () => void
  isOwn: (p: Person) => boolean
  onLoaded: Props['onLoaded']
  onTrust: Props['onTrust']
  onQuickLook: Props['onQuickLook']
  onSaveAll: Props['onSaveAll']
  onOpenLink: Props['onOpenLink']
  onOpenAs: Props['onOpenAs']
  opensBehind: Props['opensBehind']
  onShowInvite: Props['onShowInvite']
  onInvite: Props['onInvite']
  onRemoveInvite: Props['onRemoveInvite']
  calendarVersion: Props['calendarVersion']
  onFindMail: Props['onFindMail']
  onShowEvent: Props['onShowEvent']
  onAddEvent: Props['onAddEvent']
  /** Who sent the mail a forward passes on, clicked or right-clicked. */
  onPerson?: Props['onPerson']
  onPersonMenu?: Props['onPersonMenu']
  /** The mail in a frame is in, for find to look in it. */
  onShown?: () => void
}) {
  const key = useKey()
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const dark = useDarkScheme()
  // In the dark scheme HTML mail shows in dark colours, or as it was sent, when its own look is wanted or set to be.
  const [original, setOriginal] = useState(useAppearance().darkMail === false)
  // Its trackers, which never load, and its HTML without them; see images.ts.
  const trackers = useMemo(() => (message?.html ? trackersIn(message.html) : []), [message])
  const html = useMemo(() => message?.html && withoutTrackers(message.html, trackers), [message, trackers])
  // Images from the web shown one at a time while the rest are off, for now.
  const [shownOne, setShownOne] = useState<string[]>([])
  const showOne = (src: string) => setShownOne((shown) => (shown.includes(src) ? shown : [...shown, src]))
  // The earlier messages it quotes at its end, behind ••• until asked for; see quotes.ts.
  const [whole, setWhole] = useState(false)
  const trimmed = useMemo(() => message && (html ? trimQuote(html, message.subject) : trimTextQuote(message.text, message.subject)), [message, html])
  // The mail a forward passes on, as a card; see forwards.tsx.
  const shownHtml = useMemo(() => {
    const shown = (!whole && trimmed) || html
    return shown && (markForwards(shown, message?.subject ?? '', isOwn) ?? shown)
  }, [html, trimmed, whole])
  // The right-click menu of a file or a link in the message, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // The link the pointer is on, whose address shows at the reader's foot, and one clicked that asks before it opens.
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const hover = (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null)
  const [asking, setAsking] = useState<{ url: string; reasons: string[]; onOpen?: () => void } | null>(null)
  const [dismissing, setDismissing] = useState(false)
  // Dismissal hides a message's note. Current URL reputation evidence still guards its links.
  // Trusting the sender keeps authentication failures and warnings about forwarded messages visible.
  const from = message?.from.address?.toLowerCase() ?? ''
  const senderTrusted = Boolean(from) && trustedSenders.includes(from)
  const dismissedHere = Boolean(message?.messageId && dismissed.includes(message.messageId))
  const hints = !message || dismissedHere ? [] : senderTrusted ? (message.whenTrusted ?? []) : (message.hints ?? [])
  const deceptive = !message || dismissedHere || senderTrusted ? [] : (message.deceptive ?? [])
  // Identity trust and per-message dismissals never erase current URL reputation evidence.
  const unsafeLinks = (message?.unsafeLinks ?? []).filter((link) => link.expires > Date.now())
  const shownUnsafeLinks = dismissedHere ? [] : unsafeLinks
  const reputationReason = (link: NonNullable<Message['unsafeLinks']>[number]) => t('{source} lists {url} as a phishing link.', { source: link.source, url: link.url })

  /**
   * What makes a web link worth asking about before it opens: its text being an address on another site, and the message's
   * reasons to doubt where it came from. Asks, and says whether it did.
   */
  function askFirst(url: string, onOpen?: () => void) {
    if (!message || !/^https?:/i.test(url)) return false
    const said = deceptive.find((d) => sameUrl(d.href, url))
    const listed = unsafeLinks.filter((link) => link.expires > Date.now() && sameUrl(link.href, url)).map(reputationReason)
    const reasons = [...listed, ...(said ? [t('The link says {says}, but goes to {goes}.', { says: said.says, goes: said.goes })] : []), ...hints]
    if (!reasons.length) return false
    setAsking({ url, reasons, onOpen })
    return true
  }

  /** A file: Quick Look, Save…, and Save all where the message has more files. */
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

  /** An image left off: show it alone, or copy its address; and the link it is in, if it is in one. */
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

  useEffect(() => {
    let current = true
    // What a feed sent shows while its article is fetched, and the article once it is.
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
  }, [summary.id, safetyVersion])

  if (error) return <div className="error">{error}</div>
  if (!message)
    return (
      <div className="empty small-empty">
        <span className="spinner" />
      </div>
    )
  const sender = message.from.address?.toLowerCase() ?? ''
  const trusted = imagesShown || imagesOn(summary, message, imagesFrom)
  const domain = domainOf(sender)
  // A post about a page elsewhere leads there, by a card as wide as the post, as that page is what it is about; its
  // title leads to the post.
  const page = message.external ?? message.link
  const where = message.external ? message.external.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '') : ''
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
            <span className="host">{hostOf(message.external)}</span>
            {where !== hostOf(message.external) && <span className="address">{where}</span>}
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
                  {hostOf(page)}
                </span>
              ),
            })}
            <ArrowUpRight size={14} />
          </a>
        )
      )}
      {message.action && (
        <a className="item-link" href={message.action.url} target="_blank" rel="noopener noreferrer" title={titled(message.action.url, key('browser'))} onContextMenu={(e) => (e.preventDefault(), linkMenu(message.action!.url, e.clientX, e.clientY))}>
          {tx('{action} on {site}', { action: message.action.name || t('View page'), site: <span key="site" className="host">{hostOf(message.action.url)}</span> })}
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
      {message.mark && <p className="images-off" role="note">{t('Your mail provider validated a brand mark for {domain}.', { domain: message.mark.domain })}</p>}
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onFound={onInvite} onRemove={onRemoveInvite} version={calendarVersion} />
      {message.code && !summary.draft && <CodeCard code={message.code} />}
      {message.flights && !summary.draft && <FlightsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvent={onAddEvent} />}
      {message.hotels && !summary.draft && <HotelsCard message={message} summary={summary} version={calendarVersion ?? 0} onShowEvent={onShowEvent} onAddEvent={onAddEvent} />}
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onFindMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onFindMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {html && !trusted && !summary.draft && !isOwn(message.from) && hasRemoteContent(html) ? (
        <div className="images-off">
          <ImageOff size={15} />
          <span>{t('Images are off to prevent tracking.')}</span>
          {trackers.length > 0 && <Trackers trackers={trackers} />}
          <span className="spacer" />
          <button className="link" onClick={onShowImages}>
            {t('Show')}
          </button>
          {sender && (
            <button className="link" title={t('Always show images from {sender}', { sender })} onClick={() => onTrust(sender)}>
              {t('Allow sender')}
            </button>
          )}
          {domain && (
            <button className="link" title={t('Always show images from anyone at {domain}', { domain })} onClick={() => onTrust(`@${domain}`)}>
              {t('Allow domain')}
            </button>
          )}
        </div>
      ) : (
        trackers.length > 0 && (
          <div className="images-off">
            <ShieldCheck size={15} />
            <Trackers trackers={trackers} />
          </div>
        )
      )}
      {translated ? (
        <Translation summary={summary} onOriginal={onOriginal}>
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
      {trimmed && !translated && (
        <button className="trimmed" title={whole ? t('Hide quoted text') : t('Show quoted text')} aria-label={whole ? t('Hide quoted text') : t('Show quoted text')} aria-expanded={whole} onClick={() => setWhole(!whole)}>
          <Ellipsis size={16} />
        </button>
      )}
      {message.attachments.length > 0 && (
        <div className="files">
          {message.attachments.map((a) => (
            <span key={a.index} className="attachment" onContextMenu={(e) => (e.preventDefault(), fileMenu(a, e.clientX, e.clientY))}>
              {/* Space on a file, as in the Finder, shows it in Quick Look. */}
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

/** Whether two links are the same address, as the browser writes them. */
export function sameUrl(a: string, b: string) {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

/**
 * Dismissing a message's warning for good: for this message alone, or for all its sender's mail (`sender`, '' where it is
 * trusted already). Keeping it is what ↵ and Esc do.
 */
export function DismissAsk({ sender, listed, onMessage, onSender, onClose }: { sender: string; listed: boolean; onMessage: () => void; onSender: () => void; onClose: () => void }) {
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => keep.current?.focus(), [])
  const then = (act: () => void) => () => (onClose(), act())
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div
        className="sheet confirm alarm"
        role="alertdialog"
        aria-label={t('Dismiss this warning for good?')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}
      >
        <h2>
          <ShieldAlert size={20} /> {t('Dismiss this warning for good?')}
        </h2>
        <p className="muted">
          {listed
            ? t('Hide this note for this message. Listed links will still ask before opening.')
            : sender
            ? t('Only if you know who sent it. Trusting {sender} hides the warnings on all their mail.', { sender })
            : t('Only if you know who sent it. The warning won’t show again, and the message’s links will open without asking.')}
        </p>
        <div className="confirm-actions">
          <button className="ghost danger" onClick={then(onMessage)}>
            {t('This message only')}
          </button>
          {sender && (
            <button className="ghost danger" onClick={then(onSender)}>
              {t('Always trust {sender}', { sender })}
            </button>
          )}
          <button ref={keep} className="primary" onClick={onClose}>
            {t('Keep warning')} <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}

/** Where the link under the pointer goes, beside the pointer, kept inside the window. */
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

/** A web address with its site in bold and the rest of it quieter, as a browser shows where a link goes. */
export function LinkAddress({ url, className }: { url: string; className: string }) {
  let site = url
  let rest = ''
  try {
    const parsed = new URL(url)
    site = parsed.hostname
    rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    // Not an address the browser reads: shown as it is.
  }
  return (
    <p className={className} title={url}>
      <span className="site">{site}</span>
      <span className="rest">{rest}</span>
    </p>
  )
}

/**
 * Asked before a link in a message with reasons to doubt it opens: where it goes, its site large, and why to doubt it.
 * Not opening is what ↵ and Esc do; opening takes a click, or Tab and ↵.
 */
export function LinkAsk({ url, reasons, onOpen, onClose }: { url: string; reasons: string[]; onOpen?: () => void; onClose: () => void }) {
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => no.current?.focus(), [])
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div
        className="sheet confirm alarm link-ask"
        role="alertdialog"
        aria-label={t('Open this link?')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}
      >
        <h2>
          <ShieldAlert size={20} /> {t('Open this link?')}
        </h2>
        <p className="link-goes">{t('It goes to')}</p>
        <LinkAddress url={url} className="link-where" />
        <div className="link-why">
          {reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
        <div className="confirm-actions">
          <button className="ghost danger" onClick={() => { onClose(); if (onOpen) onOpen(); else window.open(url, '_blank', 'noreferrer') }}>
            {t('Open anyway')}
          </button>
          <button ref={no} className="primary" onClick={onClose}>
            {t('Don’t open')} <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}

/** How many trackers mail had, which never load, with who they count opened mail for when pointed at. */
export function Trackers({ trackers }: { trackers: Parameters<typeof trackersBy>[0] }) {
  const by = trackersBy(trackers)
  return (
    <span className="trackers" title={t('Never loaded, even with images shown: {names}', { names: by.join(', ') })}>
      {tn(by.length, '{n} tracker blocked', '{n} trackers blocked')}
    </span>
  )
}

/** Whether mail would load anything from the web: images, backgrounds, styles or fonts, any of which can tell the sender it was opened. */
export const hasRemoteContent = (html: string) =>
  // Blanks and a quote are each matched one way only, so that long runs of blanks cost no more than their length.
  /\b(?:src|srcset|background|poster)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|<link\b[^<>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i.test(html)

// Mail is shown with its own styles in a frame without scripts; links open in a new window, which the app hands to the browser.
// The frame cannot read the app's tokens, so its colours repeat those of styles.css, light and dark.
export const frameStyle = (dark: boolean, size: number) => {
  const [scheme, ink, page, link, line, muted] = dark
    ? ['dark', '#e6ebee', '#12171b', '#8cadf8', '#283038', '#a3aeb5']
    : ['light', '#192127', '#fff', '#245acb', '#e2e7eb', '#525e66']
  // No referrer: images the user allows must not learn the local server's origin and port.
  return `<base target="_blank"><meta name="referrer" content="no-referrer"><style>
  :root { color-scheme: ${scheme}; }
  /* break-word, not anywhere: anywhere lets tables shrink a narrow column to a letter a line. */
  body { margin: 0; padding: 28px 32px; font: ${size}px/1.6 -apple-system, "Helvetica Neue", Arial, sans-serif; color: ${ink}; background: ${page}; overflow-wrap: break-word; }
  /* The padding inside a body as wide as the frame, as Postmark's width: 100% !important makes it, rather than beside it. */
  body { box-sizing: border-box; }
  /* Mail sized to its frame would grow the frame it is measured by, without end. */
  html, body { height: auto !important; min-height: 0 !important; }
  /* The frame is as tall as the mail: scrolling up and down is the reader's, which a frame able to would take from it. */
  html { overflow-y: hidden !important; }
  img, video { max-width: 100%; height: auto; }
  /* An image left off keeps its place as a box, shown on a click. */
  img[data-blocked-src] { display: inline-block; min-width: 24px; min-height: 24px; border-radius: 4px; background: color-mix(in srgb, ${ink} 7%, transparent) url("data:image/svg+xml,${IMAGE_OFF(muted)}") center / 16px no-repeat; vertical-align: middle; cursor: pointer; }
  a { color: ${link}; }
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

// Lucide's image-off, in a colour of the frame's, for the box of an image left off.
export const IMAGE_OFF = (colour: string) =>
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><line x1="13.5" x2="6" y1="13.5" y2="21"/><line x1="18" x2="21" y1="12" y2="15"/><path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>`,
  )

// The size of mail's text, with the app's.
export const FRAME_TEXT = { small: 13, medium: 14, large: 16 }

// Until images are allowed, the frame loads nothing from the web; what the message carries itself, as data: URIs, still shows.
// Images shown one at a time are let through by their addresses.
export const nothingRemote = (allowed: string[] = []) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:${allowed.map((source) => ` ${source}`).join('')}; style-src 'unsafe-inline'; font-src data:">`

/**
 * Mail in its frame. With images off, those from the web stay as boxes (images.ts), and `shown` are let through one by
 * one: a click on a box not in a link shows it (`onShowImage`), a right-click offers to (`onImage`).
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
  /** A link clicked, before it opens; true keeps it from opening, as the reader asks about it first. */
  onOpen?: (url: string) => boolean
  /** The link the pointer is on, and where the pointer is in the window, or null when it leaves it. */
  onHover?: (url: string | null, x?: number, y?: number, note?: boolean) => void
  /** The sender of a mail forwarded in it (forwards.tsx), clicked or right-clicked. */
  onPerson?: Props['onPerson']
  onPersonMenu?: Props['onPersonMenu']
  /** The mail is in the frame, to be looked in. */
  onReady?: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)
  const off = useMemo(() => (remote ? null : imagesOff(html, shown)), [html, remote, shown])
  // The frame sends no referrer (frameStyle); the mail may not say otherwise, as the last such tag in a page wins.
  const page = useMemo(() => (dark ? darken(off?.html ?? html) : (off?.html ?? html)).replace(/<meta\b[^<>]*\bname\s*=\s*["']?referrer\b[^<>]*>/gi, ''), [html, off, dark])
  const size = FRAME_TEXT[useAppearance().textSize ?? 'medium']
  const srcDoc = (off ? nothingRemote(off.allowed) : '') + frameStyle(dark, size) + page
  // The documents the frame's size already follows.
  const fitted = useRef(new WeakSet<Document>())

  // The frame's load waits for every image, which from a slow site comes long after the text: its size follows the mail
  // as soon as the mail is read, and the images grow it as they arrive.
  useEffect(() => {
    const before = frame.current?.contentDocument
    let next = requestAnimationFrame(function check() {
      const doc = frame.current?.contentDocument
      if (doc && doc !== before && doc.URL === 'about:srcdoc' && doc.readyState !== 'loading') fit()
      else next = requestAnimationFrame(check)
    })
    return () => cancelAnimationFrame(next)
  }, [srcDoc])

  /** The mail's height: a page is never shorter than its frame, so mail shorter than the frame is measured by its own box,
   * rounded up, as a fraction of a pixel short would scroll. */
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
    // Measured again whenever the mail changes size: an image or a font arrives, or the frame narrows and its text wraps.
    const view = doc.defaultView as (Window & typeof globalThis) | null
    if (view?.ResizeObserver) new view.ResizeObserver(measure).observe(doc.body)
    else measure()
    // Keys typed while the mail has focus still reach the app's shortcuts, but not those typed into a field in it (a
    // survey's): the window would see them from no field. Caps Lock goes along, as the event's own init has no place for it.
    doc.onkeydown = (e) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return
      const { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable } = e
      const modifierCapsLock = e.getModifierState?.('CapsLock')
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable, modifierCapsLock }))
    }
    // A right-click on an image left off or a link in the mail shows its menu, at the pointer's place in the window;
    // elsewhere it shows none.
    doc.oncontextmenu = (e) => {
      const target = e.target as Element | null
      const link = target?.closest?.('a[href]:not([href^="#"])') as HTMLAnchorElement | null
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      const at = frame.current!.getBoundingClientRect()
      if (link?.matches('.dispatch-forwarded-from') && onPersonMenu) (e.preventDefault(), onPersonMenu(personOf(link), { x: at.left + e.clientX, y: at.top + e.clientY }))
      else if (image && onImage) (e.preventDefault(), onImage(image, at.left + e.clientX, at.top + e.clientY, link?.href))
      else if (link && onLink) (e.preventDefault(), onLink(link.href, at.left + e.clientX, at.top + e.clientY))
    }
    // A click on an image left off shows it, unless it is a link, which opens as it would with the image there.
    doc.onclick = (e) => {
      const target = e.target as Element | null
      // A link to a place in the mail, as a footnote and the way back from it are, goes there; in the frame it would load
      // the app's own page.
      const place = target?.closest?.('a[href^="#"]')
      if (place) return void (e.preventDefault(), goTo(doc, place.getAttribute('href')!.slice(1)))
      const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link?.matches('.dispatch-forwarded-from') && onPerson) return void (e.preventDefault(), onPerson(personOf(link)))
      if (link && onOpen?.(link.href)) return void e.preventDefault()
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      if (image && onShowImage && !link) (e.preventDefault(), onShowImage(image))
    }
    // A middle click on a link opens it in a window of its own, with no click to ask first; the reader asks for it as well.
    doc.onauxclick = (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && e.button === 1 && onOpen?.(link.href)) e.preventDefault()
    }
    // Where the link under the pointer goes, for the reader to show.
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

  return (
    <iframe
      ref={frame}
      className="mail"
      title={t('Message')}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height }}
      onLoad={fit}
    />
  )
}

/** The place in the mail a link to `#id` names, scrolled to the middle of the reader, and shown there for a moment: a
 * footnote as a whole, rather than its number. */
export function goTo(doc: Document, id: string) {
  let name = id
  try {
    name = decodeURIComponent(id)
  } catch {}
  const place = name ? (doc.getElementById(name) ?? doc.getElementsByName(name)[0]) : null
  if (!place) return
  const still = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  place.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  const shown = place.closest('.footnote') ?? place
  shown.classList.remove('dispatch-arrived')
  void (shown as HTMLElement).offsetWidth
  shown.classList.add('dispatch-arrived')
}

/** Every link of the mail opens in a window of its own, which the app hands to the browser, whatever target the mail names:
 * `_self` or a frame's name would load the page inside the reader instead. */
export function opensOutside(doc: Document) {
  for (const link of doc.querySelectorAll('a[href], area[href]')) if (!link.getAttribute('href')!.startsWith('#')) link.setAttribute('target', '_blank')
}

/** Substack's notes go back to the text only from their numbers: each gets a ↩ at its end too, as Markdown's notes have. */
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

// Mail wider than this shrinks no further, and scrolls sideways instead, as its text would be too small to read.
export const SMALLEST = 0.5

/** Mail laid out wider than its frame, as newsletters' tables of fixed width are, shrunk to fit it as Gmail's apps do,
 * rather than scrolled sideways. Measured at its own size each time, with the margin on its right that overflow leaves out. */
export function fitWidth(doc: Document) {
  const root = doc.documentElement
  doc.body.style.zoom = ''
  const wide = root.scrollWidth + (parseFloat(doc.defaultView?.getComputedStyle(doc.body).paddingRight ?? '') || 0)
  if (root.scrollWidth > root.clientWidth + 1) doc.body.style.zoom = String(Math.max(root.clientWidth / wide, SMALLEST))
}

/** Images sized by their height alone, as GitHub's avatars are (`height="60"` with `width: auto`), keep that height: the
 * frame's `height: auto`, there so a shrunk image keeps its shape, would otherwise show them as large as the files are. */
export function keepHeights(doc: Document) {
  for (const img of doc.images) {
    const height = img.getAttribute('height')?.trim()
    if (!height || !/^\d+(?:\.\d+)?(?:px)?$/.test(height) || img.style.height) continue
    if (img.hasAttribute('width') && img.style.width !== 'auto') continue
    img.style.height = `${parseFloat(height)}px`
  }
}

// A web address in text, without the punctuation after it.
const ADDRESS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g

/** Web addresses HTML mail writes as text, as the ESTA's mail does, as links, but none in a link, a field or a script. */
export function linkText(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (/https?:\/\//.test(node.nodeValue!) && !node.parentElement?.closest('a, button, textarea, select, script, style, title, [contenteditable]')) texts.push(node as Text)
  for (const node of texts) {
    const parts = node.nodeValue!.split(ADDRESS)
    node.replaceWith(
      ...parts.map((part, i) => {
        if (!(i % 2)) return part
        const link = doc.createElement('a')
        link.href = part
        link.textContent = part
        return link
      }),
    )
  }
}

/** Text with its web addresses as links, which open in the browser. */
export function linkify(text: string) {
  return text.split(ADDRESS).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  )
}
