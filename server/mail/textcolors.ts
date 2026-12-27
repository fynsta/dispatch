import { phrase } from '../text/i18n.ts'

export const TEXT_COLORS = [
  { id: 'red', shown: '#e03023', name: phrase('Red') },
  { id: 'orange', shown: '#c65205', name: phrase('Orange') },
  { id: 'green', shown: '#188746', name: phrase('Green') },
  { id: 'blue', shown: '#2871e7', name: phrase('Blue') },
  { id: 'purple', shown: '#9556d5', name: phrase('Purple') },
  { id: 'pink', shown: '#d92a82', name: phrase('Pink') },
  { id: 'gray', shown: '#6e7681', name: phrase('Gray') },
] as const

export type TextColor = (typeof TEXT_COLORS)[number]['id']

export const shownTextColor = (id: string) => TEXT_COLORS.find((c) => c.id === id)!.shown

const hexOf = (css: string) =>
  css.trim().toLowerCase().replace(/^rgb\((\d+), *(\d+), *(\d+)\)$/, (_, ...rgb: string[]) => `#${rgb.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, '0')).join('')}`)

export const textColorIn = (css: string): TextColor | null => TEXT_COLORS.find((c) => c.shown === hexOf(css))?.id ?? null
