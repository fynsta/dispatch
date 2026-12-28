import { FONT, isFormatted, markdownToHtml } from '../text/markdownToHtml.ts'

export const QUOTE_START = '<div data-dispatch-quote>'
// Classic Outlook shows mail without a font in Times.
export const WRITTEN_START = `<div dir="auto" style="${FONT}">`

export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`

export const htmlIfFormatted = (markdown: string | null | undefined, quote?: string | null) => (quote || isFormatted(markdown) ? messageHtml(markdown, quote) : null)

export const sentFiles = <A extends { cid?: string }>(attachments: A[], written: string): A[] => attachments.filter((a) => !a.cid || written.includes(`cid:${a.cid}`))
