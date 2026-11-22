import { domainToASCII, domainToUnicode } from 'node:url'
import libmime from 'libmime'
import type { ParsedMail } from 'mailparser'
import { getDomain, parse } from 'tldts'
import type { Account } from '../accounts/accounts.ts'
import type { Person } from '../api/mail.js'
import { forwardInText, personIn } from '../mail/forwarded.ts'
import { bareSubject } from '../mail/quoting.ts'
import { domainOf, peopleIn } from '../text/addresses.ts'
import { linksIn } from '../text/html.ts'
import { patternsFor } from '../text/languages.ts'
import { headerIn, headOf } from '../text/mime.ts'
import { phrase } from '../text/i18n.ts'
import { language, t } from '../text/words.ts'
import { givesPassword, isLocked } from './protect.ts'
import { popularDomains, topCount } from './data/domain-data.js'
import { labelOf, related, siteOf } from './domains.ts'
import { catalogue, catalogueCurrent, represents } from './identity.ts'
import type { Entity } from './identity.ts'
import { nameKey, skeleton as unicodeSkeleton } from './confusables.ts'

/** The receiving account, limited to what header analysis needs: kind, address and IMAP host. */
type Receiver = { id?: string; kind?: Account['kind']; email: string; imap?: { host?: string } }
type HeaderLines = ParsedMail['headerLines']
/** One result from an Authentication-Results header, e.g. `dkim=pass header.d=example.com`. */
type AuthResult = { method: string; result: string; props: Record<string, string> }

/*
 * Phishing hints computed locally from a message's headers and content. A hint is a sentence shown above the message;
 * most mail has none. The checks:
 * - the user's mail provider could not confirm the sender (Authentication-Results);
 * - the sender's display name claims a different person or brand than the address;
 * - the sender's domain only looks like one the user writes to or a popular one;
 * - a stranger sent password-protected files that virus checks can't inspect;
 * - a stranger's name is the user's own address;
 * - a stranger's links go to storage where anyone can put up a page;
 * - the same name and lookalike checks for the sender of a message forwarded inside this one.
 * Mail in Spam also gets `spamHintsOf`: a name the user writes to at another address, and no result confirming the sender.
 * Separately, `deceptiveLinks` finds links whose text is an address on a different site than the link goes to.
 */

// Domains whose authserv-id marks the Authentication-Results header that counts, by account kind.
// Microsoft's header has no authserv-id; it is the topmost one because Microsoft removes headers that arrived with the message.
const PROVIDERS: Record<string, string[]> = {
  google: ['google.com'],
  microsoft: ['outlook.com', 'office365.com', 'microsoft.com'],
}
// Mail hosts whose authserv-id is on a different domain than their IMAP host.
const CHECKERS: Record<string, string[]> = { 'fastmail.com': ['messagingengine.com'], 'icloud.com': ['apple.com', 'me.com'], 'me.com': ['apple.com', 'icloud.com'] }

// Generic words that can accompany a brand in a sender name or domain without changing whose it is: "PayPal Support",
// "Apple ID Security Team", "paypal-secure-login.com".
const FILLER = new Set(
  'the your from by official team support service services customer customers care help helpdesk center centre desk department security secure account accounts billing payment payments notification notifications alert alerts info information online update updates verification verify confirm confirmation login signin sign in logon unlock recovery restore protection fraud resolution noreply no reply admin administrator administration mail email id store developer bank banking delivery tracking parcel shipping shipment paket sendung refund refunds invoice rechnung wallet member members rewards inc ltd llc gmbh ag kundenservice kundendienst sicherheit konto benachrichtigung de en deutschland germany schweiz switzerland europe international global mein ihr ihre my portal app tax steuer erstattung gov uk us usa österreich austria'.split(
    ' ',
  ),
)

/** The ICANN registrable domain, "mail.paypal.co.uk" → "paypal.co.uk"; the input itself when it has none. */
const home = (domain?: string | null) => (domain ? (getDomain(domain, { allowPrivateDomains: false }) ?? domain).toLowerCase() : '')
/** A domain for display; punycode domains are shown as Unicode with the real form in parentheses: "pаypal.com (xn--pypal-4ve.com)". */
const shown = (domain: string) => (domain.includes('xn--') ? `${domainToUnicode(domain)} (${domain})` : domain)

/**
 * Sentences saying why a message may not be from whom it claims; empty when there is no reason. `account` is the
 * receiving account, `known` the addresses the user has written to, `own` the user's own addresses (whose domains
 * other mail may imitate).
 */
