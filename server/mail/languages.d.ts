export type MailText = { text?: string | null; subject?: string | null; html?: string | null | false }
/** Supported languages found in the message, independent of the app's language. */
export function languagesOf(message?: MailText): string[]
export function patternsFor(feature: string, languages?: string[]): RegExp[]
export function wordsFor(feature: string, languages: string[]): RegExp
