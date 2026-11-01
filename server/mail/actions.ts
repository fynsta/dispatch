import { parseHTML } from 'linkedom'
import { getDomain } from 'tldts'

/*
 * The page a message points to, as Gmail shows it in a button: GitHub's "View Pull Request", a shop's "Track package".
 * Senders say so in schema.org markup hidden in their HTML, a ViewAction, as JSON-LD or as microdata. Gmail shows it only
 * for senders Google approved; here it shows only when the page is on the sender's own site, so mail can't put a button
 * of the app's to somewhere else. Actions that do something by themselves (ConfirmAction, RsvpAction) are left to the mail.
 */

const VIEW = /^(?:https?:\/\/)?schema\.org\/ViewAction$/i
// A sender's name for its action is shown as it comes, kept short.
const LONGEST = 40

/**
 * The page `html` points to, `{ name, url }` (a name only where the sender gives one), when `from` (an address) is on the page's site; else null.
 */
export function actionOf(html: string | null | undefined, from: string | null | undefined) {
  if (!html || !/schema\.org/i.test(html)) return null
  const site = getDomain(from?.split('@').pop() ?? '')
  if (!site) return null
  const { document } = parseHTML(html)
  const action = [...fromJson(document), ...fromMicrodata(document)].find((a) => a.url && getDomain(a.url.hostname) === site)
  return action?.url ? { name: action.name, url: action.url.href } : null
}

export type Action = { name: string; url: URL | null }

/**
 * The ViewActions of the JSON-LD scripts in `document`.
 */
function fromJson(document: Document) {
  const found: Action[] = []
  // JSON as the sender wrote it.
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
      // Markup that isn't JSON says nothing.
    }
  }
  return found
}

/**
 * The ViewActions of the microdata in `document`: an element of that itemtype with its url (or target) and name inside.
 */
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

/**
 * A web address, from a string, an EntryPoint's urlTemplate or the first of several; only http and https.
 */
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
