// What the reader and the message body share: a link's commands and site, whether images show, a file's size.
import { FEEDS, type Message, type Summary } from '../api'
import type { Command } from '../components/Palette'
import { locale, t } from '../i18n'

/**
 * A link's right-click menu: open it as a click does, or the other way where the browser can be kept behind (behind
 * Dispatch, or in front where pages open behind it), or copy it, or the address of a mailto: link.
 */
export function linkCommands(url: string, onOpenLink?: (url: string) => void, onOpenAs?: (url: string, behind: boolean) => void, opensBehind = false, beforeOpen?: (open: () => void) => boolean): Command[] {
  const group = t('Link')
  const address = /^mailto:/i.test(url) ? decodeURIComponent(url.slice(7).split('?')[0]) : ''
  const other = opensBehind ? { id: 'link-front', label: t('Open in front') } : { id: 'link-behind', label: t('Open behind Dispatch') }
  const guarded = (open: () => void) => () => { if (!beforeOpen?.(open)) open() }
  return [
    ...(address ? [] : [{ id: 'link-open', label: t('Open link'), group, run: guarded(() => { if (onOpenLink) onOpenLink(url); else window.open(url, '_blank', 'noreferrer') }) }]),
    ...(address || !onOpenAs ? [] : [{ ...other, group, run: guarded(() => onOpenAs(url, !opensBehind)) }]),
    { id: 'link-copy', label: address ? t('Copy address') : t('Copy link'), group, run: () => void navigator.clipboard?.writeText(address || url).catch(() => {}) },
  ]
}

/** Whether a message's images show: once asked for, or from senders or domains always allowed, or in a feed's items. */
export function imagesOn(summary: Summary, message: Message, imagesFrom: string[], shown = new Set<string>()) {
  // Feed items show their images at once: the user follows the site, and its pictures are much of what it posts.
  return shown.has(summary.id) || summary.accountId === FEEDS || imagesAllowed(message.from.address?.toLowerCase() ?? '', imagesFrom)
}

/** The domain of a mail address, after its @; none for a feed's address. */
export const domainOf = (address: string) => (address.includes('@') ? address.slice(address.lastIndexOf('@') + 1) : '')

/** Whether images from an address always show: it is allowed itself, or its whole domain is, kept as `@domain`. */
export const imagesAllowed = (address: string, imagesFrom: string[]) =>
  !!address && (imagesFrom.includes(address) || (!!domainOf(address) && imagesFrom.includes(`@${domainOf(address)}`)))

/** A web address's site, without www. */
export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`)
