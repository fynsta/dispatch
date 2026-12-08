import { shownFirst } from './forwarded.ts'
import { INVISIBLE } from '../text/patterns.ts'
import { wordsOfHtml } from '../text/html.ts'

const HIDDEN = /<(div|span|p|td)\b[^>]*(?:display\s*:\s*none|class\s*=\s*["']?[^"'>]*preheader)[^>]*>([\s\S]*?)<\/\1>/gi

// Newsletters' plain text often contains stray HTML tags; `<name@host>` addresses don't match.
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi

const READ_MOST = 200 * 1024

const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

export const previewOf: (text: string, html?: string, subject?: string) => string = (text, html = '', subject = ''): string =>
  (preheaderOf(html) || shownIn(html, subject) || oneLine(shownFirst(text, subject).replace(TAG, ' '))).slice(0, 240)

export function preheaderOf(html: string) {
  for (const [, , inner] of html.slice(0, READ_MOST).matchAll(HIDDEN)) {
    const text = oneLine(wordsOfHtml(inner))
    if (text) return text
  }
  return ''
}

const shownIn: (html: string, subject: string) => string = (html, subject): string => oneLine(shownFirst(wordsOfHtml(html.slice(0, READ_MOST)), subject))
