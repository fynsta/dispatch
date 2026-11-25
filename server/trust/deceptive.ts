import type { ParsedMail } from 'mailparser'
import { parse } from 'tldts'
import { asciiDomainOf, asciiHost } from '../net/hosts.ts'
import { domainOf, isFreeMail } from '../text/addresses.ts'
import { linksIn } from '../text/html.ts'
import { fromUser, senderCheck, senderOf } from './authentication.ts'
import type { Receiver } from './authentication.ts'
import { home } from './domains.ts'
import { destinationOf, isTracker } from './links.ts'
import { brandedClick } from './trackers.ts'

const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem|%)?|opacity\s*:\s*0|max-height\s*:\s*0|width\s*:\s*0)\s*(?:!important\s*)?(?:;|$)/i

function shownText(element: Element) {
  let text = ''
  const stack: Node[] = [element]
  while (stack.length) {
    const node = stack.pop()!
    if (node.nodeType === 3) text += (node as Text).data
    else if (node.nodeType === 1) {
      const el = node as Element
      if (el === element || !(el.hasAttribute('hidden') || HIDDEN.test(el.getAttribute('style') ?? ''))) for (let i = el.childNodes.length - 1; i >= 0; i--) stack.push(el.childNodes[i])
    }
  }
  return text
}

export function deceptiveLinks(parsed: ParsedMail, { own = [], account }: { own?: string[]; account?: Receiver } = {}) {
  if (!parsed.html || fromUser(parsed, own, account)) return []
  const sender = confirmedSite(parsed, account)
  const senderClick = (url: URL) => home(url.hostname) === sender && brandedClick(url.pathname + url.search)
  const found: { href: string; says: string; goes: string }[] = []
  for (const { href, element: anchor } of linksIn(parsed.html)) {
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) continue
    const text = shownText(anchor).replace(/\p{Cf}+/gu, '').replace(/\s+/g, ' ').trim().replace(/^<|>$/g, '').replace(/\.+$/, '')
    const textHost = text.match(/^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?::\d+)?(?:[/?#].*)?$/iu)?.[1]
    if (!textHost) continue
    const parts = parse(textHost)
    if (!parts.isIcann || !parts.domain) continue
    if (namesFile(text, href, parts.publicSuffix)) continue
    const says = home(asciiHost(textHost) || textHost)
    const destination = new URL(destinationOf(href)), goes = home(destination.hostname)
    if (says === goes || says === sender || senderClick(destination) || isTracker(destination.href)) continue
    if (!found.some((f) => f.href === new URL(href).href)) found.push({ href: new URL(href).href, says, goes })
  }
  return found
}

function confirmedSite(parsed: ParsedMail, account?: Receiver) {
  const address = senderOf(parsed)?.address?.toLowerCase()
  if (!address?.includes('@') || isFreeMail(domainOf(address))) return null
  const domain = asciiDomainOf(address)
  return senderCheck(parsed, account, domain) === 'confirmed' ? home(domain) : null
}

const FILE_ENDS = new Set(['zip', 'mov', 'md', 'py', 'sh', 'ps', 'pm'])

function namesFile(text: string, href: string, suffix: string | null) {
  if (!suffix || !FILE_ENDS.has(suffix)) return false
  try {
    const path = decodeURIComponent(new URL(href).pathname).toLowerCase()
    return path.endsWith(`/${text.toLowerCase()}`)
  } catch {
    return false
  }
}
