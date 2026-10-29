/** Text as HTML that shows it as written, in an element or a quoted attribute; XML reads it the same. */
export function escapeHtml(text: unknown): string
/** One line's or paragraph's worth of Markdown as HTML. */
export function inline(text: string, inLink?: boolean): string
/** A bare web address, as a source for a RegExp. */
export const BARE_ADDRESS: string
/** Markdown as HTML. HTML written into it shows as written, never as markup. */
export function markdownToHtml(markdown: string | null | undefined): string
