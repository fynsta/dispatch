import { domainToASCII, domainToUnicode } from 'node:url'
import libmime from 'libmime'
import { parseHTML } from 'linkedom'
import type { ParsedMail } from 'mailparser'
import addressparser from 'nodemailer/lib/addressparser'
import { getDomain, parse } from 'tldts'
import type { Account } from '../accounts/accounts.ts'
import { givesPassword, isLocked } from './protect.ts'
import { popularDomains, topCount } from './data/domain-data.js'
import { labelOf, related, siteOf } from './domains.ts'
import { catalogue, catalogueCurrent, represents } from './identity.ts'
import type { Entity } from './identity.ts'
import { nameKey, skeleton as unicodeSkeleton } from './confusables.ts'

/** The account a message came to, as far as its headers are read: its kind, its address and the host of its IMAP server. */
type Receiver = { id?: string; kind?: Account['kind']; email: string; imap?: { host?: string } }
type HeaderLines = ParsedMail['headerLines']
/** One result of an Authentication-Results header: `dkim=pass header.d=example.com`. */
type AuthResult = { method: string; result: string; props: Record<string, string> }

/*
 * Reasons to distrust a message, from its headers alone and on this Mac: whether the user's own mail provider could confirm
 * where it came from, whether its sender's name claims someone its address is not, whether it comes from a domain that
 * only looks like one the user writes to, and whether a stranger sends files nothing could check; and of a message forwarded in it,
 * whom its sender's name claims and whether its domain only looks like another. Each reason is a sentence for the reader to show above the message; most mail has none.
 * Beside them, the links whose text is an address on another site than they go to (`deceptiveLinks`), which the reader
 * says itself, of the message and of the link clicked.
 */

// Who adds the Authentication-Results header that counts, by the kind of account: its authserv-id names one of these domains.
// Microsoft's names none; its header is the topmost one anyway, as it removes those that came with the message.
const PROVIDERS: Record<string, string[]> = {
  google: ['google.com'],
  microsoft: ['outlook.com', 'office365.com', 'microsoft.com'],
}
// Hosts whose IMAP server is on another domain than the one that checks their mail.
const CHECKERS: Record<string, string[]> = { 'fastmail.com': ['messagingengine.com'], 'icloud.com': ['apple.com', 'me.com'], 'me.com': ['apple.com', 'icloud.com'] }

// Words a sender's name or domain has beside a brand, which leave nothing else to it: "PayPal Support", "Apple ID Security Team",
// "paypal-secure-login.com".
const FILLER = new Set(
  'the your from by official team support service services customer customers care help helpdesk center centre desk department security secure account accounts billing payment payments notification notifications alert alerts info information online update updates verification verify confirm confirmation login signin sign in logon unlock recovery restore protection fraud resolution noreply no reply admin administrator administration mail email id store developer bank banking delivery tracking parcel shipping shipment paket sendung refund refunds invoice rechnung wallet member members rewards inc ltd llc gmbh ag kundenservice kundendienst sicherheit konto benachrichtigung de en deutschland germany schweiz switzerland europe international global mein ihr ihre my portal app tax steuer erstattung gov uk us usa österreich austria'.split(
    ' ',
  ),
)

/** Where a domain belongs: its registrable part, "mail.paypal.co.uk" → "paypal.co.uk", or the name itself where it has none. */
const home = (domain?: string | null) => (domain ? (getDomain(domain, { allowPrivateDomains: false }) ?? domain).toLowerCase() : '')
const domainOf = (address?: string | null) => address?.split('@').pop()?.toLowerCase() ?? ''
/** A domain as people read it, with the form it really has beside it where it is written in other letters: "pаypal.com (xn--pypal-4ve.com)". */
const shown = (domain: string) => (domain.includes('xn--') ? `${domainToUnicode(domain)} (${domain})` : domain)

/**
 * The sentences that say why a message may not be from whom it says, or none. `account` is the one it came to;
 * `known` the addresses the user has written to, and `own` the user's own, whose domains other mail may imitate.
 */
