/** The fields a mailto: link fills in (RFC 6068). */
export type MailLink = { to: string; cc: string; bcc: string; subject: string; body: string }

/** `text` with its % escapes decoded, kept as written where one is invalid; unlike form encoding, + stays a plus. */
export const decoded = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export function parseMailto(url: string): MailLink {
  const [path, search = ''] = url.replace(/^mailto:/i, '').split(/\?(.*)/s)
  const link: MailLink = { to: decoded(path), cc: '', bcc: '', subject: '', body: '' }
  const join = (a: string, b: string) => [a, b].filter(Boolean).join(', ')
  for (const pair of search.split('&')) {
    const [name, value = ''] = pair.split(/=(.*)/s).map(decoded)
    const field = name.toLowerCase()
    if (field === 'to' || field === 'cc' || field === 'bcc') link[field] = join(link[field], value)
    else if (field === 'subject') link.subject = value
    else if (field === 'body') link.body = value.replace(/\r\n?/g, '\n')
  }
  return link
}
