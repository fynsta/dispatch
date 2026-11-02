// Address validation shared by the server (rejects bad input) and the window (marks bad input while typing).

/**
 * Whether `text` is a single bare address: one @ with text on both sides and no space, quote, bracket, comma or semicolon.
 * The domain needs no dot (user@localhost, intranet hosts).
 */
export const isAddress = (text: unknown): text is string => typeof text === 'string' && text.length <= 254 && /^[^\s@<>",;]+@[^\s@<>",;]+$/.test(text)

/** The lower-cased address of a recipient entry, either `Name <address>` or a bare address. */
export const addressIn = (entry: string): string => (entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry).trim().toLowerCase()
