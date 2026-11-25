import { domainToUnicode } from 'node:url'
import libmime from 'libmime'
import type { ParsedMail } from 'mailparser'
import { parse } from 'tldts'
import type { Person } from '../api/mail.js'
import { forwardInText, writtenPerson } from '../mail/forwarded.ts'
import { bareSubject } from '../mail/subjects.ts'
import { domainOf } from '../text/addresses.ts'
import { linksIn } from '../text/html.ts'
import { patternsFor } from '../text/languages.ts'
import { headerIn, headOf } from '../text/mime.ts'
import { phrase } from '../text/i18n.ts'
import { language, t } from '../text/words.ts'
import { fromUser, senderCheck, senderOf } from './authentication.ts'
import type { Receiver } from './authentication.ts'
import { givesPassword, isLocked } from './protect.ts'
import { popularDomains, topCount } from './data/domain-data.js'
import { home, labelOf, related } from './domains.ts'
import { destinationOf } from './links.ts'
import { asciiDomainOf, asciiHost, siteOf } from '../net/hosts.ts'
import { escapeRegExp } from '../text/patterns.ts'
import { catalogue, catalogueCurrent, represents } from './identity.ts'
import type { Entity } from './identity.ts'
import { nameKey, skeleton as unicodeSkeleton } from './confusables.ts'

const FILLER = new Set(
  'the your from by official team support service services customer customers care help helpdesk center centre desk department security secure account accounts billing payment payments notification notifications alert alerts info information online update updates verification verify confirm confirmation login signin sign in logon unlock recovery restore protection fraud resolution noreply no reply admin administrator administration mail email id store developer bank banking delivery tracking parcel shipping shipment paket sendung refund refunds invoice rechnung wallet member members rewards inc ltd llc gmbh ag kundenservice kundendienst sicherheit konto benachrichtigung de en deutschland germany schweiz switzerland europe international global mein ihr ihre my portal app tax steuer erstattung gov uk us usa österreich austria'.split(
    ' ',
  ),
)

const shown = (domain: string) => (domain.includes('xn--') ? `${domainToUnicode(domain)} (${domain})` : domain)

export function hintsOf(parsed: ParsedMail, { account, known = new Set(), own = [] }: { account?: Receiver; known?: Set<string>; own?: string[] } = {}) {
  const from = senderOf(parsed)
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@')) return []
  const domain = asciiDomainOf(address)
  const hints: string[] = []
  if (senderCheck(parsed, account, domain) === 'failed') hints.push(t('Your mail provider could not confirm that this came from {domain}.', { domain: shown(home(domain)) }))
  if (!known.has(address)) {
    const claimed = claimedSender(from.name ?? '', domain)
    if (claimed) hints.push(saysItsFrom(MESSAGE.self, claimed, domain))
    const like = !claimed && lookalike(domain, [...known, ...own].map(domainOf))
    if (like) hints.push(like)
    const locked = !fromUser(parsed, own, account) && lockedFiles(parsed)
    if (locked) hints.push(locked)
    if (!claimed && !own.some((o) => o.toLowerCase() === address) && namedAsUser(from.name ?? '', own)) hints.push(t('This uses your address as its name, but wasn’t sent by you.'))
    const storage = openStorageIn(parsed)
    if (storage) hints.push(t('Its links open a page anyone can put up on {host}.', { host: storage }))
  }
  if (hints.length) {
    const elsewhere = [parsed.replyTo?.value ?? []].flat().find((p) => p.address && home(domainOf(p.address)) !== home(domain))
    if (elsewhere) hints.push(t('Replies would go to {address}, not to {domain}.', { address: elsewhere.address!.toLowerCase(), domain: shown(home(domain)) }))
  }
  for (const inner of forwardedSenders(parsed)) {
    if (known.has(inner.address) || own.some((o) => o.toLowerCase() === inner.address)) continue
    const at = asciiDomainOf(inner.address)
    const what = inner.attached ? MESSAGE.attached : MESSAGE.forwarded
    const claimed = claimedSender(inner.name, at)
    if (claimed) hints.push(saysItsFrom(what, claimed, at))
    const like = !claimed && lookalike(at, [...known, ...own].map(domainOf), what)
    if (like) hints.push(like)
  }
  return [...new Set(hints)]
}

const MESSAGE = { self: phrase('This'), forwarded: phrase('The message forwarded here'), attached: phrase('The message attached here') }
type Subject = (typeof MESSAGE)[keyof typeof MESSAGE]

const saysItsFrom = (what: Subject, claimed: string, domain: string) =>
  t('{what} says it’s from {claimed}, but it was sent from {site}.', { what: t(what), claimed, site: shown(siteOf(domain)) })

