/** What a mailto: link fills in (RFC 6068): its addresses, and the subject, body, cc and bcc it names. */
export type MailLink = { to: string; cc: string; bcc: string; subject: string; body: string }

// A + is a plus in a mail link, as in an address, not a space as in a form; a stray % is kept as written.
const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export function parseMailto(url: string): MailLink {
  const [path, search = ''] = url.replace(/^mailto:/i, '').split(/\?(.*)/s)
  const link: MailLink = { to: decode(path), cc: '', bcc: '', subject: '', body: '' }
  const join = (a: string, b: string) => [a, b].filter(Boolean).join(', ')
  for (const pair of search.split('&')) {
    const [name, value = ''] = pair.split(/=(.*)/s).map(decode)
    const field = name.toLowerCase()
    if (field === 'to' || field === 'cc' || field === 'bcc') link[field] = join(link[field], value)
    else if (field === 'subject') link.subject = value
    else if (field === 'body') link.body = value.replace(/\r\n?/g, '\n')
  }
  return link
}