export function hintsOf(parsed: ParsedMail, { account, known = new Set(), own = [] }: { account?: Receiver; known?: Set<string>; own?: string[] } = {}) {
  const from = [parsed.from?.value ?? []].flat()[0]
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@')) return []
  // mailparser hands over a domain in other letters as Unicode; its ASCII form, punycode, is what it is.
  const domain = domainToASCII(domainOf(address)) || domainOf(address)
  const hints: string[] = []
  // Failed authentication counts whoever the sender is; the rest not for people the user writes to.
  const failed = unauthenticated(parsed, account, domain)
  if (failed) hints.push(`Your mail provider could not confirm that this came from ${shown(failed)}.`)
  if (!known.has(address)) {
    const claimed = claimedSender(from.name ?? '', domain)
    if (claimed) hints.push(`This says it's from ${claimed}, but it was sent from ${shown(siteOf(domain))}.`)
    // Where the name already says whom it poses as, that its domain does too says nothing more.
    const like = !claimed && lookalike(domain, [...known, ...own].map(domainOf))
    if (like) hints.push(like)
    // What the user sent, in Sent, is theirs.
    const locked = !own.some((o) => o.toLowerCase() === address) && lockedFiles(parsed)
    if (locked) hints.push(locked)
  }
  // Answers going elsewhere is common enough alone, from mailing lists and help desks; with another reason, it is worth saying.
  if (hints.length) {
    const elsewhere = [parsed.replyTo?.value ?? []].flat().find((p) => p.address && home(domainOf(p.address)) !== home(domain))
    if (elsewhere) hints.push(`Replies would go to ${elsewhere.address!.toLowerCase()}, not to ${shown(home(domain))}.`)
  }
  // Someone the user trusts may pass on a fake to ask whether it is real: what it claims counts whoever forwarded it.
  for (const inner of forwardedSenders(parsed)) {
    if (known.has(inner.address) || own.some((o) => o.toLowerCase() === inner.address)) continue
    const at = domainToASCII(domainOf(inner.address)) || domainOf(inner.address)
    const what = inner.attached ? 'The message attached here' : 'The message forwarded here'
    const claimed = claimedSender(inner.name, at)
    if (claimed) hints.push(`${what} says it's from ${claimed}, but it was sent from ${shown(siteOf(at))}.`)
    const like = !claimed && lookalike(at, [...known, ...own].map(domainOf), what)
    if (like) hints.push(like)
  }
  return [...new Set(hints)]
}

// Sites that newsletters send their links through to count clicks: a link to one says nothing of where it ends up.
const TRACKERS = new Set(
  'list-manage.com mailchimp.com mcusercontent.com sendgrid.net mandrillapp.com mailgun.org mailgun.net sparkpostmail.com hubspotlinks.com hs-analytics.net exacttarget.com mailjet.com mjt.lu sendibt2.com sendibt3.com brevo.com klclick.com klclick1.com klclick2.com klclick3.com rs6.net awstrack.me campaign-archive.com cmail19.com cmail20.com createsend.com convertkit-mail.com ck.page substack.com beehiiv.com mailerlite.com mlsend.com urldefense.com mimecast.com mimecastprotect.com'.split(' '),
)

/** Where a link really goes, out of the wrappers mail providers put around every link: Microsoft's Safe Links and Google's redirect. */
export function destinationOf(href: string) {
  let current = href
  for (let depth = 0; depth < 8 && URL.canParse(current); depth++) {
    const url = new URL(current), host = url.hostname, site = siteOf(host)
    const microsoft = host === 'safelinks.protection.outlook.com' || host.endsWith('.safelinks.protection.outlook.com')
    const google = labelOf(host) === 'google' && (host === site || host === `www.${site}`) && represents(GOOGLE, host)
    const inner = microsoft ? url.searchParams.get('url') : google && url.pathname === '/url' ? url.searchParams.get('q') ?? url.searchParams.get('url') : null
    if (!inner || !/^https?:\/\//i.test(inner) || !URL.canParse(inner)) break
    current = inner
  }
  return current
}

const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem|%)?|opacity\s*:\s*0|max-height\s*:\s*0|width\s*:\s*0)\s*(?:!important\s*)?(?:;|$)/i