export function hintsOf(parsed: ParsedMail, { account, known = new Set(), own = [] }: { account?: Receiver; known?: Set<string>; own?: string[] } = {}) {
  const from = [parsed.from?.value ?? []].flat()[0]
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@')) return []
  // mailparser returns internationalized domains as Unicode; compare their ASCII (punycode) form.
  const domain = domainToASCII(domainOf(address)) || domainOf(address)
  const hints: string[] = []
  // Failed authentication is reported for any sender; the other checks skip addresses the user has written to.
  const failed = unauthenticated(parsed, account, domain)
  if (failed) hints.push(t('Your mail provider could not confirm that this came from {domain}.', { domain: shown(failed) }))
  if (!known.has(address)) {
    const claimed = claimedSender(from.name ?? '', domain)
    if (claimed) hints.push(saysItsFrom(MESSAGE.self, claimed, domain))
    // When the display name already names the imitated party, a lookalike domain adds nothing.
    const like = !claimed && lookalike(domain, [...known, ...own].map(domainOf))
    if (like) hints.push(like)
    const locked = !fromUser(parsed, own, account) && lockedFiles(parsed)
    if (locked) hints.push(locked)
    if (!claimed && !own.some((o) => o.toLowerCase() === address) && namedAsUser(from.name ?? '', own)) hints.push(t('This uses your address as its name, but wasn’t sent by you.'))
    const storage = openStorageIn(parsed)
    if (storage) hints.push(t('Its links open a page anyone can put up on {host}.', { host: storage }))
  }
  // A different Reply-To is common (mailing lists, help desks), so mention it only alongside another hint.
  if (hints.length) {
    const elsewhere = [parsed.replyTo?.value ?? []].flat().find((p) => p.address && home(domainOf(p.address)) !== home(domain))
    if (elsewhere) hints.push(t('Replies would go to {address}, not to {domain}.', { address: elsewhere.address!.toLowerCase(), domain: shown(home(domain)) }))
  }
  // A trusted contact may forward a fake to ask if it is real, so the forwarded sender is checked regardless of who forwarded it.
  for (const inner of forwardedSenders(parsed)) {
    if (known.has(inner.address) || own.some((o) => o.toLowerCase() === inner.address)) continue
    const at = domainToASCII(domainOf(inner.address)) || domainOf(inner.address)
    const what = inner.attached ? MESSAGE.attached : MESSAGE.forwarded
    const claimed = claimedSender(inner.name, at)
    if (claimed) hints.push(saysItsFrom(what, claimed, at))
    const like = !claimed && lookalike(at, [...known, ...own].map(domainOf), what)
    if (like) hints.push(like)
  }
  return [...new Set(hints)]
}

// What a sentence about a sender is about: the message itself, or one forwarded or attached inside it.
const MESSAGE = { self: phrase('This'), forwarded: phrase('The message forwarded here'), attached: phrase('The message attached here') }
type Subject = (typeof MESSAGE)[keyof typeof MESSAGE]

const saysItsFrom = (what: Subject, claimed: string, domain: string) =>
  t('{what} says it’s from {claimed}, but it was sent from {site}.', { what: t(what), claimed, site: shown(siteOf(domain)) })

/**
 * Sentences saying why mail in Spam may not be from whom it claims, besides `hintsOf`'s: reasons too much real mail has
 * to give elsewhere. `names` are the people the user writes to, by address.
 */
export function spamHintsOf(parsed: ParsedMail, { account, names }: { account?: Receiver; names: ReadonlyMap<string, string> }) {
  const from = [parsed.from?.value ?? []].flat()[0]
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@') || names.has(address)) return []
  const domain = domainToASCII(domainOf(address)) || domainOf(address)
  const hints: string[] = []
  const elsewhere = addressesNamed(from.name ?? '', names)
  if (elsewhere.length) hints.push(t('You write to {name} at {addresses}, not at {address}.', { name: from.name, addresses: new Intl.ListFormat(language()).format(elsewhere), address }))
  if (!unauthenticated(parsed, account, domain) && unconfirmed(parsed, account, domain)) hints.push(t('Nothing confirms that this came from {domain}.', { domain: shown(home(domain)) }))
  return hints
}

/** The addresses (two at most) at which the user writes to someone named `name`, a name of two words or more not sent through a service. */
function addressesNamed(name: string, names: ReadonlyMap<string, string>) {
  const key = personKey(name)
  if (key.split(' ').length < 2 || patternsFor('onBehalf').some((p) => p.test(name))) return []
  return [...names].filter(([, named]) => personKey(named) === key).map(([address]) => address).slice(0, 2)
}

/** A person's name compared by look, without what follows a "|" ("Anna Schmidt | Example Inc"). */
const personKey = (name: string) => nameKey(name.split('|')[0]).replace(/\s+/g, ' ').trim()

// Click-tracking domains used by newsletters; a link through one doesn't reveal its final destination.
const TRACKERS = new Set(
  'list-manage.com mailchimp.com sendgrid.net mandrillapp.com mailgun.org mailgun.net sparkpostmail.com hubspotlinks.com hs-analytics.net exacttarget.com mailjet.com mjt.lu sendibt2.com sendibt3.com brevo.com klclick.com klclick1.com klclick2.com klclick3.com rs6.net awstrack.me cmail19.com cmail20.com createsend.com convertkit-mail.com convertkit-mail2.com inflection.io mlsend.com urldefense.com mimecast.com mimecastprotect.com'.split(' '),
)
// Newsletter platforms where anyone can publish a page: only their click addresses count as trackers.
const PLATFORM_CLICKS = /^(?:substack\.com\/redirect\/|[\w-]+\.mg[\w-]*\.substack\.com\/|link\.mail\.beehiiv\.com\/)/

