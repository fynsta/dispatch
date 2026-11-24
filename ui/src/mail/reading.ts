import { useState, type MouseEvent } from 'react'
import { domainOf } from '../../../server/text/addresses.ts'
import { organisationOf } from '../../../server/net/hosts.ts'
import { isFeed } from './threadFacts'
import { browse } from '../browser'
import { titled } from '../keys'
import { parseMailto } from '../../../server/mail/mailto.ts'
import type { Command } from '../components/Palette'
import { t } from '../i18n'
import { toClipboard } from '../clipboard'
import type { Message, Summary } from '../../../server/api/mail.js'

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

export const pageLink = (url: string, browserKey: string | undefined, onOpenLink: ((url: string) => void) | undefined, onMenu: (e: MouseEvent) => void) => ({
  href: url,
  target: '_blank',
  rel: 'noopener noreferrer',
  title: titled(t('Open in the browser'), browserKey),
  onClick: (e: MouseEvent) => onOpenLink && (e.preventDefault(), onOpenLink(url)),
  onContextMenu: onMenu,
})

export type Images = {
  shows: (summary: Summary, message: Message) => boolean
  asks: (summary: Summary, message: Message) => string
  show: (id: string) => void
  allow: (address: string) => void
}

export function useImages(always: boolean, imagesFrom: string[], own: string[], allow: (address: string) => void): Images {
  const [shown, setShown] = useState(new Set<string>())
  const whose = (summary: Summary, message: Message) => [summary.origin?.address, message.from.address].flatMap((a) => (a ? [a.toLowerCase()] : []))
  const asks = (summary: Summary, message: Message) => (always ? '' : (whose(summary, message).find((address) => !imagesAllowed(address, imagesFrom, own)) ?? ''))
  return {
    shows: (summary, message) => shown.has(summary.id) || isFeed(summary) || (!!message.from.address && !asks(summary, message)),
    asks,
    show: (id) => setShown((all) => new Set(all).add(id)),
    allow,
  }
}

export const senderDomain = (address: string) => (address.includes('@') ? domainOf(address) : '')

export const imagesAllowed = (address: string, imagesFrom: string[], own: string[]) =>
  !!address &&
  (imagesFrom.includes(address) ||
    own.includes(address) ||
    (!!senderDomain(address) && imagesFrom.includes(`@${senderDomain(address)}`)) ||
    (!!organisationOf(address) && own.some((mine) => organisationOf(mine) === organisationOf(address))))