export function spamHintsOf(parsed: ParsedMail, { account, names }: { account?: Receiver; names: ReadonlyMap<string, string> }) {
  const from = senderOf(parsed)
  const address = from?.address?.toLowerCase()
  if (!address?.includes('@') || names.has(address)) return []
  const domain = asciiDomainOf(address)
  const hints: string[] = []
  const elsewhere = addressesNamed(from.name ?? '', names)
  if (elsewhere.length) hints.push(t('You write to {name} at {addresses}, not at {address}.', { name: from.name, addresses: new Intl.ListFormat(language()).format(elsewhere), address }))
  if (senderCheck(parsed, account, domain) === 'unconfirmed') hints.push(t('Nothing confirms that this came from {domain}.', { domain: shown(home(domain)) }))
  return hints
}

function addressesNamed(name: string, names: ReadonlyMap<string, string>) {
  const key = personKey(name)
  if (key.split(' ').length < 2 || patternsFor('onBehalf').some((p) => p.test(name))) return []
  return [...names].filter(([, named]) => personKey(named) === key).map(([address]) => address).slice(0, 2)
}

const personKey = (name: string) => nameKey(name.split('|')[0]).replace(/\s+/g, ' ').trim()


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
    if (from !== undefined) add(writtenPerson(libmime.decodeWords(from)), true)
  }
  return found
}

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

function namedAsUser(name: string, own: string[]) {
  const bare = bareSubject(name.normalize('NFKC').replace(/^\d+\s*x\s*/i, '')).toLowerCase()
  return Boolean(bare) && own.some((o) => bare === o.toLowerCase() || bare === o.toLowerCase().split('@')[0])
}

const OPEN_STORAGE = /(?:^|\.)(storage\.googleapis\.com|firebasestorage\.googleapis\.com|blob\.core\.windows\.net|r2\.dev|s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com|digitaloceanspaces\.com|backblazeb2\.com|ipfs\.io|dweb\.link)$/

function openStorageIn(parsed: ParsedMail) {
  if (!parsed.html) return null
  for (const { href } of linksIn(parsed.html)) {
    const storage = URL.canParse(href) && new URL(destinationOf(href)).hostname.toLowerCase().match(OPEN_STORAGE)?.[1]
    if (storage) return storage
  }
  return null
}

