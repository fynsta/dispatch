// Address rules shared by the server (rejects bad input) and the window (marks bad input while typing), and what an
// address's parts say: its domain, whether anyone reads it, whether it is at a consumer mail provider.

/**
 * Whether `text` is a single bare address: one @ with text on both sides and no space, quote, bracket, comma or semicolon.
 * The domain needs no dot (user@localhost, intranet hosts).
 */
export const isAddress = (text: unknown): text is string => typeof text === 'string' && text.length <= 254 && /^[^\s@<>",;]+@[^\s@<>",;]+$/.test(text)

/** The lower-cased address of a recipient entry, either `Name <address>` or a bare address. */
export const addressIn = (entry: string): string => (entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry).trim().toLowerCase()

/** The lower-cased part of an address after its last @; text without an @ is taken as a domain already (smtp.mailfrom may be one). */
export function domainOf(address: string | null | undefined): string {
  const text = address ?? ''
  return text.slice(text.lastIndexOf('@') + 1).toLowerCase()
}

/** Whether an address is a no-reply one (noreply@github.com, do-not-reply@shop.example), not worth showing as a person's other address. */
export const takesNoReplies = (address: string): boolean => /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)/i.test(address)

/** Whether an address is automated (bounces, notifications): never suggested as a recipient. */
export const isRobot = (address: string): boolean => /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i.test(address)

/** Consumer mail domains, which say nothing about where someone works. */
const FREE_MAIL = new Set(
  'gmail.com googlemail.com outlook.com hotmail.com hotmail.de live.com live.de msn.com icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
)

export const isFreeMail = (domain: string): boolean => FREE_MAIL.has(domain.toLowerCase())

/**
 * The organisation an address (or a domain) is at: its domain without subdomains, eu.firma.de and mail.firma.co.uk as
 * firma.de and firma.co.uk; '' at a consumer mail provider, which says nothing about where someone works.
 */
export function organisationOf(address: string): string {
  const domain = domainOf(address)
  if (!domain || isFreeMail(domain)) return ''
  const labels = domain.split('.')
  const country = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3
  return labels.slice(country ? -3 : -2).join('.')
}

/** A Message-ID at the domain of `email`, with `local` or a new random local part. */
export const messageIdFor = (email: string, local: string = crypto.randomUUID()): string => `<${local}@${domainOf(email)}>`