/** An element's text as a reader sees it: what a style or `hidden` hides is left out. */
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
 * The links in a message's HTML whose text is an address on another site than the one they go to ("www.paypal.com",
 * to paypal-verify.ru): [{ href, says, goes }], by their sites. A link through a newsletter's click counter, and one whose
 * text is the sender's own site, a newsletter's links going through its mail service, say nothing.
 */
export function deceptiveLinks(parsed: ParsedMail) {
  if (!parsed.html) return []
  const sender = home([parsed.from?.value ?? []].flat()[0]?.address?.split('@').pop())
  const { document } = parseHTML(`<!doctype html><html><body>${parsed.html}</body></html>`)
  const found: { href: string; says: string; goes: string }[] = []
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')!.trim()
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) continue
    // As it reads: without what is hidden, and without characters that show nothing (zero-width spaces, a soft hyphen), or a final dot.
    // A space stays, so that words before a site ("Datenschutzerklärung von Trip.com") don't run together into one.
    const text = shownText(a).replace(/\p{Cf}+/gu, '').replace(/\s+/g, ' ').trim().replace(/^<|>$/g, '').replace(/\.+$/, '')
    const said = text.match(/^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?::\d+)?(?:[/?#].*)?$/iu)?.[1]
    if (!said) continue
    const parts = parse(said)
    if (!parts.isIcann || !parts.domain) continue
    // A file's name, README.md or report.zip, as the link's own address ends with it, is no site.
    if (namesFile(text, href, parts.publicSuffix)) continue
    const says = home(domainToASCII(said) || said)
    const goes = home(new URL(destinationOf(href)).hostname)
    if (says === goes || says === sender || TRACKERS.has(goes)) continue
    if (!found.some((f) => f.href === new URL(href).href)) found.push({ href: new URL(href).href, says, goes })
  }
  return found
}

// Top-level domains that are also the ends of file names, so that a link reading "README.md" is mostly no site.
const FILE_ENDS = new Set(['zip', 'mov', 'md', 'py', 'sh', 'ps', 'pm'])

/** Whether a link's text, a name ending in one of those, is the name of the file its address ends with. */
function namesFile(text: string, href: string, suffix: string | null) {
  if (!suffix || !FILE_ENDS.has(suffix)) return false
  try {
    const path = decodeURIComponent(new URL(href).pathname).toLowerCase()
    return path.endsWith(`/${text.toLowerCase()}`)
  } catch {
    return false
  }
}

// What mail apps write above a message they forward, in the languages here and its neighbours'.
const FORWARDED = /\b(?:fwd?|wg|tr|rv|enc|doorst|vs|vb)\s*:/i
const FORWARD_LINE = /forwarded message|weitergeleitete nachricht|anfang der weitergeleiteten|begin forwarded message|message transféré|messaggio inoltrato|mensaje reenviado|doorgestuurd bericht/i
const FROM_LINE = /^(?:from|von|de|da|van|från|fra|od)\s*:\s*(.*)$/i
const SUBJECT_LINE = /^(?:subject|betreff|objet|oggetto|asunto|onderwerp|assunto|ämne|emne|temat)\s*:/i

/**
 * Whom the messages forwarded in this one are from, as [{ name, address, attached }]: a forward's header block in its text,
 * a From line with a Subject line a few lines below ("Von: …", "Betreff: …", as mail apps write it, also quoted with ">"),
 * and the From of a message attached whole.
 */
