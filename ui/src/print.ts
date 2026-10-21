import { FEEDS, formatPerson, type Message, type Person, type Summary } from './api'

/** A message to print, and whether its images show in the reader, which is when they print too. */
export type Printed = { summary: Summary; message: Message; images: boolean }

/**
 * The page ⌘P prints and Save as PDF saves: the subject, then each message with who it is from and to, its date, its
 * text as it was sent, in light colours, and the names of its files. The Mac app renders it in a window of its own,
 * without scripts, that loads from the web only `allowed`: the addresses in the mail whose images are shown.
 */
export function printDocument(subject: string, printed: Printed[]): { html: string; allowed: string[] } {
  const shown = printed.filter((p) => p.images && p.message.html)
  const allowed = [...new Set(shown.flatMap((p) => remoteUrls(p.message.html!)))]
  // Nothing remote at all unless a message's images are shown; scripts never.
  const web = allowed.length ? ' http: https:' : ''
  const policy = `default-src 'none'; img-src data: blob:${web}; style-src 'unsafe-inline'${web}; font-src data:${web}`
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>${escape(subject || '(no subject)')}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<h1>${escape(subject || '(no subject)')}</h1>
${printed.map(messageHtml).join('\n')}
</body>
</html>`
  return { html, allowed }
}

/** A name for the PDF of a conversation, which the file system takes: its subject, without slashes or colons. */
export function pdfName(subject: string) {
  const name = subject.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim()
  return `${name || 'Message'}.pdf`
}

function messageHtml({ summary, message, images }: Printed) {
  const feed = summary.accountId === FEEDS
  const date = new Date(message.date || summary.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const line = (label: string, people: Person[]) => (people.length ? `<div class="line"><span>${label}</span> ${people.map((p) => escape(formatPerson(p))).join(', ')}</div>` : '')
  const body = message.html
    ? `<div class="mail"><template shadowrootmode="open"><style>${MAIL_STYLE}</style>${inert(message.html, images)}</template></div>`
    : `<div class="plain">${escape(message.text)}</div>`
  const files = message.attachments.length
    ? `<div class="files"><span>${message.attachments.length === 1 ? 'Attachment' : 'Attachments'}</span> ${message.attachments.map((a) => escape(a.filename)).join(', ')}</div>`
    : ''
  return `<section class="message">
<header>
<div class="line from"><span>From</span> <strong>${escape(formatPerson(message.from) || 'Unknown')}</strong><time>${escape(date)}</time></div>
${feed ? '' : line('To', message.to)}
${feed ? '' : line('Cc', message.cc)}
${message.link ? `<div class="line"><span>Link</span> ${escape(message.link)}</div>` : ''}
</header>
${body}
${files}
</section>`
}

/**
 * Mail's HTML as it goes into the page, in a shadow root of its own so its styles stay in it: no template tag of its
 * own can end that root early. Mail whose images are off loses its links to style sheets, and its images from the web
 * their addresses, so that they leave no broken picture on paper. The window that prints loads nothing but `allowed`
 * either way.
 */
function inert(html: string, images: boolean) {
  const own = html.replace(/<(\/?)template\b/gi, '<$1x-template')
  if (images) return own
  return own.replace(/<link\b[^>]*>/gi, '').replace(/\b(src|srcset|background|poster)(\s*=\s*["']?\s*(?:https?:)?\/\/)/gi, 'data-blocked-$1$2')
}

/** The web addresses in mail, which the window that prints it may load: those of mail whose images are shown. */
function remoteUrls(html: string) {
  return [...html.matchAll(/https?:\/\/[^\s"'<>()\\]+/gi)].map(([url]) => url.replace(/&amp;/g, '&').replace(/[,;]+$/, ''))
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// Always light, whatever the app's scheme, in the colours of the reader's light one.
const PAGE_STYLE = `
:root { color-scheme: light; }
body { margin: 0; font: 11pt/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #192127; background: #fff; overflow-wrap: anywhere; }
h1 { font-size: 17pt; line-height: 1.25; margin: 0 0 14pt; }
.message { padding-top: 12pt; border-top: 1px solid #e2e7eb; margin-bottom: 16pt; }
header { margin-bottom: 10pt; font-size: 9.5pt; color: #525e66; }
.line { display: flex; gap: 6pt; align-items: baseline; }
.line > span { flex: none; width: 3em; color: #7b868e; }
.files > span { flex: none; color: #7b868e; }
.line strong { color: #192127; font-size: 10.5pt; }
.line time { margin-left: auto; padding-left: 12pt; white-space: nowrap; }
.plain { white-space: pre-wrap; }
.files { margin-top: 10pt; font-size: 9.5pt; color: #525e66; display: flex; gap: 6pt; }
img { max-width: 100%; }
`
const MAIL_STYLE = `:host { display: block; color: #192127; } img { max-width: 100%; height: auto; } a { color: #245acb; } blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid #e2e7eb; color: #525e66; }`
