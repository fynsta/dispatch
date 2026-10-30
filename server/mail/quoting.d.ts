export const QUOTES: string
export const TO_THE_END: string
export const LONGEST_ATTRIBUTION: number
export function outlookHeader(element: Element): boolean
export function isAttribution(element: Element): boolean
export function quoteIn(root: Document | Element): Element | null
export function trimQuoteDocument(document: Document, subject?: string): boolean
export function forwardSubject(subject: string): boolean
export function forwardedStart(text: string, languages?: string[]): number
export function quotedStart(text: string, languages?: string[]): number
export function trimTextQuote(text: string, subject?: string): string | null