export function forwardedSenders(parsed: ParsedMail) {
  const found: { name: string; address: string; attached: boolean }[] = []
  const add = (value: string, attached: boolean) => {
    const person = addressparser(value.replace(/\[mailto:([^\]\s]+)\]/i, '<$1>'), { flatten: true })[0]
    const address = person?.address?.toLowerCase()
    if (address?.includes('@') && !found.some((f) => f.address === address)) found.push({ name: person.name ?? '', address, attached })
  }
  const text = parsed.text ?? ''
  if (FORWARDED.test(parsed.subject ?? '') || FORWARD_LINE.test(text)) {
    const lines = text.split(/\r?\n/).map((l) => l.replace(/^[>\s]+/, '').trim())
    lines.forEach((line, i) => {
      const from = line.match(FROM_LINE)
      if (!from || !lines.slice(i + 1, i + 8).some((l) => SUBJECT_LINE.test(l))) return
      // A long address may go on in the next line, until the next field.
      let value = from[1]
      for (let j = i + 1; j < lines.length && lines[j] && !/^[\p{L} -]{2,20}:/u.test(lines[j]); j++) value += lines[j]
      add(value, false)
    })
  }
  for (const a of parsed.attachments ?? []) {
    if (a.contentType !== 'message/rfc822' || !a.content) continue
    const head = a.content.toString('utf8').split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ')
    const from = head.match(/^from:[ \t]*(.*)$/im)
    if (from) add(libmime.decodeWords(from[1]), true)
  }
  return found
}

/**
 * What to say of password-protected attachments from someone the user hasn't written to: a common way to send malware,
 * as the provider's virus check can't look inside them, the more so with the password in the message beside them.
 */
function lockedFiles(parsed: ParsedMail) {
  const locked = (parsed.attachments ?? []).filter((a) => !a.related && isLocked(a.content, a.filename ?? ''))
  if (!locked.length) return null
  const what = locked.length > 1 ? 'Its attachments are' : `“${locked[0].filename ?? 'Its attachment'}” is`
  const told = givesPassword(parsed.text) ? `, and the password is in the message` : ''
  return `${what} password-protected, so your mail provider couldn't check ${locked.length > 1 ? 'them' : 'it'} for viruses${told}.`
}

/**
 * The From domain when the user's provider says it could not confirm the message came from there: DMARC failed, or SPF failed
 * for that domain with no DKIM signature of it passing. Only the topmost Authentication-Results its own provider added counts,
 * as a sender can write any further one into the message itself.
 */
export function unauthenticated(parsed: ParsedMail, account: Receiver | undefined, domain: string) {
  const results = trustedResults(parsed.headerLines ?? [], account)
  if (!results) return null
  const of = (method: string) => results.filter((r) => r.method === method)
  const aligned = (d?: string) => Boolean(d) && home(d) === home(domain)
  // Microsoft's own verdict, which weighs what forwarding did to the message (through ARC) where DMARC does not.
  if (of('compauth').some((r) => r.result === 'pass')) return null
  const dmarc = of('dmarc')
  if (dmarc.some((r) => r.result === 'pass')) return null
  const dkimPassed = of('dkim').filter((r) => r.result === 'pass')
  if (dmarc.some((r) => r.result === 'fail')) {
    // A mailing list changes the messages it passes on, which breaks their DKIM; it signs them itself instead.
    const list = listDomain(parsed)
    if (list && dkimPassed.some((r) => home(signer(r)) === home(list))) return null
    return home(domain)
  }
  const spfFailed = of('spf').some((r) => r.result === 'fail' && aligned(domainOf(r.props['smtp.mailfrom']) || r.props['smtp.helo']))
  if (spfFailed && !dkimPassed.some((r) => aligned(signer(r)))) return home(domain)
  return null
}

const signer = (r: AuthResult) => r.props['header.d'] ?? domainOf(r.props['header.i'])

function listDomain(parsed: ParsedMail) {
  const line = parsed.headerLines?.find((l) => l.key === 'list-id')?.line ?? ''
  const name = line.match(/<([^<>]+)>/)?.[1] ?? line.replace(/^[^:]*:/, '')
  return name.includes('.') ? name.trim().toLowerCase() : null
}

