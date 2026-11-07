
import { FEEDS, formatPerson } from '../api'
import { language, locale, t, tn } from '../i18n'
import { trackersIn, withoutTrackers } from './images'
import { escapeHtml as escape } from '../../../server/text/escape.ts'
import type { Message, Person, Summary } from '../../../server/api/mail.js'

/** A message to print; `images` is whether its remote images show in the reader, in which case they print too. */
export type Printed = { summary: Summary; message: Message; images: boolean }

/**
 * The HTML page that ⌘P prints and Save as PDF saves: the subject, then each message with sender, recipients, date,
 * body in light colours, and attachment names. The Mac app renders it in a separate script-free window that loads
 * from the web only the URLs in `allowed`: those in mail whose images are shown.
 */
export function printDocument(subject: string, printed: Printed[]): { html: string; allowed: string[] } {
  // Trackers aren't printed, just as they aren't shown.
  printed = printed.map((p) => (p.message.html ? { ...p, message: { ...p.message, html: withoutTrackers(p.message.html, trackersIn(p.message.html)) } } : p))
  const withImages = printed.filter((p) => p.images && p.message.html)
  const allowed = [...new Set(withImages.flatMap((p) => remoteUrls(p.message.html!)))]
  // No remote loading unless some message's images are shown; never scripts.
  const remoteSources = allowed.length ? ' http: https:' : ''
  const policy = `default-src 'none'; img-src data: blob:${remoteSources}; style-src 'unsafe-inline'${remoteSources}; font-src data:${remoteSources}`
  const title = escape(subject || t('(no subject)'))
  const html = `<!doctype html>
<html lang="${language()}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>${title}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<h1>${title}</h1>
${printed.map(messageHtml).join('\n')}
</body>
</html>`
  return { html, allowed }
}

/** File name for a conversation's PDF: the subject without characters file systems reject. */
export function pdfName(subject: string) {
  const name = subject.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim()
  return `${name || t('Message')}.pdf`
}

function messageHtml({ summary, message, images }: Printed) {
  const feed = summary.accountId === FEEDS
  const date = new Date(message.date || summary.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
  const line = (label: string, people: Person[]) => (people.length ? `<div class="line"><span>${label}</span> ${people.map((p) => escape(formatPerson(p))).join(', ')}</div>` : '')
  const body = message.html
    ? `<div class="mail"><template shadowrootmode="open"><style>${MAIL_STYLE}</style>${inert(message.html, images)}</template></div>`
    : `<div class="plain">${escape(message.text)}</div>`
  const files = message.attachments.length
    ? `<div class="files"><span>${tn(message.attachments.length, 'Attachment', 'Attachments')}</span> ${message.attachments.map((a) => escape(a.filename)).join(', ')}</div>`
    : ''
  return `<section class="message">
<header>
<div class="line from"><span>${t('From')}</span> <strong>${escape(formatPerson(message.from) || t('Unknown'))}</strong><time>${escape(date)}</time></div>
${feed ? '' : line(t('To'), message.to)}
${feed ? '' : line(t('Cc'), message.cc)}
${message.link ? `<div class="line"><span>${t('Link')}</span> ${escape(message.link)}</div>` : ''}
</header>
${body}
${files}
</section>`
}

/**
 * Prepares mail HTML for a shadow root, which keeps its styles contained; `<template>` tags are renamed so none can
 * end the root early. With images off, stylesheet links are removed and remote image URLs disabled so no broken
 * pictures print. The printing window loads only `allowed` URLs either way.
 */
function inert(html: string, images: boolean) {
  const own = html.replace(/<(\/?)template\b/gi, '<$1x-template')
  if (images) return own
  return own.replace(/<link\b[^>]*>/gi, '').replace(/\b(src|srcset|background|poster)(\s*=\s*["']?\s*(?:https?:)?\/\/)/gi, 'data-blocked-$1$2')
}

/** URLs in the mail's HTML; the print window may load them only when the mail's images are shown. */
function remoteUrls(html: string) {
  return [...html.matchAll(/https?:\/\/[^\s"'<>()\\]+/gi)].map(([url]) => url.replace(/&amp;/g, '&').replace(/[,;]+$/, ''))
}

// Always light regardless of the app's scheme, using the reader's light-theme colours.
const PAGE_STYLE = `
:root { color-scheme: light; }
body { margin: 0; font: 11pt/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #192127; background: #fff; overflow-wrap: break-word; }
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
