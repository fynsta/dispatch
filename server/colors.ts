// The colors of accounts, calendars, task lists and people, and people's initials on theirs: as the window draws them,
// and as the icons of notifications do (desktop/notify.ts). The rules are here alone. Their names are English, marked
// with `phrase`.

const phrase = (text: string) => text

type Colored = { id: string; color?: number | null }
type Owned = { color?: string | null; source?: string } | undefined

/** The colors an account can have, as hues, which the avatars' saturation and lightness make fit either scheme. */
export const COLORS: { hue: number; name: string }[] = [
  { hue: 215, name: phrase('Blue') },
  { hue: 185, name: phrase('Teal') },
  { hue: 145, name: phrase('Green') },
  { hue: 45, name: phrase('Yellow') },
  { hue: 25, name: phrase('Orange') },
  { hue: 355, name: phrase('Red') },
  { hue: 320, name: phrase('Pink') },
  { hue: 265, name: phrase('Purple') },
]

/** An account's hue: the one picked for it, else one of the colors chosen by its ID, so it stays the same. */
export const hueOf = (a: Colored): number => a.color ?? COLORS[[...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % COLORS.length, 0)].hue

/** A calendar's color: its own, else its account's; null for neither, which is the calendars' blue. */
export function calendarColor(calendar: Owned, accounts: Colored[] | null | undefined): string | null {
  if (calendar?.color) return calendar.color
  const account = accounts?.find((a) => a.id === calendar?.source)
  return account?.color != null ? `hsl(${account.color} 65% 50%)` : null
}

/** A task list's color: its own, else its account's; null for neither, which is the accent. */
export function listColor(list: Owned, accounts: Colored[] | null | undefined): string | null {
  if (list?.color) return list.color
  const account = accounts?.find((a) => a.id === list?.source)
  return account ? `hsl(${hueOf(account)} 55% 55%)` : null
}

/** A hue of its own for a person or a domain, from its address or name, mixed so addresses that end alike (`@test.local`) still differ. */
export const hueFor = (text: string): number => {
  let h = 0x811c9dc5
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return ((h ^ (h >>> 12)) >>> 0) % 360
}

/** Up to two initials: of a name's words, or of the parts of an address's name, as jane.doe@ is JD. */
export const initialsOf = (name: string): string =>
  (name.includes('@') ? name.split('@')[0].split(/[._-]+/) : name.split(/\s+/))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