/**
 * The results of the Authentication-Results header the account's provider added: the topmost naming it as authserv-id, or
 * on Microsoft the topmost; for other hosts also the topmost if it is above every Received header, so added on delivery.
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

/** The domains whose authserv-id the account's provider uses: by its kind, and else those of its servers and its address. */
function checkers(account?: Receiver): string[] {
  if (!account) return []
  if (account.kind && PROVIDERS[account.kind]) return PROVIDERS[account.kind]
  const own = [account.imap?.host, domainOf(account.email)].filter(Boolean).map(home)
  return [...new Set([...own, ...own.flatMap((d) => CHECKERS[d] ?? [])])]
}

/**
 * An Authentication-Results header's value (RFC 8601) as { authserv, results: [{ method, result, props }] }; comments go,
 * and a header without an authserv-id, as Microsoft writes it, has results from its first part on.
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
      // A value may hold an = of its own, as the sender picks an address.
      const props = Object.fromEntries(rest.filter((r) => r.includes('=')).map((r) => [r.slice(0, r.indexOf('=')).toLowerCase(), r.slice(r.indexOf('=') + 1).replace(/^"|"$/g, '').toLowerCase()]))
      return { method: method.toLowerCase(), result: (result || '').toLowerCase(), props }
    })
  return { authserv, results }
}

const ADDRESS_IN_NAME = /(?<![^\s<>"'(),;:@])[^\s<>"'(),;:@]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi

/** Receiver-validated mark/domain evidence; never a safety verdict or permission to fetch an untrusted logo. */
export function validatedMark(parsed: ParsedMail, account?: Receiver) {
  // Unknown receivers' header placement is enough for a warning, but not for positive certification evidence.
  const known = (account?.kind && PROVIDERS[account.kind]) || Object.keys(CHECKERS).some((d) => home(account?.imap?.host) === d)
  if (!known) return null
  const domain = domainToASCII(domainOf(parsed.from?.value?.[0]?.address ?? ''))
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
 * Whom a sender's name claims to be, when its address is somewhere else: an address or a domain in it ("ceo@company.com"),
 * or a brand and nothing more ("PayPal Support"). A name that says it came through someone else ("Anna via the list") claims nothing.
 */
export function claimedSender(name: string, domain: string) {
  if (!name || /\b(?:via|on behalf of|im auftrag von)\b/i.test(name)) return null
  // Each match starts where a run of its characters does, not at every one of them, so a long name costs no more than its length.
  for (const [address] of name.matchAll(ADDRESS_IN_NAME)) {
    if (!related(domainOf(address), domain)) return address.toLowerCase()
  }
  const rest = name.replace(ADDRESS_IN_NAME, ' ')
  for (const [named] of rest.matchAll(/(?<![\w.])(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}\b/gi)) {
    // A word with a dot is a site only where its end is a top-level domain: "Node.js Weekly" and "max.mustermann" are no one's.
    const where = named.length <= 253 && parse(named).isIcann ? named : null
    if (where && !related(named, domain)) return named.toLowerCase()
  }
  // Words as they look, so that "PayPaI" with a capital I, "Pаypal" with a Cyrillic а and "Pay Pal" all read as PayPal.
  const all = wordsOf(rest)
  if (!catalogueCurrent()) return null
  const words = nearBrand(all)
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
    // Shared names may describe distinct entities. An exact current assertion for any matching entity resolves it.
    if (represents(entity, domain)) return null
    // Letters other than the brand's are there to deceive, and the name is worth showing as it is written.
    const written = rest.replace(/\p{Cf}/gu, '').trim()
    claims.push({ said: found.said, written, length: wordsOf(found.said).join('').length })
  }
  const found = claims.toSorted((a, b) => b.length - a.length)[0]
  if (!found) return null
  if (!bare(found.written).includes(bare(found.said))) return `“${found.written}” (made to look like ${found.said})`
  return displayed(name, found.said) ?? found.said
}

