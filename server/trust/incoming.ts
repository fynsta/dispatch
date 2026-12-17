import type { ParsedMail } from 'mailparser'
import type { Account } from '../accounts/accounts.ts'
import { asciiDomainOf, asciiHost } from '../net/hosts.ts'
import { addressIn, addressKey, domainOf, isFreeMail, ownBy, peopleIn } from '../text/addresses.ts'
import { headerLines, headerName, unfold, valuesOf } from '../text/mime.ts'
import { home } from './domains.ts'

export type Receiver = { id?: string; kind?: Account['kind']; email: string; imap?: { host?: string } }
export type Headed = Pick<ParsedMail, 'headerLines' | 'from'>
type HeaderLines = ParsedMail['headerLines']
type AuthResult = { method: string; result: string; props: Record<string, string> }
type Sender = { name?: string; address?: string }

const PROVIDERS: Record<string, string[]> = {
  google: ['google.com'],
  microsoft: ['outlook.com', 'office365.com', 'microsoft.com'],
}
const CHECKERS: Record<string, string[]> = { 'fastmail.com': ['messagingengine.com'], 'icloud.com': ['apple.com', 'me.com'], 'me.com': ['apple.com', 'icloud.com'] }

export class Incoming<M extends Headed = ParsedMail> {
  readonly mail: M
  readonly account: Receiver
  readonly userAddresses: readonly string[]
  #trusted: AuthResult[] | null | undefined

  constructor(mail: M, account: Receiver, userAddresses: readonly string[]) {
    this.mail = mail
    this.account = account
    this.userAddresses = userAddresses
  }

  static headed(head: string, sender: Sender, account: Receiver, userAddresses: readonly string[]) {
    const lines = headerLines(head).map((line) => ({ key: headerName(line), line }))
    return new Incoming<Headed>({ headerLines: lines, from: { value: [{ name: sender.name ?? '', address: sender.address }], html: '', text: '' } }, account, userAddresses)
  }

  get sender(): Sender | undefined {
    return peopleIn(this.mail.from)[0]
  }

