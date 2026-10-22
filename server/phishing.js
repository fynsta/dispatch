import { domainToASCII, domainToUnicode } from 'node:url'
import { getDomain, getDomainWithoutSuffix } from 'tldts'
import { givesPassword, isLocked } from './protect.js'

/*
 * Reasons to distrust a message, from its headers alone and on this Mac: whether the user's own mail provider could confirm
 * where it came from, whether its sender's name claims someone its address is not, whether it comes from a domain that
 * only looks like one the user writes to, and whether a stranger sends files nothing could check. Each reason is a sentence for the reader to show above the message; most mail has none.
 */

// Who adds the Authentication-Results header that counts, by the kind of account: its authserv-id names one of these domains.
// Microsoft's names none; its header is the topmost one anyway, as it removes those that came with the message.
const PROVIDERS = {
  google: ['google.com'],
  microsoft: ['outlook.com', 'office365.com', 'microsoft.com'],
}
// Hosts whose IMAP server is on another domain than the one that checks their mail.
const CHECKERS = { 'fastmail.com': ['messagingengine.com'], 'icloud.com': ['apple.com', 'me.com'], 'me.com': ['apple.com', 'icloud.com'] }

// Names that phishing borrows, the first as the brand writes it, each with the domains (without their suffix, so any country's) that mail in its name comes from.
const BRANDS = [
  [['PayPal'], ['paypal', 'paypal-communication']],
  [['Apple', 'Apple ID', 'icloud', 'itunes', 'app store'], ['apple', 'icloud', 'me', 'mac', 'itunes']],
  [['Microsoft', 'Microsoft 365', 'office 365', 'office', 'outlook', 'onedrive', 'sharepoint', 'teams'], ['microsoft', 'outlook', 'office', 'office365', 'live', 'hotmail', 'microsoftonline', 'msn', 'onedrive', 'sharepoint', 'skype', 'azure', 'xbox', 'bing']],
  [['Google', 'Gmail', 'google workspace', 'youtube'], ['google', 'gmail', 'googlemail', 'youtube', 'withgoogle']],
  [['Amazon', 'Amazon Prime', 'AWS', 'amazon web services'], ['amazon', 'aws', 'primevideo', 'audible']],
  [['Netflix'], ['netflix']],
  [['DHL', 'Deutsche Post'], ['dhl', 'deutschepost', 'dpdhl']],
  [['FedEx'], ['fedex']],
  [['UPS'], ['ups']],
  [['DPD'], ['dpd']],
  [['DocuSign'], ['docusign']],
  [['Dropbox'], ['dropbox', 'dropboxmail']],
  [['LinkedIn'], ['linkedin']],
  [['Facebook', 'Meta'], ['facebook', 'facebookmail', 'meta', 'fb']],
  [['Instagram'], ['instagram', 'facebookmail']],
  [['WhatsApp'], ['whatsapp', 'facebookmail']],
  [['eBay'], ['ebay']],
  [['Coinbase'], ['coinbase']],
  [['Binance'], ['binance']],
  [['Deutsche Bank'], ['db', 'deutsche-bank']],
  [['Commerzbank'], ['commerzbank']],
  [['ING'], ['ing', 'ing-diba']],
  [['N26'], ['n26']],
  [['Revolut'], ['revolut']],
  [['PostFinance'], ['postfinance']],
  [['UBS'], ['ubs']],
  [['Telekom'], ['telekom', 't-online']],
  [['Vodafone'], ['vodafone']],
  [['Swisscom'], ['swisscom']],
  [['Adobe', 'Adobe Sign', 'adobe acrobat sign'], ['adobe', 'adobesign', 'echosign']],
  [['Zoom'], ['zoom']],
  [['Spotify'], ['spotify']],
  [['Steam'], ['steampowered', 'steamcommunity']],
  [['Stripe'], ['stripe']],
]
// Words a sender's name or domain has beside a brand, which leave nothing else to it: "PayPal Support", "Apple ID Security Team",
// "paypal-secure-login.com".
const FILLER = new Set(
  'the your from by official team support service services customer customers care help helpdesk center centre desk department security secure account accounts billing payment payments notification notifications alert alerts info information online update updates verification verify confirm confirmation login signin sign in logon unlock recovery restore protection fraud resolution noreply no reply admin administrator administration mail email id store developer bank banking delivery tracking parcel shipping shipment paket sendung refund refunds invoice rechnung wallet member members rewards inc ltd llc gmbh ag kundenservice kundendienst sicherheit konto benachrichtigung de en deutschland germany schweiz switzerland europe international global'.split(
    ' ',
  ),
)
// Domains well enough known to be imitated, beside those the user writes to: these, and the brands' longer names in .com.
const FAMOUS = [
  ...new Set([
    ...['paypal.com', 'apple.com', 'icloud.com', 'microsoft.com', 'outlook.com', 'office.com', 'live.com', 'google.com', 'gmail.com', 'amazon.com', 'netflix.com', 'dhl.com', 'fedex.com', 'docusign.com', 'dropbox.com', 'linkedin.com', 'facebook.com', 'instagram.com', 'ebay.com', 'coinbase.com', 'binance.com', 'adobe.com'],
    ...BRANDS.flatMap(([, labels]) => labels.filter((l) => l.length >= 5).map((l) => `${l}.com`)),
  ]),
]

