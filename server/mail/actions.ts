import { getDomain } from 'tldts'
import { webUrl } from '../net/hosts.ts'
import { domainOf } from '../text/addresses.ts'
import { first, itemsOf } from '../text/markup.ts'
import type { Headed, Incoming } from '../trust/incoming.ts'

const LONGEST = 40

export function shownAction(incoming: Incoming<Headed>, html: string | null) {
  const action = actionOf(html, incoming.sender?.address)
  return action && !incoming.confirmedSite() ? { ...action, name: '' } : action
}

export function actionOf(html: string | null | undefined, from: string | null | undefined) {
  if (!html || !/schema\.org/i.test(html)) return null
  const site = getDomain(domainOf(from))
  if (!site) return null
  const action = itemsOf(html, 'ViewAction')
    .map((item) => named(first(item.name), urlOf(item.url ?? item.target)))
    .find((a) => a.url && getDomain(a.url.hostname) === site)
  return action?.url ? { name: action.name, url: action.url.href } : null
}

type Action = { name: string; url: URL | null }

function urlOf(value: any): URL | null {
  if (Array.isArray(value)) return urlOf(value[0])
  if (value && typeof value === 'object') return urlOf(value.url ?? value.urlTemplate)
  return webUrl(value)
}

const named: (name: unknown, url: URL | null) => Action = (name, url): Action => ({ name: typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, LONGEST) : '', url })
