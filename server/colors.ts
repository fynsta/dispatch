import { phrase } from './text/i18n.ts'
import { localOf } from './text/addresses.ts'

export const PAGE_COLORS = { light: '#fff', dark: '#12171b' }

type ColoredAccount = { id: string; color?: number | null }
type Owned = { color?: string | null; source?: string } | undefined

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

export const isHue = (hue: unknown): hue is number => Number.isInteger(hue) && (hue as number) >= 0 && (hue as number) < 360

export const accountHue = (account: ColoredAccount): number => account.color ?? COLORS[[...account.id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % COLORS.length, 0)].hue

export const EVENT_COLORS = [
  { google: '1', color: 'slateblue', shown: '#7986cb', name: phrase('Lavender') },
  { google: '2', color: 'mediumseagreen', shown: '#33b679', name: phrase('Sage') },
  { google: '3', color: 'darkorchid', shown: '#8e24aa', name: phrase('Grape') },
  { google: '4', color: 'lightcoral', shown: '#e67c73', name: phrase('Flamingo') },
  { google: '5', color: 'goldenrod', shown: '#f6bf26', name: phrase('Banana') },
  { google: '6', color: 'orangered', shown: '#f4511e', name: phrase('Tangerine') },
  { google: '7', color: 'dodgerblue', shown: '#039be5', name: phrase('Peacock') },
  { google: '8', color: 'dimgray', shown: '#616161', name: phrase('Graphite') },
  { google: '9', color: 'royalblue', shown: '#3f51b5', name: phrase('Blueberry') },
  { google: '10', color: 'seagreen', shown: '#0b8043', name: phrase('Basil') },
  { google: '11', color: 'red', shown: '#d50000', name: phrase('Tomato') },
]

export const cssColor = (color: unknown): string | null => (typeof color === 'string' && /^(#[0-9a-f]{6}|[a-z]{3,20})$/i.test(color.trim()) ? color.trim().toLowerCase() : null)

export const shownEventColor = (color: string | null | undefined): string | null => EVENT_COLORS.find((c) => c.color === color)?.shown ?? cssColor(color)

export const hexColor = (color: unknown): string | null => (typeof color === 'string' ? (color.match(/^#[0-9a-f]{6}/i)?.[0].toLowerCase() ?? null) : null)

export function rgbOfHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const reach = saturation * Math.min(lightness, 1 - lightness)
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}

export const hexOfHue = (hue: number) => `#${rgbOfHsl(hue, 0.6, 0.52).map((c) => Math.round(255 * c).toString(16).padStart(2, '0')).join('')}`

export const accountColor = (account: ColoredAccount): string => hexOfHue(accountHue(account))

export function ownedColor(owned: Owned, accounts: ColoredAccount[] | null | undefined): string | null {
  if (owned?.color) return owned.color
  const account = accounts?.find((a) => a.id === owned?.source)
  return account ? accountColor(account) : null
}

export const ownedEventColor = (event: { color?: string | null }, calendar: Owned, accounts: ColoredAccount[] | null | undefined) => shownEventColor(event.color) ?? ownedColor(calendar, accounts)

export const hueFor = (text: string): number => {
  let hash = 0x811c9dc5
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  return ((hash ^ (hash >>> 12)) >>> 0) % 360
}

const withoutAside = (name: string): string => name.replace(/\s*[([{].*?[)\]}]/g, '').trim() || name

export const initialsOf = (name: string): string =>
  (name.includes('@') ? localOf(name).split(/[._-]+/) : withoutAside(name).split(/\s+/))
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
