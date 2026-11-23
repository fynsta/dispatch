import { decodedUri } from '../net/hosts.ts'

/** The fields a mailto: link fills in (RFC 6068). */
export type MailLink = { to: string; cc: string; bcc: string; subject: string; body: string }

/** The address of a value written as `mailto:…` or bare, as iCalendar and vCard name people: trimmed and in lower case. */
export const mailtoAddress = (value: string) => value.trim().replace(/^mailto:/i, '').trim().toLowerCase()

export function parseMailto(url: string): MailLink {
  const [path, search = ''] = url.replace(/^mailto:/i, '').split(/\?(.*)/s)
  const link: MailLink = { to: decodedUri(path), cc: '', bcc: '', subject: '', body: '' }
  const join = (a: string, b: string) => [a, b].filter(Boolean).join(', ')
  for (const pair of search.split('&')) {
    const [name, value = ''] = pair.split(/=(.*)/s).map(decodedUri)
    const field = name.toLowerCase()
    if (field === 'to' || field === 'cc' || field === 'bcc') link[field] = join(link[field], value)
    else if (field === 'subject') link.subject = value
    else if (field === 'body') link.body = value.replace(/\r\n?/g, '\n')
  }
  return link
}
