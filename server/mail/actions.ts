import { parseHTML } from 'linkedom'
import { getDomain } from 'tldts'
import { domainOf } from './addresses.ts'

/*
 * Button for the page a message points to ("View Pull Request", "Track package"). Senders declare it as a schema.org
 * ViewAction in hidden JSON-LD or microdata. Unlike Gmail, which restricts it to senders Google approved, this is shown
 * only when the page is on the sender's own domain, so mail can't aim an app button at a third-party site. Actions that
 * change state (ConfirmAction, RsvpAction) are ignored.
 */

const VIEW = /^(?:https?:\/\/)?schema\.org\/ViewAction$/i
// Maximum length of the sender's action name.
const LONGEST = 40

/** The first ViewAction in `html` as `{ name, url }` (name is '' if the sender gave none) whose site matches `from`'s domain; else null. */
export function actionOf(html: string | null | undefined, from: string | null | undefined) {
  if (!html || !/schema\.org/i.test(html)) return null
  const site = getDomain(domainOf(from))
  if (!site) return null
  const { document } = parseHTML(html)
  const action = [...fromJson(document), ...fromMicrodata(document)].find((a) => a.url && getDomain(a.url.hostname) === site)
  return action?.url ? { name: action.name, url: action.url.href } : null
}

export type Action = { name: string; url: URL | null }

function fromJson(document: Document) {
  const found: Action[] = []
  const visit = (item: any) => {
    if (Array.isArray(item)) return item.forEach(visit)
    if (!item || typeof item !== 'object') return
    if ([item['@type']].flat().some((type) => type === 'ViewAction' || VIEW.test(type))) found.push(named(item.name, urlOf(item.url ?? item.target)))
    for (const value of Object.values(item)) if (value && typeof value === 'object') visit(value)
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visit(JSON.parse(script.textContent ?? ''))
    } catch {
      // Not valid JSON: ignore.
    }
  }
  return found
}

/** ViewActions from microdata: elements of that itemtype with `url` (or `target`) and `name` properties inside. */
function fromMicrodata(document: Document) {
  return [...document.querySelectorAll('[itemtype]')]
    .filter((element) => VIEW.test((element.getAttribute('itemtype') as string).trim()))
    .map((element) => {
      const property = (name: string) => {
        const found = element.querySelector(`[itemprop="${name}"]`)
        return found && (found.getAttribute('href') ?? found.getAttribute('content') ?? found.textContent)
      }
      return named(property('name'), urlOf(property('url') ?? property('target')))
    })
}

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
