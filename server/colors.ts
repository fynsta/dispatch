// Colors of accounts, calendars, task lists and people, and people's initials. Shared by the window and the
// notification icons (desktop/notify.ts). Color names are English, marked with `phrase`.

import { phrase } from './text/i18n.ts'
import { localOf } from './text/addresses.ts'

/** The page's background, light and dark, as styles.css's --bg, for what can't read it: a window while its page loads, and mail. */
export const PAGE_COLORS = { light: '#fff', dark: '#12171b' }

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

/** An HSL color (hue in degrees, saturation and lightness 0 to 1) as red, green and blue from 0 to 1. */
export function rgbOfHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const reach = saturation * Math.min(lightness, 1 - lightness)
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}

/** A hue at 60% saturation and 52% lightness as #rrggbb, which a color field can show. */
const hexOfHue = (hue: number) => `#${rgbOfHsl(hue, 0.6, 0.52).map((c) => Math.round(255 * c).toString(16).padStart(2, '0')).join('')}`

/** A calendar's or task list's own color, else its account's, as #rrggbb; null for neither (the UI falls back to the accent). */
export function ownedColor(owned: Owned, accounts: Colored[] | null | undefined): string | null {
  if (owned?.color) return owned.color
  const account = accounts?.find((a) => a.id === owned?.source)
  return account ? hexOfHue(hueOf(account)) : null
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
  (name.includes('@') ? localOf(name).split(/[._-]+/) : withoutAside(name).split(/\s+/))
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