const ADDRESS_IN_NAME = /(?<![^\s<>"'(),;:@])[^\s<>"'(),;:@]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi

export function claimedSender(fullName: string, domain: string) {
  if (!fullName || patternsFor('onBehalf').some((p) => p.test(fullName))) return null
  const name = patternsFor('partner').reduce((left, p) => left.replace(p, ''), fullName)
  for (const [address] of name.matchAll(ADDRESS_IN_NAME)) {
    if (!related(domainOf(address), domain)) return address.toLowerCase()
  }
  const rest = name.replace(ADDRESS_IN_NAME, ' ')
  for (const [named] of rest.matchAll(/(?<![\w.])(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}\b/gi)) {
    const site = named.length <= 253 && parse(named).isIcann ? named : null
    if (site && !related(named, domain)) return named.toLowerCase()
  }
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
    if (represents(entity, domain)) return null
    const written = rest.replace(/\p{Cf}/gu, '').trim()
    claims.push({ said: found.said, written, length: wordsOf(found.said).join('').length })
  }
  const longest = claims.toSorted((a, b) => b.length - a.length)[0]
  if (!longest) return null
  if (!bare(longest.written).includes(bare(longest.said))) return t('“{written}” (made to look like {said})', longest)
  return displayed(name, longest.said) ?? longest.said
}

const FILLER_LOOKS = new Set([...FILLER].map(nameKey))

let brandWords: Set<string> | undefined, brandReach: number | undefined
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

const wordsOf = (text: string) => nameKey(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

type BrandName = { said: string; pieces: string[]; whole: string }
type Run = { to: number; joined: string }
let brandNames: Map<Entity, BrandName[]> | undefined, brandLongest: number | undefined
const namesOf = (entity: Entity) => {
  brandNames ??= new Map(catalogue.map((e) => [e, e.names.map((said) => ({ said, pieces: wordsOf(said), whole: wordsOf(said).join('') })).toSorted((a, b) => b.whole.length - a.whole.length)]))
  return brandNames.get(entity)!
}

function runsOf(words: string[]) {
  const longest = (brandLongest ??= Math.max(...catalogue.flatMap((e) => namesOf(e).map((n) => n.whole.length))))
  return words.map((_, from) => {
    const runs: Run[] = []
    for (let to = from + 1, joined = ''; to <= words.length && joined.length < longest; to++) runs.push({ to, joined: (joined += words[to - 1]) })
    return runs
  })
}

const remembered = <T>(fn: (text: string) => T) => {
  const seen = new Map<string, T>()
  return (text: string) => {
    if (!seen.has(text)) seen.set(text, fn(text))
    return seen.get(text) as T
  }
}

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

const bare = (text: string) => text.replace(/\p{Cf}/gu, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const displayed = (name: string, said: string) =>
  name.normalize('NFKC').match(new RegExp(said.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(escapeRegExp).join('[^\\p{L}\\p{N}]+'), 'iu'))?.[0] ?? null

const looksLikeHint = (what: string, site: string, other: string) => t('{what} was sent from {site}, which looks like {other} but isn’t.', { what, site: shown(site), other })

function lookalike(domain: string, others: string[], subject: Subject = MESSAGE.self) {
  const what = t(subject)
  domain = asciiHost(domain) || domain
  const at = siteOf(domain)
  const label = labelOf(at)
  if (!label) return null
  const candidates = [...new Set([...others.map(siteOf), ...TARGETS])].filter(Boolean)
  const before = `.${domainToUnicode(domain.slice(0, -at.length))}`
  const parts = before.split('.').filter(Boolean)
  const hyphenated = new Set(parts.filter((p) => p.includes('-')).map(skeleton))
  const posed = (parts.length >= 2 || hyphenated.size) && (candidates.find((f) =>
    (before.includes(`.${f}.`) || hyphenated.has(TARGET_POSED.get(f) ?? skeleton(f.replaceAll('.', '-')))) && !related(at, f)) || posedPopular(before, at))
  if (posed) return t('{what} was sent from {domain}, which belongs to {site}, not to {posed}.', { what, domain: shown(domain), site: shown(at), posed })
  if (candidates.includes(at) || POPULAR.has(at)) return null
  for (const other of candidates) {
    const otherLabel = TARGET_LABELS.get(other) ?? labelOf(other)
    if (otherLabel && (otherLabel !== label || at !== home(at)) && looksLike(label, otherLabel) && !related(at, other)) return looksLikeHint(what, at, other)
  }
  const popular = popularLike(at, label)
  if (popular) return looksLikeHint(what, at, popular)
  const brand = brandOf(label, domain)
  if (brand) return t('{what} was sent from {site}, which uses {brand}’s name.', { what, site: shown(at), brand })
  return null
}

function brandOf(label: string, domain: string) {
  if (!catalogueCurrent()) return null
  const parts = nameKey(domainToUnicode(label)).split('-').filter(Boolean)
  for (const entity of catalogue) for (const said of entity.names) {
    const name = wordsOf(said).join('')
    if (name.length < 3 || name.includes('.')) continue
    if (represents(entity, domain) || parts.join('') === name) continue
    const at = parts.findIndex((p) => p === name || (name.length >= 5 && (p.startsWith(name) || p.endsWith(name))))
    if (at === -1) continue
    const beside = [...parts.slice(0, at), parts[at].replace(name, ''), ...parts.slice(at + 1)].filter(Boolean)
    if (beside.length && beside.every((w) => FILLER_LOOKS.has(w))) return said
  }
  return null
}

export function looksLike(a: string, b: string, looks: (text: string) => string = skeleton) {
  if (a === b || looks(a) === looks(b) || ((a.includes('-') || b.includes('-')) && a.replace(/-/g, '') === b.replace(/-/g, ''))) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.length - short.length === 1) {
    if (short.length < 5) return false
    let i = 0
    while (i < short.length && short[i] === long[i]) i++
    return long.slice(i + 1) === short.slice(i)
  }
  if (a.length !== b.length || a.length < 5) return false
  const differ: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && differ.push(i) > 2) return false
  return differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]]
}

const skeleton = (name: string) => unicodeSkeleton(domainToUnicode(name).toLowerCase()).toLowerCase()

const POPULAR = new Set(popularDomains)
const TARGETS = [...new Set([...popularDomains.slice(0, topCount), ...catalogue.flatMap((e) => e.assertions.map((a) => a.host))])]
const TARGET_LABELS = new Map(TARGETS.map((d) => [d, labelOf(d)]))
const TARGET_POSED = new Map(TARGETS.map((d) => [d, skeleton(d.replaceAll('.', '-'))]))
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
      const named = asciiHost(parts.slice(i, end).join('.'))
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

function substituted(a: string, b: string) {
  if (a.length !== b.length) return false
  const differ = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]))
  return differ.length === 1 && lettersAlike(a[differ[0]], b[differ[0]])
}

const lettersAlike = (a: string, b: string) => skeleton(a) === skeleton(b) || (a + b).replace(/[il]/g, '') === ''
