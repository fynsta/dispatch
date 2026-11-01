// The line the list shows under a message's subject.
import { convert } from 'html-to-text'
import { shownFirst } from './forwarded.ts'

// What senders pad the hidden line with, so that a mail client does not go on with the message's own text, and put in numbers.
const INVISIBLE = /[͏­​-‏⁠﻿]/g

const HIDDEN = /<(div|span|p|td)\b[^>]*(?:display\s*:\s*none|class\s*=\s*["']?[^"'>]*preheader)[^>]*>([\s\S]*?)<\/\1>/gi

// Newsletters' plain text often holds a tag or two their HTML left behind; an address in angle brackets is no tag.
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi

// The most of the HTML read for its text: a message's styles can run to far more than the line is made of.
const READ_MOST = 200 * 1024

const SELECTORS = [
  { selector: 'a', options: { ignoreHref: true } },
  { selector: 'img', format: 'skip' },
  { selector: 'style', format: 'skip' },
]

const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

/**
 * A message's preview, as Outlook shows it: from its HTML, the line a newsletter hides at the top of it for mail
 * clients, else the first of what it shows; from its plain text where it has no HTML or nothing in it. The list's
 * summaries have only the start of the text, which in HTML-only mail is its styles; the HTML comes later. A forward's
 * is what its forwarder wrote, or the mail it passes on, without the header between them (`subject` says Outlook's is one).
 */
export const previewOf: (text: string, html?: string, subject?: string) => string = (text, html = '', subject = ''): string =>
  (preheaderOf(html) || shownIn(html, subject) || oneLine(shownFirst(text, subject).replace(TAG, ' '))).slice(0, 240)

/**
 * The first hidden element of the HTML with any text, without its padding; '' for mail without one. It opens the
 * message, so only the start is read: an element left open would have the rest searched for its end, again for each.
 */
export function preheaderOf(html: string) {
  for (const [, , inner] of html.slice(0, READ_MOST).matchAll(HIDDEN)) {
    const text = oneLine(convert(inner, { wordwrap: false, selectors: SELECTORS }))
    if (text) return text
  }
  return ''
}

/**
 * What the HTML shows, from its start, on one line.
 */
const shownIn: (html: string, subject: string) => string = (html, subject): string => oneLine(shownFirst(convert(html.slice(0, READ_MOST), { wordwrap: false, selectors: SELECTORS }), subject))
