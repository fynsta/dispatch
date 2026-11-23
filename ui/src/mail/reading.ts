// Helpers shared by the reader and the message body: link commands, host names and image permissions.
import { useState, type MouseEvent } from 'react'
import { domainOf } from '../../../server/text/addresses.ts'
import { organisationOf } from '../../../server/net/hosts.ts'
import { FEEDS } from '../../../server/mail/listed.ts'
import { browse } from '../browser'
import { titled } from '../keys'
import { parseMailto } from '../../../server/mail/mailto.ts'
import type { Command } from '../components/Palette'
import { t } from '../i18n'
import { toClipboard } from '../clipboard'
import type { Message, Summary } from '../../../server/api/mail.js'

/**
 * A link's right-click menu: open it like a click, open it the opposite way (in front of or behind Dispatch, where the
 * browser can be kept behind), and copy the link (or the address of a mailto: link).
 */
export function linkCommands(url: string, onOpenLink?: (url: string) => void, onOpenAs?: (url: string, behind: boolean) => void, opensBehind = false, beforeOpen?: (open: () => void) => boolean): Command[] {
  const group = t('Link')
  const address = /^mailto:/i.test(url) ? parseMailto(url).to : ''
  const other = opensBehind ? { id: 'link-front', label: t('Open in front') } : { id: 'link-behind', label: t('Open behind Dispatch') }
  const guarded = (open: () => void) => () => { if (!beforeOpen?.(open)) open() }
  return [
    ...(address ? [] : [{ id: 'link-open', label: t('Open link'), group, run: guarded(() => (onOpenLink ?? browse)(url)) }]),
    ...(address || !onOpenAs ? [] : [{ ...other, group, run: guarded(() => onOpenAs(url, !opensBehind)) }]),
    { id: 'link-copy', label: address ? t('Copy address') : t('Copy link'), group, run: () => void toClipboard(address || url) },
  ]
}

/** A link to a web page: a click opens it as `onOpenLink` does (else in the browser), and a right-click calls `onMenu`. */
export const pageLink = (url: string, browserKey: string | undefined, onOpenLink: ((url: string) => void) | undefined, onMenu: (e: MouseEvent) => void) => ({
  href: url,
  target: '_blank',
  rel: 'noopener noreferrer',
  title: titled(t('Open in the browser'), browserKey),
  onClick: (e: MouseEvent) => onOpenLink && (e.preventDefault(), onOpenLink(url)),
  onContextMenu: onMenu,
})

/**
 * Decides whose remote images show (reader, printing, reply quotes): every message's when Settings → Privacy says
 * `always`; otherwise messages the user clicked Show on (for this session), senders or domains always allowed
 * (`imagesFrom`, which `allow` adds to), the user's own organisation, and feed items.
 */
export type Images = {
  shows: (summary: Summary, message: Message) => boolean
  /** Whose images to ask about: the first of the forwarded mail's sender and the message's that isn't allowed; '' if none. */
  asks: (summary: Summary, message: Message) => string
  show: (id: string) => void
  allow: (address: string) => void
}

export function useImages(always: boolean, imagesFrom: string[], own: string[], allow: (address: string) => void): Images {
  const [shown, setShown] = useState(new Set<string>())
  // A forward's images are mostly the forwarded mail's, whose sender is the one a tracker would tell.
  const whose = (summary: Summary, message: Message) => [summary.origin?.address, message.from.address].flatMap((a) => (a ? [a.toLowerCase()] : []))
  const asks = (summary: Summary, message: Message) => (always ? '' : (whose(summary, message).find((address) => !imagesAllowed(address, imagesFrom, own)) ?? ''))
  return {
    // Feed items always show images: the user follows the site, and pictures are much of what it posts.
    shows: (summary, message) => shown.has(summary.id) || summary.accountId === FEEDS || (!!message.from.address && !asks(summary, message)),
    asks,
    show: (id) => setShown((all) => new Set(all).add(id)),
    allow,
  }
}

/** The part of a sender's address after the @; empty for a feed's address (which has none). */
export const senderDomain = (address: string) => (address.includes('@') ? domainOf(address) : '')

/**
 * Whether images from `address` always show: the address itself or its domain (stored as `@domain`) is allowed, or it
 * is one of the user's `own` addresses or at their organisation.
 */
export const imagesAllowed = (address: string, imagesFrom: string[], own: string[]) =>
  !!address &&
  (imagesFrom.includes(address) ||
    own.includes(address) ||
    (!!senderDomain(address) && imagesFrom.includes(`@${senderDomain(address)}`)) ||
    (!!organisationOf(address) && own.some((mine) => organisationOf(mine) === organisationOf(address))))