function isTracker(href: string) {
  if (!URL.canParse(href)) return false
  const { hostname, pathname } = new URL(href)
  return TRACKERS.has(home(hostname)) || PLATFORM_CLICKS.test(hostname + pathname)
}

/** Whether a link goes through a known click tracker, which counts the visit. */
export const throughTracker = (href: string) => hopsOf(href).some(isTracker)

/** Where a link ends up once provider wrappers and click trackers that show their destination are unwrapped. */
export const destinationOf = (href: string) => hopsOf(href).at(-1)!

/** The addresses a link passes through: itself, then each address a wrapper or tracker carries in its query. */
export function hopsOf(href: string) {
  const hops = [href]
  while (hops.length <= 8 && URL.canParse(hops.at(-1)!)) {
    const inner = innerOf(new URL(hops.at(-1)!))
    if (!inner || !/^https?:\/\//i.test(inner) || !URL.canParse(inner)) break
    hops.push(inner)
  }
  return hops
}

/** The address a Microsoft Safe Link, Google's /url redirect or Inflection's click tracker carries in its query. */
function innerOf(url: URL) {
  const host = url.hostname, site = siteOf(host)
  if (host === 'safelinks.protection.outlook.com' || host.endsWith('.safelinks.protection.outlook.com')) return url.searchParams.get('url')
  if (labelOf(host) === 'google' && (host === site || host === `www.${site}`) && represents(GOOGLE, host))
    return url.pathname === '/url' ? url.searchParams.get('q') ?? url.searchParams.get('url') : null
  return home(host) === 'inflection.io' && url.pathname.endsWith('/redirect') ? url.searchParams.get('redirect') : null
}

const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem|%)?|opacity\s*:\s*0|max-height\s*:\s*0|width\s*:\s*0)\s*(?:!important\s*)?(?:;|$)/i

/** An element's visible text; content hidden by `hidden` or inline styles is left out. */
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
const GOOGLE = catalogue.find((e) => e.id === 'Q95')!

/**
 * Links in the message HTML whose text is an address on a different site than the link goes to ("www.paypal.com"
 * linking to paypal-verify.ru): [{ href, says, goes }] with both as registrable sites. Links through a click tracker
 * (`TRACKERS`) that hides where it goes and links whose text is the sender's own site are ignored, as is mail `fromUser`.
 */
