// What an address is, for the server, which refuses what is none, and the window, which marks it as it is typed.

/**
 * Whether `text` is an address alone: one @ with something either side, and no space, quote, bracket, comma or semicolon,
 * which would make it a list or a name. The domain needs no dot, as user@localhost and an intranet's have none.
 */
export const isAddress = (text: unknown): text is string => typeof text === 'string' && text.length <= 254 && /^[^\s@<>",;]+@[^\s@<>",;]+$/.test(text)

/** The address in a recipient as typed, a name and its <address> or the address alone, in lower case. */
export const addressIn = (entry: string): string => (entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry).trim().toLowerCase()
