// Colors of accounts, calendars, task lists and people, and people's initials. Shared by the window and the
// notification icons (desktop/notify.ts). Color names are English, marked with `phrase`.

import { phrase } from './text/i18n.ts'

type Colored = { id: string; color?: number | null }
type Owned = { color?: string | null; source?: string } | undefined

/** The hues an account can have; avatar saturation and lightness adapt them to light and dark. */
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

/** An account's hue: the chosen one, else one of COLORS derived from its ID so it stays stable. */
export const hueOf = (account: Colored): number => account.color ?? COLORS[[...account.id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % COLORS.length, 0)].hue

/** The #rrggbb a color given as text starts with, in lowercase (CalDAV and Apple add an alpha: #rrggbbaa); null for anything else. */
export const hexColor = (color: unknown): string | null => (typeof color === 'string' ? (color.match(/^#[0-9a-f]{6}/i)?.[0].toLowerCase() ?? null) : null)

/** A calendar's own color, else its account's; null for neither (the UI falls back to blue). */
export function calendarColor(calendar: Owned, accounts: Colored[] | null | undefined): string | null {
  if (calendar?.color) return calendar.color
  const account = accounts?.find((a) => a.id === calendar?.source)
  return account?.color != null ? `hsl(${account.color} 65% 50%)` : null
}

/** A task list's own color, else its account's; null for neither (the UI falls back to the accent). */
export function listColor(list: Owned, accounts: Colored[] | null | undefined): string | null {
  if (list?.color) return list.color
  const account = accounts?.find((a) => a.id === list?.source)
  return account ? `hsl(${hueOf(account)} 55% 55%)` : null
}

/** A hue for a person or domain from its address or name; the hash is mixed so addresses with the same ending (`@test.local`) still differ. */
export const hueFor = (text: string): number => {
  let hash = 0x811c9dc5
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  return ((hash ^ (hash >>> 12)) >>> 0) % 360
}

const withoutAside = (name: string): string => name.replace(/\s*[([{].*?[)\]}]/g, '').trim() || name

/**
 * Up to two initials from a name's words, or from the local part of an address (jane.doe@ gives JD). An aside in
 * brackets, as in "Wildfire (Google Docs)", and marks around a word count for none.
 */
export const initialsOf = (name: string): string =>
  (name.includes('@') ? name.split('@')[0].split(/[._-]+/) : withoutAside(name).split(/\s+/))
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
