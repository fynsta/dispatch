/** Whether `text` is an address alone, as anna@example.com or root@localhost. */
export function isAddress(text: unknown): text is string
/** The address in a recipient as typed, a name and its <address> or the address alone, in lower case. */
export function addressIn(entry: string): string