// Letters of other alphabets that look like Latin ones, and Latin letters, digits and signs that look like others.
const CONFUSABLE = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', ү: 'y', і: 'l', ј: 'j', ӏ: 'l', ԁ: 'd', ԛ: 'q', ԝ: 'w', ѕ: 's', һ: 'h', к: 'k', м: 'm', т: 't', в: 'b', н: 'h', ԍ: 'g',
  α: 'a', ο: 'o', ρ: 'p', ν: 'v', ι: 'l', κ: 'k', τ: 't', υ: 'u', χ: 'x', ε: 'e', ϲ: 'c', ı: 'l', ł: 'l', ɑ: 'a', ɡ: 'g', ɩ: 'l', ɪ: 'l', ǀ: 'l',
  0: 'o', 1: 'l', 3: 'e', 5: 's', i: 'l', '|': 'l', '@': 'a', $: 's',
}

/** Where a domain belongs: its registrable part, "mail.paypal.co.uk" → "paypal.co.uk", or the name itself where it has none. */
const home = (domain) => (domain ? (getDomain(domain, { allowPrivateDomains: false }) ?? domain).toLowerCase() : '')
const domainOf = (address) => address?.split('@').pop()?.toLowerCase() ?? ''
/** A domain as people read it, with the form it really has beside it where it is written in other letters: "pаypal.com (xn--pypal-4ve.com)". */
const shown = (domain) => (domain.includes('xn--') ? `${domainToUnicode(domain)} (${domain})` : domain)

/**
 * The sentences that say why a message may not be from whom it says, or none. `account` is the one it came to;
 * `known` the addresses the user has written to, and `own` the user's own, whose domains other mail may imitate.
 */
export function hintsOf(parsed, { account, known = new Set(), own = [] } = {}) {
  const from = [parsed.from?.value ?? []].flat()[0]
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@')) return []
  // mailparser hands over a domain in other letters as Unicode; its ASCII form, punycode, is what it is.
  const domain = domainToASCII(domainOf(address)) || domainOf(address)
  const hints = []
  // Failed authentication counts whoever the sender is; the rest not for people the user writes to.
  const failed = unauthenticated(parsed, account, domain)
  if (failed) hints.push(`Your mail provider could not confirm that this came from ${shown(failed)}.`)
  if (!known.has(address)) {
    const claimed = claimedSender(from.name ?? '', domain)
    if (claimed) hints.push(`This says it's from ${claimed}, but it was sent from ${shown(home(domain))}.`)
    const like = lookalike(domain, [...known, ...own].map(domainOf))
    if (like) hints.push(like)
    // What the user sent, in Sent, is theirs.
    const locked = !own.some((o) => o.toLowerCase() === address) && lockedFiles(parsed)
    if (locked) hints.push(locked)
  }
  // Answers going elsewhere is common enough alone, from mailing lists and help desks; with another reason, it is worth saying.
  if (hints.length) {
    const elsewhere = [parsed.replyTo?.value ?? []].flat().find((p) => p.address && home(domainOf(p.address)) !== home(domain))
    if (elsewhere) hints.push(`Replies would go to ${elsewhere.address.toLowerCase()}, not to ${shown(home(domain))}.`)
  }
  return hints
}

/**
 * What to say of password-protected attachments from someone the user hasn't written to: a common way to send malware,
 * as the provider's virus check can't look inside them, the more so with the password in the message beside them.
 */