const FILLER_LOOKS = new Set([...FILLER].map(nameKey))

// The words of every brand's names, and as many letters as a brand, also written in look-alikes, can run to.
let brandWords: Set<string> | undefined, brandReach: number | undefined
/**
 * The words of a name where a brand can be, so that a long name costs no more than its length: a brand takes in every word
 * that is neither filler nor some brand's own, so they lie no further apart than a brand reaches, and it lies no further
 * from them. Null where they lie further apart, which claims no brand.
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

/** A name's words as they look, without the signs between them: "HM Revenue & Customs" → hm, revenue, customs. */
const wordsOf = (text: string) => look(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

// Each brand's names, longest first, with their words and letters: worked out once, not for every name read.
type BrandName = { said: string; pieces: string[]; whole: string }
type Run = { to: number; joined: string }
let brandNames: Map<Entity, BrandName[]> | undefined, brandLongest: number | undefined
const namesOf = (entity: Entity) => {
  brandNames ??= new Map(catalogue.map((e) => [e, e.names.map((said) => ({ said, pieces: wordsOf(said), whole: wordsOf(said).join('') })).toSorted((a, b) => b.whole.length - a.whole.length)]))
  return brandNames.get(entity)!
}

/** From each of `words`, the words after it run together, { to, joined }, until they are as long as the longest brand. */
function runsOf(words: string[]) {
  const longest = (brandLongest ??= Math.max(...catalogue.flatMap((e) => namesOf(e).map((n) => n.whole.length))))
  return words.map((_, from) => {
    const runs: Run[] = []
    for (let to = from + 1, joined = ''; to <= words.length && joined.length < longest; to++) runs.push({ to, joined: (joined += words[to - 1]) })
    return runs
  })
}

/** `fn` remembering what it gave for each text, for a name whose words run together the same way for every brand. */
const remembered = <T>(fn: (text: string) => T) => {
  const seen = new Map<string, T>()
  return (text: string) => {
    if (!seen.has(text)) seen.set(text, fn(text))
    return seen.get(text) as T
  }
}

/**
 * Where one of a brand's names is among `words`, also run together or split up ("Pay Pal", "P a y P a l"): { said, from, to }.
 * `runs` are `words`' own, from `runsOf`; `looks` gives a text's skeleton.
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

/** Only the letters and digits of a text, as written. */
const bare = (text: string) => text.replace(/\p{Cf}/gu, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The brand as the sender's name spells it, "PayPal" for "paypal", or null where it spells it apart. */
const displayed = (name: string, said: string) =>
  name.normalize('NFKC').match(new RegExp(said.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+'), 'iu'))?.[0] ?? null

/**
 * A sentence when `domain` only looks like one of `others`, or one of the domains phishing imitates most; else null.
 * `what` is what was sent, "This" message or "The message forwarded here".
 */
export function lookalike(domain: string, others: string[], what = 'This') {
  domain = domainToASCII(domain.toLowerCase().replace(/\.$/, '')) || domain
  const at = siteOf(domain)
  const label = labelOf(at)
  if (!label) return null
  const candidates = [...new Set([...others.map(siteOf), ...TARGETS])].filter(Boolean)
  // A popular domain in front of another remains deceptive even on a popular hosting service.
  const before = `.${domainToUnicode(domain.slice(0, -at.length))}`
  const parts = before.split('.').filter(Boolean)
  const hyphenated = new Set(parts.filter((p) => p.includes('-')).map(skeleton))
  const posed = (parts.length >= 2 || hyphenated.size) && (candidates.find((f) =>
    (before.includes(`.${f}.`) || hyphenated.has(TARGET_POSED.get(f) ?? skeleton(f.replaceAll('.', '-')))) && !related(at, f)) || posedPopular(before, at))
  if (posed) return `${what} was sent from ${shown(domain)}, which belongs to ${shown(at)}, not to ${posed}.`
  if (candidates.includes(at) || POPULAR.has(at)) return null
  for (const other of candidates) {
    // The same name in another country, such as company.de beside company.com, is usually the same company.
    const otherLabel = TARGET_LABELS.get(other) ?? labelOf(other)
    if (otherLabel && (otherLabel !== label || at !== home(at)) && looksLike(label, otherLabel) && !related(at, other)) {
      return `${what} was sent from ${shown(at)}, which looks like ${other} but isn't.`
    }
  }
  const popular = popularLike(at, label)
  if (popular) return `${what} was sent from ${shown(at)}, which looks like ${popular} but isn't.`
  const brand = brandOf(label, domain)
  if (brand) return `${what} was sent from ${shown(at)}, which uses ${brand}'s name.`
  return null
}

/**
 * The brand a domain's name dresses up in, "paypal-secure-login" or "appleid-verify", when it is none of the brand's own:
 * its name and nothing but words such as "login" or "security" beside it, with a hyphen or, for longer names, without.
 */
function brandOf(label: string, domain: string) {
  if (!catalogueCurrent()) return null
  const parts = nameKey(domainToUnicode(label)).split('-').filter(Boolean)
  for (const entity of catalogue) for (const said of entity.names) {
    const name = wordsOf(said).join('')
    if (name.length < 3 || name.includes('.')) continue
    // The brand's name alone is the brand in another country, or one `looksLike` already took for it.
    if (represents(entity, domain) || parts.join('') === name) continue
    const at = parts.findIndex((p) => p === name || (name.length >= 5 && (p.startsWith(name) || p.endsWith(name))))
    if (at === -1) continue
    const beside = [...parts.slice(0, at), parts[at].replace(name, ''), ...parts.slice(at + 1)].filter(Boolean)
    if (beside.length && beside.every((w) => FILLER_LOOKS.has(w))) return said
  }
  return null
}

/**
 * Whether one name passes for another at a glance: written with letters that look alike ("paypa1", "rnicrosoft", a Cyrillic "а"),
 * two letters swapped, one letter more or less in a longer name, or a hyphen. Other changes of a letter read as another name,
 * as "tu-berlin" beside "hu-berlin" does. `looks` gives a name's skeleton.
 */
export function looksLike(a: string, b: string, looks: (text: string) => string = skeleton) {
  if (a === b || looks(a) === looks(b) || ((a.includes('-') || b.includes('-')) && a.replace(/-/g, '') === b.replace(/-/g, ''))) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.length - short.length === 1) {
    if (short.length < 5) return false
    // The letter more is where they first differ.
    let i = 0
    while (i < short.length && short[i] === long[i]) i++
    return long.slice(i + 1) === short.slice(i)
  }
  if (a.length !== b.length || a.length < 5) return false
  const differ: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && differ.push(i) > 2) return false
  return differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]]
}

/** A domain's name as it looks, in Unicode. */
const skeleton = (name: string) => unicodeSkeleton(domainToUnicode(name).toLowerCase())

/** Text as it looks: without invisible characters or accents, in small letters, with letters that look alike made one. */
const look = nameKey

const POPULAR = new Set(popularDomains)
const TARGETS = [...new Set([...popularDomains.slice(0, topCount), ...catalogue.flatMap((e) => e.assertions.map((a) => a.host))])]
const TARGET_LABELS = new Map(TARGETS.map((d) => [d, labelOf(d)]))
const TARGET_POSED = new Map(TARGETS.map((d) => [d, skeleton(d.replaceAll('.', '-'))]))
// Index once, rather than comparing every message with thousands of domains. The larger bucket only supplies
// visual confusables; one missing/extra/swapped letter is checked against the most popular bucket, as in Chromium.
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

// One substituted letter is useful for high-ranked targets, but too broad for arbitrary correspondents' domains.
const substituted = (a: string, b: string) => a.length >= 5 && a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1
