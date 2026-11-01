type Colored = { id: string; color?: number | null }
type Owned = { color?: string | null; source?: string } | undefined

/** The colors an account can have, as hues. */
export const COLORS: { hue: number; name: string }[]
/** An account's hue: the one picked for it, else one of the colors chosen by its ID. */
export function hueOf(account: Colored): number
/** A calendar's color: its own, else its account's; null for neither. */
export function calendarColor(calendar: Owned, accounts: Colored[] | null | undefined): string | null
/** A task list's color: its own, else its account's; null for neither. */
export function listColor(list: Owned, accounts: Colored[] | null | undefined): string | null
/** A hue of its own for a person or a domain, from its address or name. */
export function hueFor(text: string): number
/** Up to two initials: of a name's words, or of the parts of an address's name. */
export function initialsOf(name: string): string