function lockedFiles(parsed) {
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
export function unauthenticated(parsed, account, domain) {
  const results = trustedResults(parsed.headerLines ?? [], account)
  if (!results) return null
  const of = (method) => results.filter((r) => r.method === method)
  const aligned = (d) => Boolean(d) && home(d) === home(domain)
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

const signer = (r) => r.props['header.d'] ?? domainOf(r.props['header.i'])

function listDomain(parsed) {
  const line = parsed.headerLines?.find((l) => l.key === 'list-id')?.line ?? ''
  const name = line.match(/<([^<>]+)>/)?.[1] ?? line.replace(/^[^:]*:/, '')
  return name.includes('.') ? name.trim().toLowerCase() : null
}

/**
 * The results of the Authentication-Results header the account's provider added: the topmost naming it as authserv-id, or
 * on Microsoft the topmost; for other hosts also the topmost if it is above every Received header, so added on delivery.
 */
function trustedResults(lines, account) {
  const headers = lines.map((l, index) => ({ ...l, index })).filter((l) => l.key === 'authentication-results')
  if (!headers.length) return null
  const parsed = headers.map((h) => ({ ...readResults(h.line.replace(/^[^:]*:/, '')), index: h.index }))
  const ids = checkers(account)
  const trusted =
    parsed.find((p) => p.authserv && ids.some((id) => p.authserv === id || p.authserv.endsWith(`.${id}`))) ??
    (account?.kind === 'microsoft' ? parsed.find((p) => !p.authserv) : null) ??
    (account?.kind !== 'google' && account?.kind !== 'microsoft' && parsed[0].index < firstReceived(lines) ? parsed[0] : null)
  return trusted?.results ?? null
}

const firstReceived = (lines) => {
  const at = lines.findIndex((l) => l.key === 'received')
  return at === -1 ? Infinity : at
}

/** The domains whose authserv-id the account's provider uses: by its kind, and else those of its servers and its address. */
function checkers(account) {
  if (!account) return []
  if (PROVIDERS[account.kind]) return PROVIDERS[account.kind]
  const own = [account.imap?.host, domainOf(account.email)].filter(Boolean).map(home)
  return [...new Set([...own, ...own.flatMap((d) => CHECKERS[d] ?? [])])]
}

/**
 * An Authentication-Results header's value (RFC 8601) as { authserv, results: [{ method, result, props }] }; comments go,
 * and a header without an authserv-id, as Microsoft writes it, has results from its first part on.
 */
export function readResults(value) {
  let text = value.replace(/\r?\n[ \t]+/g, ' ')
  for (let last = null; last !== text; ) (last = text), (text = text.replace(/\([^()]*\)/g, ' '))
  const parts = text.split(';').map((p) => p.trim()).filter(Boolean)
  const authserv = parts[0] && !/^[\w.-]+\s*=/.test(parts[0]) ? parts.shift().split(/\s+/)[0].toLowerCase() : null
  const results = parts
    .filter((p) => /^[\w.-]+\s*=/.test(p) && !/^none$/i.test(p))
    .map((p) => {
      const [first, ...rest] = p.split(/\s+/).filter(Boolean)
      const [method, result] = first.split('=')
      const props = Object.fromEntries(rest.map((r) => r.split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k.toLowerCase(), v.replace(/^"|"$/g, '').toLowerCase()]))
      return { method: method.toLowerCase(), result: (result || '').toLowerCase(), props }
    })
  return { authserv, results }
}

/**
 * Whom a sender's name claims to be, when its address is somewhere else: an address or a domain in it ("ceo@company.com"),
 * or a brand and nothing more ("PayPal Support"). A name that says it came through someone else ("Anna via the list") claims nothing.
 */
export function claimedSender(name, domain) {
  if (!name || /\b(?:via|on behalf of|im auftrag von)\b/i.test(name)) return null
  const at = home(domain)
  for (const [address] of name.matchAll(/[^\s<>"'(),;:@]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi)) {
    if (home(domainOf(address)) !== at) return address.toLowerCase()
  }
  const rest = name.replace(/[^\s<>"'(),;:@]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi, ' ')
  for (const [named] of rest.matchAll(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi)) {
    const where = getDomain(named)
    if (where && home(where) !== at) return named.toLowerCase()
  }
  const label = getDomainWithoutSuffix(domain) ?? ''
  // Words as they look, so that "PayPaI" with a capital I, "Pаypal" with a Cyrillic а and "Pay Pal" all read as PayPal.
  const words = look(rest).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  for (const [names, labels] of BRANDS) {
    if (labels.includes(label)) continue
    const found = brandIn(words, names)
    if (!found) continue
    const own = new Set(names.flatMap((n) => look(n).split(' ')))
    const left = [...words.slice(0, found.from), ...words.slice(found.to)].filter((w) => !FILLER_LOOKS.has(w) && !own.has(w))
    if (left.length) continue
    // Letters other than the brand's are there to deceive, and the name is worth showing as it is written.
    const written = rest.replace(/\p{Cf}/gu, '').trim()
    if (!bare(written).includes(bare(found.said))) return `“${written}” (made to look like ${names[0]})`
    return displayed(name, found.said) ?? names[0]
  }
  return null
}

const FILLER_LOOKS = new Set([...FILLER].map((w) => look(w)))

/** Where one of a brand's names is among `words`, also run together or split up ("Pay Pal", "P a y P a l"): { said, from, to }. */
function brandIn(words, names) {
  for (const said of names.toSorted((a, b) => b.length - a.length)) {
    const whole = look(said).replace(/ /g, '')
    for (let from = 0; from < words.length; from++) {
      let joined = ''
      for (let to = from + 1; to <= words.length && joined.length < whole.length; to++) {
        joined += words[to - 1]
        if (joined === whole) return { said, from, to }
      }
    }
  }
  return null
}

/** Only the letters and digits of a text, as written. */
const bare = (text) => text.replace(/\p{Cf}/gu, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The brand as the sender's name spells it, "PayPal" for "paypal", or null where it spells it apart. */
const displayed = (name, said) => name.normalize('NFKC').match(new RegExp(said.replace(/ /g, '[^\\p{L}\\p{N}]+'), 'iu'))?.[0] ?? null

/** A sentence when `domain` only looks like one of `others`, or one of the domains phishing imitates most; else null. */
export function lookalike(domain, others) {
  const at = home(domain)
  const label = getDomainWithoutSuffix(at)
  if (!label) return null
  const candidates = [...new Set([...others.map(home), ...FAMOUS])].filter(Boolean)
  if (candidates.includes(at)) return null
  for (const other of candidates) {
    // The same name in another country, such as company.de beside company.com, is usually the same company.
    const otherLabel = getDomainWithoutSuffix(other)
    if (otherLabel && otherLabel !== label && looksLike(label, otherLabel)) {
      return `This was sent from ${shown(at)}, which looks like ${other} but isn't.`
    }
  }
  // A famous domain in front of another, "paypal.com.account-check.net", or written into one of its names, "paypal-com.account-check.net".
  const before = `.${domainToUnicode(domain.slice(0, -at.length))}`
  const posed = FAMOUS.find((f) => before.includes(`.${f}.`) || before.split('.').some((part) => skeleton(part) === skeleton(f.replace('.', '-'))))
  if (posed) return `This was sent from ${shown(domain)}, which belongs to ${shown(at)}, not to ${posed}.`
  const brand = brandOf(label)
  if (brand) return `This was sent from ${shown(at)}, which isn't ${brand}'s.`
  return null
}

/**
 * The brand a domain's name dresses up in, "paypal-secure-login" or "appleid-verify", when it is none of the brand's own:
 * its name and nothing but words such as "login" or "security" beside it, with a hyphen or, for longer names, without.
 */
function brandOf(label) {
  const parts = skeleton(label).split('-').filter(Boolean)
  for (const [names, labels] of BRANDS) {
    const name = look(names[0]).replace(/ /g, '')
    // The brand's name alone is the brand in another country, or one `looksLike` already took for it.
    if (labels.includes(label) || parts.join('') === name) continue
    const at = parts.findIndex((p) => p === name || (name.length >= 5 && (p.startsWith(name) || p.endsWith(name))))
    if (at === -1) continue
    const beside = [...parts.slice(0, at), parts[at].replace(name, ''), ...parts.slice(at + 1)].filter(Boolean)
    if (beside.every((w) => FILLER_LOOKS.has(w))) return names[0]
  }
  return null
}

/**
 * Whether one name passes for another at a glance: written with letters that look alike ("paypa1", "rnicrosoft", a Cyrillic "а"),
 * two letters swapped, one letter more or less in a longer name, or a hyphen. Other changes of a letter read as another name,
 * as "tu-berlin" beside "hu-berlin" does.
 */
export function looksLike(a, b) {
  if (skeleton(a) === skeleton(b) || a.replace(/-/g, '') === b.replace(/-/g, '')) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.length - short.length === 1) return short.length >= 5 && [...long].some((_, i) => long.slice(0, i) + long.slice(i + 1) === short)
  if (a.length !== b.length || a.length < 5) return false
  const differ = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]))
  return differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]]
}

/** A domain's name as it looks, in Unicode. */
const skeleton = (name) => look(domainToUnicode(name))

/** Text as it looks: without invisible characters or accents, in small letters, with letters that look alike made one. */
function look(text) {
  return [...text.replace(/\p{Cf}/gu, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()]
    .map((c) => CONFUSABLE[c] ?? c)
    .join('')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
}
