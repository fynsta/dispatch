import { getDomain } from 'tldts'
import { domainOf } from '../text/addresses.ts'
import { first, itemsOf } from '../text/markup.ts'

/*
 * Button for the page a message points to ("View Pull Request", "Track package"). Senders declare it as a schema.org
 * ViewAction in hidden JSON-LD or microdata. Unlike Gmail, which restricts it to senders Google approved, this is shown
 * only when the page is on the sender's own domain, so mail can't aim an app button at a third-party site. Actions that
 * change state (ConfirmAction, RsvpAction) are ignored.
 */

// Maximum length of the sender's action name.
const LONGEST = 40

/** The first ViewAction in `html` as `{ name, url }` (name is '' if the sender gave none) whose site matches `from`'s domain; else null. */
export function actionOf(html: string | null | undefined, from: string | null | undefined) {
  if (!html || !/schema\.org/i.test(html)) return null
  const site = getDomain(domainOf(from))
  if (!site) return null
  const action = itemsOf(html, 'ViewAction')
    .map((item) => named(first(item.name), urlOf(item.url ?? item.target)))
    .find((a) => a.url && getDomain(a.url.hostname) === site)
  return action?.url ? { name: action.name, url: action.url.href } : null
}

export type Action = { name: string; url: URL | null }

/** A URL from a string, an EntryPoint's urlTemplate or the first of an array; only http and https. */
function urlOf(value: any): URL | null {
  if (Array.isArray(value)) return urlOf(value[0])
  if (value && typeof value === 'object') return urlOf(value.url ?? value.urlTemplate)
  try {
    const url = new URL(String(value ?? '').trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

const named: (name: unknown, url: URL | null) => Action = (name, url): Action => ({ name: typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, LONGEST) : '', url })