export function deceptiveLinks(parsed: ParsedMail, { own = [], account }: { own?: string[]; account?: Receiver } = {}) {
  if (!parsed.html || fromUser(parsed, own, account)) return []
  const sender = home(domainOf([parsed.from?.value ?? []].flat()[0]?.address))
  const found: { href: string; says: string; goes: string }[] = []
  for (const { href, element: anchor } of linksIn(parsed.html)) {
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) continue
    // Use the text as displayed: no hidden content, no invisible characters (zero-width spaces, soft hyphen), no trailing dot.
    // Keep spaces so that words before a site ("Datenschutzerklärung von Trip.com") don't merge into one.
    const text = shownText(anchor).replace(/\p{Cf}+/gu, '').replace(/\s+/g, ' ').trim().replace(/^<|>$/g, '').replace(/\.+$/, '')
    const textHost = text.match(/^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?::\d+)?(?:[/?#].*)?$/iu)?.[1]
    if (!textHost) continue
    const parts = parse(textHost)
    if (!parts.isIcann || !parts.domain) continue
    // Text like README.md or report.zip that matches the link's file name is a file, not a site.
    if (namesFile(text, href, parts.publicSuffix)) continue
    const says = home(domainToASCII(textHost) || textHost)
    const destination = destinationOf(href), goes = home(new URL(destination).hostname)
    if (says === goes || says === sender || isTracker(destination)) continue
    if (!found.some((f) => f.href === new URL(href).href)) found.push({ href: new URL(href).href, says, goes })
  }
  return found
}

// TLDs that are also file extensions, so link text like "README.md" is usually a file name, not a site.
const FILE_ENDS = new Set(['zip', 'mov', 'md', 'py', 'sh', 'ps', 'pm'])

/** Whether link text ending in a `FILE_ENDS` suffix is the file name that the link's path ends with. */
function namesFile(text: string, href: string, suffix: string | null) {
  if (!suffix || !FILE_ENDS.has(suffix)) return false
  try {
    const path = decodeURIComponent(new URL(href).pathname).toLowerCase()
    return path.endsWith(`/${text.toLowerCase()}`)
  } catch {
    return false
  }
}

/**
 * The senders of messages forwarded inside this one: [{ name, address, attached }]. Found in the text by the header a
 * forward writes above them (possibly quoted with ">"), forwards within forwards too, and in the From header of attached
 * message/rfc822 parts.
 */
function forwardedSenders(parsed: ParsedMail) {
  const found: { name: string; address: string; attached: boolean }[] = []
  const add = ({ name, address }: Person, attached: boolean) => {
    address = address?.toLowerCase()
    if (address?.includes('@') && !found.some((f) => f.address === address)) found.push({ name: name ?? '', address, attached })
  }
  let text = (parsed.text ?? '').replace(/^[> \t]+/gm, '')
  let subject = parsed.subject ?? ''
  for (let depth = 0, forward; depth < 8 && (forward = forwardInText(text, subject)); depth++) {
    add(forward.header.from, false)
    text = forward.text
    subject = forward.header.subject
  }
  for (const a of parsed.attachments ?? []) {
    if (a.contentType !== 'message/rfc822' || !a.content) continue
    const from = headerIn(headOf(a.content.toString('utf8')), 'from')
    if (from !== undefined) add(personIn(libmime.decodeWords(from)), true)
  }
  return found
}

/**
 * Hint for password-protected attachments from someone the user hasn't written to. A common malware vector, since
 * provider virus checks can't open them, especially when the password is in the message.
 */
function lockedFiles(parsed: ParsedMail) {
  const locked = (parsed.attachments ?? []).filter((a) => !a.related && isLocked(a.content, a.filename ?? ''))
  if (!locked.length) return null
  const file = locked.length === 1 && locked[0].filename
  const what = file
    ? t('“{file}” is password-protected, so your mail provider couldn’t check it for viruses.', { file })
    : locked.length > 1
      ? t('Its attachments are password-protected, so your mail provider couldn’t check them for viruses.')
      : t('Its attachment is password-protected, so your mail provider couldn’t check it for viruses.')
  return givesPassword(parsed.text) ? `${what} ${t('The password is in the message.')}` : what
}

/** Whether a sender's name is one of the user's `own` addresses or what comes before its @, behind any "3 x Re:". */
function namedAsUser(name: string, own: string[]) {
  const bare = bareSubject(name.normalize('NFKC').replace(/^\d+\s*x\s*/i, '')).toLowerCase()
  return Boolean(bare) && own.some((o) => bare === o.toLowerCase() || bare === o.toLowerCase().split('@')[0])
}

// Hosts where anyone can put up a page, so a link there says nothing about who made it.
const OPEN_STORAGE = /(?:^|\.)(storage\.googleapis\.com|firebasestorage\.googleapis\.com|blob\.core\.windows\.net|r2\.dev|s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com|digitaloceanspaces\.com|backblazeb2\.com|ipfs\.io|dweb\.link)$/

/** The first `OPEN_STORAGE` host the message's links go to, once unwrapped. */
function openStorageIn(parsed: ParsedMail) {
  if (!parsed.html) return null
  for (const { href } of linksIn(parsed.html)) {
    const storage = URL.canParse(href) && new URL(destinationOf(href)).hostname.toLowerCase().match(OPEN_STORAGE)?.[1]
    if (storage) return storage
  }
  return null
}

/**
 * Whether the message is from one of the user's `own` addresses and provably theirs: `account`'s provider confirmed the
 * sender, or it was never delivered (a copy in Sent or Drafts). Google and Microsoft write their results on all mail
 * they deliver; other servers are taken to have delivered mail they marked with Return-Path or Delivered-To.
 */
function fromUser(parsed: ParsedMail, own: string[], account?: Receiver) {
  const address = [parsed.from?.value ?? []].flat()[0]?.address?.toLowerCase()
  if (!address || !own.some((o) => o.toLowerCase() === address)) return false
  const lines = parsed.headerLines ?? []
  const domain = domainOf(address)
  if (trustedResults(lines, account)) return !unauthenticated(parsed, account, domainToASCII(domain) || domain)
  return account?.kind === 'google' || account?.kind === 'microsoft' || !lines.some((l) => l.key === 'return-path' || l.key === 'delivered-to')
}

/**
 * The From domain when the user's provider could not confirm the message came from there: DMARC failed, or SPF failed
 * for that domain with no passing DKIM signature of it. Only the topmost Authentication-Results header added by the
 * account's own provider counts, since a sender can put any further ones in the message.
 */
function unauthenticated(parsed: ParsedMail, account: Receiver | undefined, domain: string) {
  const results = trustedResults(parsed.headerLines ?? [], account)
  if (!results) return null
  const of = (method: string) => results.filter((r) => r.method === method)
  const aligned = alignedWith(domain)
  // Microsoft's composite authentication result; unlike DMARC it accounts for forwarding (via ARC).
  if (of('compauth').some((r) => r.result === 'pass')) return null
  const dmarc = of('dmarc')
  if (dmarc.some((r) => r.result === 'pass')) return null
  const dkimPassed = of('dkim').filter((r) => r.result === 'pass')
  if (dmarc.some((r) => r.result === 'fail')) {
    // Mailing lists modify messages, which breaks the original DKIM; the list signs them itself instead.
    const list = listDomain(parsed)
    if (list && dkimPassed.some((r) => home(signer(r)) === home(list))) return null
    return home(domain)
  }
  const spfFailed = of('spf').some((r) => r.result === 'fail' && aligned(domainOf(r.props['smtp.mailfrom']) || r.props['smtp.helo']))
  if (spfFailed && !dkimPassed.some((r) => aligned(signer(r)))) return home(domain)
  return null
}

/**
 * Whether no result of the account's provider ties the message to `domain`: no DMARC or composite pass, and no passing
 * DKIM signature or SPF check of that domain.
 */
function unconfirmed(parsed: ParsedMail, account: Receiver | undefined, domain: string) {
  const results = trustedResults(parsed.headerLines ?? [], account)
  if (!results) return false
  const aligned = alignedWith(domain)
  const ties = (r: AuthResult) =>
    r.method === 'dmarc' || r.method === 'compauth' || (r.method === 'dkim' && aligned(signer(r))) || (r.method === 'spf' && aligned(domainOf(r.props['smtp.mailfrom'])))
  return !results.some((r) => r.result === 'pass' && ties(r))
}

const alignedWith = (domain: string) => (d?: string) => Boolean(d) && home(d) === home(domain)

const signer = (r: AuthResult) => r.props['header.d'] ?? domainOf(r.props['header.i'])

function listDomain(parsed: ParsedMail) {
  const line = parsed.headerLines?.find((l) => l.key === 'list-id')?.line ?? ''
  const name = line.match(/<([^<>]+)>/)?.[1] ?? line.replace(/^[^:]*:/, '')
  return name.includes('.') ? name.trim().toLowerCase() : null
}

/**
 * Results of the Authentication-Results header the account's provider added: the topmost one whose authserv-id names the
 * provider, the topmost on Microsoft, and for other hosts also the topmost if it sits above every Received header (so it
 * was added on delivery).
 */
function trustedResults(lines: HeaderLines, account?: Receiver) {
  const headers = lines.map((l, index) => ({ ...l, index })).filter((l) => l.key === 'authentication-results')
  if (!headers.length) return null
  const parsed = headers.map((h) => ({ ...readResults(h.line.replace(/^[^:]*:/, '')), index: h.index }))
  const ids = checkers(account)
  const trusted =
    parsed.find((p) => p.authserv && ids.some((id) => p.authserv === id || p.authserv?.endsWith(`.${id}`))) ??
    (account?.kind === 'microsoft' ? parsed.find((p) => !p.authserv) : null) ??
    (account?.kind !== 'google' && account?.kind !== 'microsoft' && parsed[0].index < firstReceived(lines) ? parsed[0] : null)
  return trusted?.results ?? null
}

const firstReceived = (lines: HeaderLines) => {
  const at = lines.findIndex((l) => l.key === 'received')
  return at === -1 ? Infinity : at
}

/** Domains the account's provider uses as authserv-id: by account kind, otherwise from its IMAP host and address domain. */
function checkers(account?: Receiver): string[] {
  if (!account) return []
  if (account.kind && PROVIDERS[account.kind]) return PROVIDERS[account.kind]
  const own = [account.imap?.host, domainOf(account.email)].filter(Boolean).map(home)
  return [...new Set([...own, ...own.flatMap((d) => CHECKERS[d] ?? [])])]
}

/**
 * Parses an Authentication-Results header value (RFC 8601) into { authserv, results: [{ method, result, props }] }.
 * Comments are dropped; a header without an authserv-id (as Microsoft writes it) has results from its first part.
 */
export function readResults(value: string) {
  let text = value.replace(/\r?\n[ \t]+/g, ' ')
  for (let last = null; last !== text; ) (last = text), (text = text.replace(/\([^()]*\)/g, ' '))
  const parts = text.split(';').map((p) => p.trim()).filter(Boolean)
  const authserv = parts[0] && !/^[\w.-]+\s*=/.test(parts[0]) ? parts.shift()!.split(/\s+/)[0].toLowerCase() : null
  const results = parts
    .filter((p) => /^[\w.-]+\s*=/.test(p) && !/^none$/i.test(p))
    .map((p): AuthResult => {
      const [first, ...rest] = p.split(/\s+/).filter(Boolean)
      const [method, result] = first.split('=')
      // Values may contain '=' themselves (the sender controls e.g. an address), so split at the first one only.
      const props = Object.fromEntries(rest.filter((r) => r.includes('=')).map((r) => [r.slice(0, r.indexOf('=')).toLowerCase(), r.slice(r.indexOf('=') + 1).replace(/^"|"$/g, '').toLowerCase()]))
      return { method: method.toLowerCase(), result: (result || '').toLowerCase(), props }
    })
  return { authserv, results }
}

const ADDRESS_IN_NAME = /(?<![^\s<>"'(),;:@])[^\s<>"'(),;:@]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi

/** BIMI evidence validated by the receiving provider. Not a safety verdict, and not permission to fetch an untrusted logo. */
export function validatedMark(parsed: ParsedMail, account?: Receiver) {
  // Header position on an unknown provider is good enough for a warning but not for positive evidence.
  const known = (account?.kind && PROVIDERS[account.kind]) || Object.keys(CHECKERS).some((d) => home(account?.imap?.host) === d)
  if (!known) return null
  const domain = domainToASCII(domainOf(peopleIn(parsed.from)[0]?.address ?? ''))
  if (!domain) return null
  const results = trustedResults(parsed.headerLines ?? [], account) ?? []
  const dmarc = results.find((r) => r.method === 'dmarc')
  if (dmarc?.result !== 'pass' || home(dmarc.props['header.from']) !== home(domain)) return null
  const mark = results.find((r) => r.method === 'bimi')
  const marked = mark?.props['header.d']
  if (mark?.result !== 'pass' || mark.props['policy.authority'] !== 'pass' || !marked || !mark.props['header.selector']) return null
  if (marked !== domain && marked !== home(domain)) return null
  return { domain: marked, evidence: 'receiver-bimi' as const }
}

/**
 * Whom a sender's display name claims to be when the address is elsewhere: an address or domain in the name
 * ("ceo@company.com") or just a brand ("PayPal Support"). A name saying it came through someone ("Anna via the list")
 * claims nothing, and one naming a partner ("Gotogate in partnership with Booking.com") claims to be the first alone.
 */
export function claimedSender(fullName: string, domain: string) {
  if (!fullName || patternsFor('onBehalf').some((p) => p.test(fullName))) return null
  const name = patternsFor('partner').reduce((left, p) => left.replace(p, ''), fullName)
  // The lookbehind makes each match start only at the beginning of a run of address characters, keeping cost linear in the name's length.
  for (const [address] of name.matchAll(ADDRESS_IN_NAME)) {
    if (!related(domainOf(address), domain)) return address.toLowerCase()
  }
  const rest = name.replace(ADDRESS_IN_NAME, ' ')
  for (const [named] of rest.matchAll(/(?<![\w.])(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}\b/gi)) {
    // A dotted word is a site only if it ends in a real TLD: "Node.js Weekly" and "max.mustermann" are not.
    const site = named.length <= 253 && parse(named).isIcann ? named : null
    if (site && !related(named, domain)) return named.toLowerCase()
  }
  // Compare words by look, so "PayPaI" (capital I), "Pаypal" (Cyrillic а) and "Pay Pal" all match PayPal.
  const nameWords = wordsOf(rest)
  if (!catalogueCurrent()) return null
  const words = nearBrand(nameWords)
  if (!words) return null
  const claims: { said: string; written: string; length: number }[] = []
  const runs = runsOf(words), looks = remembered(skeleton)
  for (const entity of catalogue) {
    const names = entity.names
    const found = brandIn(words, runs, namesOf(entity), looks)
    if (!found) continue
    const own = new Set(names.flatMap((n) => wordsOf(n)))
    const left = [...words.slice(0, found.from), ...words.slice(found.to)].filter((w) => !FILLER_LOOKS.has(w) && !own.has(w))
    if (left.length) continue
    // A name can be shared by distinct entities; a current host assertion for any matching entity clears it.
    if (represents(entity, domain)) return null
    // Look-alike letters are there to deceive, so show the name as written.
    const written = rest.replace(/\p{Cf}/gu, '').trim()
    claims.push({ said: found.said, written, length: wordsOf(found.said).join('').length })
  }
  const longest = claims.toSorted((a, b) => b.length - a.length)[0]
  if (!longest) return null
  if (!bare(longest.written).includes(bare(longest.said))) return t('“{written}” (made to look like {said})', { written: longest.written, said: longest.said })
  return displayed(name, longest.said) ?? longest.said
}

const FILLER_LOOKS = new Set([...FILLER].map(nameKey))

// Cached: the words of every brand name, and how many letters a brand can span even when written with look-alikes.
let brandWords: Set<string> | undefined, brandReach: number | undefined
/**
 * Narrows `words` to the window where a brand can be, so cost stays linear in the name's length. A brand covers every
 * word that is neither filler nor part of some brand's name, so those words can be at most `reach` letters apart and the
 * brand at most that far from them. Null when they are further apart, meaning no brand is claimed.
 */
function nearBrand(words: string[]) {
  const brands = (brandWords ??= new Set(catalogue.flatMap((e) => e.names.flatMap(wordsOf))))
  const reach = (brandReach ??= 4 * Math.max(...catalogue.flatMap((e) => e.names.map((n) => wordsOf(n).join('').length))))
  const loose = words.flatMap((w, i) => (FILLER_LOOKS.has(w) || brands.has(w) ? [] : [i]))
  const first = loose.length ? loose[0] : words.findIndex((w) => !FILLER_LOOKS.has(w))
  if (first < 0) return words.slice(0, reach)
  const last = loose.length ? loose.at(-1)! : first
  let letters = 0
  for (let i = first; i <= last; i++) if ((letters += words[i].length) > reach) return null
  return words.slice(Math.max(0, first - reach), last + reach + 1)
}

/** A name's words in look-alike-normalized form, without punctuation: "HM Revenue & Customs" → hm, revenue, customs. */
const wordsOf = (text: string) => look(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

// Each brand's names, longest first, with their words and joined letters; computed once and cached.
type BrandName = { said: string; pieces: string[]; whole: string }
type Run = { to: number; joined: string }
let brandNames: Map<Entity, BrandName[]> | undefined, brandLongest: number | undefined
const namesOf = (entity: Entity) => {
  brandNames ??= new Map(catalogue.map((e) => [e, e.names.map((said) => ({ said, pieces: wordsOf(said), whole: wordsOf(said).join('') })).toSorted((a, b) => b.whole.length - a.whole.length)]))
  return brandNames.get(entity)!
}

/** For each start index in `words`, the successive concatenations { to, joined } up to the length of the longest brand name. */
function runsOf(words: string[]) {
  const longest = (brandLongest ??= Math.max(...catalogue.flatMap((e) => namesOf(e).map((n) => n.whole.length))))
  return words.map((_, from) => {
    const runs: Run[] = []
    for (let to = from + 1, joined = ''; to <= words.length && joined.length < longest; to++) runs.push({ to, joined: (joined += words[to - 1]) })
    return runs
  })
}

/** Memoizes `fn` by its text argument. */
const remembered = <T>(fn: (text: string) => T) => {
  const seen = new Map<string, T>()
  return (text: string) => {
    if (!seen.has(text)) seen.set(text, fn(text))
    return seen.get(text) as T
  }
}

/**
 * Finds one of a brand's names in `words`, also when run together or split up ("Pay Pal", "P a y P a l"):
 * { said, from, to }. `runs` is `runsOf(words)`; `looks` returns a text's skeleton.
 */
function brandIn(words: string[], runs: Run[][], names: BrandName[], looks: (text: string) => string) {
  for (const mode of ['words', 'joined', 'fuzzy']) for (const { said, pieces, whole } of names) {
    if (!whole) continue
    for (let from = 0; from < words.length; from++) {
      if (mode === 'words') {
        if (pieces.every((piece, i) => words[from + i] === piece)) return { said, from, to: from + pieces.length }
        continue
      }
      for (const { to, joined } of runs[from]) {
        if (mode === 'joined' ? joined === whole : whole.length >= 5 && joined.length >= whole.length - 1 && looksLike(joined, whole, looks)) return { said, from, to }
        if (joined.length >= whole.length) break
      }
    }
  }
  return null
}

/** The text's letters and digits only, NFKC-normalized and lowercased. */
const bare = (text: string) => text.replace(/\p{Cf}/gu, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The brand as the sender's name spells it ("PayPal" for "paypal"); null when the name writes it differently. */
const displayed = (name: string, said: string) =>
  name.normalize('NFKC').match(new RegExp(said.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+'), 'iu'))?.[0] ?? null

/**
 * A sentence when `domain` only looks like one of `others` or like one of the most imitated domains; else null.
 * `subject` is what the sentence is about.
 */
function lookalike(domain: string, others: string[], subject: Subject = MESSAGE.self) {
  const what = t(subject)
  domain = domainToASCII(domain.toLowerCase().replace(/\.$/, '')) || domain
  const at = siteOf(domain)
  const label = labelOf(at)
  if (!label) return null
  const candidates = [...new Set([...others.map(siteOf), ...TARGETS])].filter(Boolean)
  // A popular domain used as a subdomain label of another site stays deceptive even on a popular hosting service.
  const before = `.${domainToUnicode(domain.slice(0, -at.length))}`
  const parts = before.split('.').filter(Boolean)
  const hyphenated = new Set(parts.filter((p) => p.includes('-')).map(skeleton))
  const posed = (parts.length >= 2 || hyphenated.size) && (candidates.find((f) =>
    (before.includes(`.${f}.`) || hyphenated.has(TARGET_POSED.get(f) ?? skeleton(f.replaceAll('.', '-')))) && !related(at, f)) || posedPopular(before, at))
  if (posed) return t('{what} was sent from {domain}, which belongs to {site}, not to {posed}.', { what, domain: shown(domain), site: shown(at), posed })
  if (candidates.includes(at) || POPULAR.has(at)) return null
  for (const other of candidates) {
    // The same name under another TLD (company.de vs company.com) is usually the same company.
    const otherLabel = TARGET_LABELS.get(other) ?? labelOf(other)
    if (otherLabel && (otherLabel !== label || at !== home(at)) && looksLike(label, otherLabel) && !related(at, other)) {
      return t('{what} was sent from {site}, which looks like {other} but isn’t.', { what, site: shown(at), other })
    }
  }
  const popular = popularLike(at, label)
  if (popular) return t('{what} was sent from {site}, which looks like {other} but isn’t.', { what, site: shown(at), other: popular })
  const brand = brandOf(label, domain)
  if (brand) return t('{what} was sent from {site}, which uses {brand}’s name.', { what, site: shown(at), brand })
  return null
}

/**
 * The brand a domain name imitates ("paypal-secure-login", "appleid-verify") when the domain isn't the brand's own: the
 * brand name plus only filler words such as "login" or "security", hyphenated or, for longer names, attached.
 */
function brandOf(label: string, domain: string) {
  if (!catalogueCurrent()) return null
  const parts = nameKey(domainToUnicode(label)).split('-').filter(Boolean)
  for (const entity of catalogue) for (const said of entity.names) {
    const name = wordsOf(said).join('')
    if (name.length < 3 || name.includes('.')) continue
    // The bare brand name is the brand under another TLD, or something `looksLike` already handles.
    if (represents(entity, domain) || parts.join('') === name) continue
    const at = parts.findIndex((p) => p === name || (name.length >= 5 && (p.startsWith(name) || p.endsWith(name))))
    if (at === -1) continue
    const beside = [...parts.slice(0, at), parts[at].replace(name, ''), ...parts.slice(at + 1)].filter(Boolean)
    if (beside.length && beside.every((w) => FILLER_LOOKS.has(w))) return said
  }
  return null
}

/**
 * Whether one name passes for another at a glance: look-alike letters ("paypa1", "rnicrosoft", a Cyrillic "а"), two
 * swapped letters, one extra or missing letter in a longer name, or a hyphen. Other single-letter changes read as a
 * different name ("tu-berlin" vs "hu-berlin"). `looks` returns a name's skeleton.
 */
export function looksLike(a: string, b: string, looks: (text: string) => string = skeleton) {
  if (a === b || looks(a) === looks(b) || ((a.includes('-') || b.includes('-')) && a.replace(/-/g, '') === b.replace(/-/g, ''))) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.length - short.length === 1) {
    if (short.length < 5) return false
    // The extra letter is at the first position where they differ.
    let i = 0
    while (i < short.length && short[i] === long[i]) i++
    return long.slice(i + 1) === short.slice(i)
  }
  if (a.length !== b.length || a.length < 5) return false
  const differ: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && differ.push(i) > 2) return false
  return differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]]
}

/** UTS #39 skeleton of a domain name, in Unicode. */
const skeleton = (name: string) => unicodeSkeleton(domainToUnicode(name).toLowerCase()).toLowerCase()

/** Name key for look-alike matching: no invisible characters or accents, lowercase, confusables folded. */
const look = nameKey

const POPULAR = new Set(popularDomains)
const TARGETS = [...new Set([...popularDomains.slice(0, topCount), ...catalogue.flatMap((e) => e.assertions.map((a) => a.host))])]
const TARGET_LABELS = new Map(TARGETS.map((d) => [d, labelOf(d)]))
const TARGET_POSED = new Map(TARGETS.map((d) => [d, skeleton(d.replaceAll('.', '-'))]))
// Index popular domains once instead of comparing every message with thousands of domains. The larger bucket only
// supplies visual confusables; one missing, extra or swapped letter is checked against the most popular bucket, like Chromium does.
const BY_LOOK = new Map<string, string[]>(), BY_LENGTH = new Map<number, [string, string][]>(), POSED_BY_LOOK = new Map<string, string>()
for (const [i, domain] of popularDomains.entries()) {
  const posedKey = skeleton(domain.replaceAll('.', '-'))
  if (!POSED_BY_LOOK.has(posedKey)) POSED_BY_LOOK.set(posedKey, domain)
  const label = labelOf(domain)
  if (label.length < 5) continue
  const key = skeleton(label)
  if (!BY_LOOK.has(key)) BY_LOOK.set(key, [])
  BY_LOOK.get(key)!.push(domain)
  if (i >= topCount) continue
  if (!BY_LENGTH.has(label.length)) BY_LENGTH.set(label.length, [])
  BY_LENGTH.get(label.length)!.push([domain, label])
}

function posedPopular(before: string, at: string) {
  const parts = before.split('.').filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    const hyphenated = POSED_BY_LOOK.get(skeleton(parts[i]))
    if (hyphenated && !related(at, hyphenated)) return hyphenated
    for (let end = i + 2; end <= parts.length; end++) {
      const named = domainToASCII(parts.slice(i, end).join('.'))
      if (POPULAR.has(named) && !related(at, named)) return named
    }
  }
  return null
}

function popularLike(at: string, label: string) {
  const privateSite = at !== home(at)
  const differs = (domain: string, otherLabel = labelOf(domain)) => (otherLabel !== label || privateSite) && !related(at, domain)
  const visual = BY_LOOK.get(skeleton(label))?.find((domain) => differs(domain))
  if (visual) return visual
  for (const length of [label.length, label.length - 1, label.length + 1]) {
    const found = BY_LENGTH.get(length)?.find(([domain, otherLabel]) => (looksLike(label, otherLabel) || substituted(label, otherLabel)) && differs(domain, otherLabel))
    if (found) return found[0]
  }
  return null
}

/** Whether `a` is `b` with one letter swapped for one that looks like it ("spotlfy" for "spotify", "amaz0n" for "amazon"). */
function substituted(a: string, b: string) {
  if (a.length !== b.length) return false
  const differ = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]))
  return differ.length === 1 && lettersAlike(a[differ[0]], b[differ[0]])
}

// The skeleton leaves i and l apart, but in many fonts they differ by a dot alone.
const lettersAlike = (a: string, b: string) => skeleton(a) === skeleton(b) || (a + b).replace(/[il]/g, '') === ''
