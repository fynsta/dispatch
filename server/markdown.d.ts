/** One line's or paragraph's worth of Markdown as HTML. */
export function inline(text: string): string
/** Markdown as HTML. HTML written into it shows as written, never as markup. */
export function markdownToHtml(markdown: string | null | undefined): string
