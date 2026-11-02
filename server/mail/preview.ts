// The preview line the list shows under a message's subject.
import { convert } from 'html-to-text'
import { shownFirst } from './forwarded.ts'

// Invisible characters senders pad the hidden preheader with, so clients don't continue into the body text.
const INVISIBLE = /[͏­​-‏⁠﻿]/g

const HIDDEN = /<(div|span|p|td)\b[^>]*(?:display\s*:\s*none|class\s*=\s*["']?[^"'>]*preheader)[^>]*>([\s\S]*?)<\/\1>/gi

// Newsletters' plain text often contains stray HTML tags; `<name@host>` addresses don't match.
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi

// How much HTML is read for text; inline styles can be far larger than the preview needs.
const READ_MOST = 200 * 1024

const SELECTORS = [
  { selector: 'a', options: { ignoreHref: true } },
  { selector: 'img', format: 'skip' },
  { selector: 'style', format: 'skip' },
]

const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

/**
 * A message's preview: the hidden preheader of its HTML if there is one, else the first visible HTML text, else the plain
 * text. List summaries carry only the start of the text, which in HTML-only mail is its styles, so the HTML is preferred.
 * For a forward it is what the forwarder wrote, or the forwarded mail without the header block (`subject` tells whether
 * Outlook made it).
 */
export const previewOf: (text: string, html?: string, subject?: string) => string = (text, html = '', subject = ''): string =>
  (preheaderOf(html) || shownIn(html, subject) || oneLine(shownFirst(text, subject).replace(TAG, ' '))).slice(0, 240)

/**
 * The text of the first hidden element that has any, without padding; '' if none. The preheader opens the message, so only
 * the start is read: an unclosed element would otherwise make each match scan the rest for its end.
 */
export function preheaderOf(html: string) {
  for (const [, , inner] of html.slice(0, READ_MOST).matchAll(HIDDEN)) {
    const text = oneLine(convert(inner, { wordwrap: false, selectors: SELECTORS }))
    if (text) return text
  }
  return ''
}

const shownIn: (html: string, subject: string) => string = (html, subject): string => oneLine(shownFirst(convert(html.slice(0, READ_MOST), { wordwrap: false, selectors: SELECTORS }), subject))