  get #lines(): HeaderLines {
    return this.mail.headerLines ?? []
  }

  get #results() {
    if (this.#trusted === undefined) this.#trusted = trustedResults(this.#lines, this.account)
    return this.#trusted
  }

  get senderAddress() {
    return this.sender?.address?.toLowerCase()
  }

  headerText() {
    return this.#lines.map((l) => l.line).join('\n')
  }

  isUser(address: string) {
    return this.userAddresses.some((own) => own.toLowerCase() === address)
  }

  check() {
    const address = this.senderAddress
    const results = this.#results
    if (!address?.includes('@') || !results) return null
    const aligned = alignedWith(asciiDomainOf(address))
    if (failed(this.#lines, results, aligned)) return 'failed'
    const ties = (r: AuthResult) =>
      r.method === 'dmarc' || r.method === 'compauth' || (r.method === 'dkim' && aligned(signer(r))) || (r.method === 'spf' && aligned(domainOf(r.props['smtp.mailfrom'])))
    return results.some((r) => r.result === 'pass' && ties(r)) ? 'confirmed' : 'unconfirmed'
  }

  confirmedSite() {
    const address = this.senderAddress
    if (!address?.includes('@') || isFreeMail(domainOf(address))) return null
    return this.check() === 'confirmed' ? home(asciiDomainOf(address)) : null
  }

  signedBy(headers: string[]) {
    const address = this.senderAddress
    if (!address?.includes('@')) return false
    const aligned = alignedWith(asciiDomainOf(address))
    const passed = (this.#results ?? []).filter((r) => r.method === 'dkim' && r.result === 'pass' && aligned(signer(r))).map(signer)
    const theirs = this.#lines.filter((l) => l.key === 'dkim-signature').map((l) => signatureTags(l.line)).filter((tags) => passed.includes(tags.d))
    // DKIM signs the bottom-most copy of a header, so a copy added above it in transit would go unchecked.
    const once = headers.every((name) => this.#lines.filter((l) => l.key === name).length === 1)
    return once && theirs.length > 0 && theirs.every((tags) => headers.every((name) => tags.h.split(':').includes(name)))
  }

  isFromUser() {
    const address = this.senderAddress
    if (!address || !this.isUser(address)) return false
    const check = this.check()
    if (check) return check !== 'failed'
    const kind = this.account.kind
    return kind === 'google' || kind === 'microsoft' || !this.#lines.some((l) => l.key === 'return-path' || l.key === 'delivered-to')
  }

  mark() {
    const { kind, imap } = this.account
    const known = (kind && PROVIDERS[kind]) || Object.keys(CHECKERS).some((d) => home(imap?.host) === d)
    const domain = asciiHost(domainOf(this.senderAddress ?? ''))
    if (!known || !domain) return null
    const results = this.#results ?? []
    const dmarc = results.find((r) => r.method === 'dmarc')
    if (dmarc?.result !== 'pass' || home(dmarc.props['header.from']) !== home(domain)) return null
    const mark = results.find((r) => r.method === 'bimi')
    const marked = mark?.props['header.d']
    if (mark?.result !== 'pass' || mark.props['policy.authority'] !== 'pass' || !marked || !mark.props['header.selector']) return null
    if (marked !== domain && marked !== home(domain)) return null
    return { domain: marked, evidence: 'receiver-bimi' as const }
  }

  deliveredTo(this: Incoming<ParsedMail>) {
    const reached = valuesOf(this.#lines.map((l) => l.line), 'delivered-to').map(addressIn)
    const isOwn = ownBy(this.userAddresses)
    const address = reached.findLast((a) => isOwn({ address: a })) ?? reached[0]
    const addressed = [this.mail.to, this.mail.cc, this.mail.bcc].flatMap((field) => peopleIn(field)).map((p) => addressKey(p.address))
    return address && !addressed.includes(address) ? { address } : undefined
  }
}

function failed(lines: HeaderLines, results: AuthResult[], aligned: (d?: string) => boolean) {
  const of = (method: string) => results.filter((r) => r.method === method)
  // Microsoft's composite authentication result accounts for forwarding (via ARC), unlike DMARC.
  if (of('compauth').some((r) => r.result === 'pass')) return false
  const dmarc = of('dmarc')
  if (dmarc.some((r) => r.result === 'pass')) return false
  const dkimPassed = of('dkim').filter((r) => r.result === 'pass')
  if (dmarc.some((r) => r.result === 'fail')) {
    // Mailing lists modify messages, which breaks the original DKIM; the list signs them itself instead.
    const list = listDomain(lines)
    return !(list && dkimPassed.some((r) => home(signer(r)) === home(list)))
  }
  const spfFailed = of('spf').some((r) => r.result === 'fail' && aligned(domainOf(r.props['smtp.mailfrom']) || r.props['smtp.helo']))
  return spfFailed && !dkimPassed.some((r) => aligned(signer(r)))
}

function signatureTags(line: string) {
  const tags = Object.fromEntries(
    unfold(line)
      .replace(/^[^:]*:/, '')
      .split(';')
      .map((tag) => tag.replace(/\s+/g, ''))
      .map((tag) => [tag.slice(0, tag.indexOf('=')).toLowerCase(), tag.slice(tag.indexOf('=') + 1)]),
  )
  return { d: (tags.d ?? '').toLowerCase(), h: (tags.h ?? '').toLowerCase() }
}

const alignedWith = (domain: string) => (d?: string) => Boolean(d) && home(d) === home(domain)

const signer = (r: AuthResult) => r.props['header.d'] ?? domainOf(r.props['header.i'])

function listDomain(lines: HeaderLines) {
  const line = lines.find((l) => l.key === 'list-id')?.line ?? ''
  const name = line.match(/<([^<>]+)>/)?.[1] ?? line.replace(/^[^:]*:/, '')
  return name.includes('.') ? name.trim().toLowerCase() : null
}

function trustedResults(lines: HeaderLines, account: Receiver) {
  const headers = lines.map((l, index) => ({ ...l, index })).filter((l) => l.key === 'authentication-results')
  if (!headers.length) return null
  const parsed = headers.map((h) => ({ ...readResults(h.line.replace(/^[^:]*:/, '')), index: h.index }))
  const ids = checkers(account)
  const trusted =
    parsed.find((p) => p.authserv && ids.some((id) => p.authserv === id || p.authserv?.endsWith(`.${id}`))) ??
    // Microsoft's header has no authserv-id; it is the topmost one because Microsoft removes headers that arrived with the message.
    (account.kind === 'microsoft' ? parsed.find((p) => !p.authserv) : null) ??
    (account.kind !== 'google' && account.kind !== 'microsoft' && parsed[0].index < firstReceived(lines) ? parsed[0] : null)
  return trusted?.results ?? null
}

const firstReceived = (lines: HeaderLines) => {
  const at = lines.findIndex((l) => l.key === 'received')
  return at === -1 ? Infinity : at
}

function checkers(account: Receiver): string[] {
  if (account.kind && PROVIDERS[account.kind]) return PROVIDERS[account.kind]
  const own = [account.imap?.host, domainOf(account.email)].filter(Boolean).map(home)
  return [...new Set([...own, ...own.flatMap((d) => CHECKERS[d] ?? [])])]
}

export function readResults(value: string) {
  let text = unfold(value)
  for (let last = null; last !== text; ) (last = text), (text = text.replace(/\([^()]*\)/g, ' '))
  const parts = text.split(';').map((p) => p.trim()).filter(Boolean)
  const authserv = parts[0] && !/^[\w.-]+\s*=/.test(parts[0]) ? parts.shift()!.split(/\s+/)[0].toLowerCase() : null
  const results = parts
    .filter((p) => /^[\w.-]+\s*=/.test(p) && !/^none$/i.test(p))
    .map((p): AuthResult => {
      const [first, ...rest] = p.split(/\s+/).filter(Boolean)
      const [method, result] = first.split('=')
      const props = Object.fromEntries(rest.filter((r) => r.includes('=')).map((r) => [r.slice(0, r.indexOf('=')).toLowerCase(), r.slice(r.indexOf('=') + 1).replace(/^"|"$/g, '').toLowerCase()]))
      return { method: method.toLowerCase(), result: (result || '').toLowerCase(), props }
    })
  return { authserv, results }
}
