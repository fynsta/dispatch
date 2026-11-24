import { phrase } from '../text/i18n.ts'
import { daysBetween, isDayOf, startOfDay } from '../text/dates.ts'

export type PhoneKind = 'mobile' | 'home' | 'work' | 'other'
export type PlaceKind = 'home' | 'work' | 'other'
export type Phone = { kind: PhoneKind; value: string }
export type Place = { kind: PlaceKind; street: string; city: string; region: string; postalCode: string; country: string }
export type ContactDetails = { phones: Phone[]; places: Place[]; birthday: string | null; websites: string[]; notes: string }

export const PHONE_KINDS: PhoneKind[] = ['mobile', 'home', 'work', 'other']
export const PLACE_KINDS: PlaceKind[] = ['home', 'work', 'other']
export const KIND_NAMES: Record<PhoneKind, string> = { mobile: phrase('Mobile'), home: phrase('Home'), work: phrase('Work'), other: phrase('Other') }

export const noDetails = (): ContactDetails => ({ phones: [], places: [], birthday: null, websites: [], notes: '' })

export function birthdayOf(text: string | null | undefined): string | null {
  const match = String(text ?? '').trim().match(/^(?:(\d{4})|--)-?(\d{2})-?(\d{2})(?:T.*)?$/)
  if (!match) return null
  const [, year, month, day] = match
  if (!isDayOf(year && year !== '1604' ? Number(year) : null, Number(month), Number(day))) return null
  return `${year && year !== '1604' ? year : '-'}-${month}-${day}`
}

export const in1604 = (birthday: string) => birthday.replace(/^-/, '1604')

export function birthdayParts(birthday: string): { year: number | null; month: number; day: number } {
  const [, year, month, day] = birthday.match(/^(\d{4}|-)-(\d{2})-(\d{2})$/) as RegExpMatchArray
  return { year: year === '-' ? null : Number(year), month: Number(month), day: Number(day) }
}

export const birthdayFrom = ({ year = null, month, day }: { year?: number | null; month: number; day: number }): string | null =>
  isDayOf(year, month, day) ? `${year ? String(year).padStart(4, '0') : '-'}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null

export const turns = (birthday: string, year: number): number | null => {
  const born = birthdayParts(birthday).year
  return born && year > born ? year - born : null
}

export function nextBirthday(birthday: string, today = new Date()): { date: Date; days: number; turns: number | null } {
  const { month, day } = birthdayParts(birthday)
  const start = startOfDay(today)
  const on = (year: number) => new Date(year, month - 1, Math.min(day, new Date(year, month, 0).getDate()))
  const date = on(start.getFullYear()) < start ? on(start.getFullYear() + 1) : on(start.getFullYear())
  return { date, days: daysBetween(start, date), turns: turns(birthday, date.getFullYear()) }
}

export const placeLines = (place: Place): string[] =>
  [...place.street.split('\n'), [place.postalCode, place.city].filter(Boolean).join(' '), place.region, place.country].map((l) => l.trim()).filter(Boolean)

export const placeText = (place: Place): string => placeLines(place).join(', ')

const text = (value: unknown) => String(value ?? '').trim()

export function cleanDetails(details: Partial<ContactDetails> | null | undefined): ContactDetails {
  const kind = <K extends string>(k: string | undefined, kinds: K[]): K | 'other' => (kinds.includes(k as K) ? (k as K) : 'other')
  return {
    phones: (details?.phones ?? []).map((p) => ({ kind: kind(p.kind, PHONE_KINDS), value: text(p.value) })).filter((p) => p.value),
    places: (details?.places ?? [])
      .map((p) => ({ kind: kind(p.kind, PLACE_KINDS), street: text(p.street), city: text(p.city), region: text(p.region), postalCode: text(p.postalCode), country: text(p.country) }))
      .filter((p) => p.street || p.city || p.region || p.postalCode || p.country),
    birthday: details?.birthday ? birthdayOf(details.birthday) : null,
    websites: [...new Set((details?.websites ?? []).map(text).filter(Boolean))],
    notes: String(details?.notes ?? '').trim(),
  }
}

export function detailsRefusal(details: Partial<ContactDetails> | null | undefined): { text: string; values?: Record<string, string | number> } | null {
  const number = (details?.phones ?? []).map((p) => text(p.value)).find((v) => v && !/\d/.test(v))
  if (number) return { text: phrase('{number} isn’t a phone number.'), values: { number } }
  if (details?.birthday && !birthdayOf(details.birthday)) return { text: phrase('That birthday isn’t a day of the year.') }
  const site = (details?.websites ?? []).map(text).find((w) => w && /\s/.test(w))
  if (site) return { text: phrase('{site} isn’t a web address.'), values: { site } }
  return null
}

