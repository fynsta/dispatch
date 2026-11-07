// A saved contact's details beyond name, work and mail addresses: phone numbers, postal addresses, birthday, websites and
// a note. Read from Google, Outlook and CardDAV (google.ts, outlook.ts, addressbooks.ts), shown in the person panel, and validated
// here before Edit contact writes them back, in the window and again on the server. Shared by both sides. The messages
// are English, marked with `phrase`, and each side translates them through its own `t`.

import { phrase } from '../text/i18n.ts'

export type PhoneKind = 'mobile' | 'home' | 'work' | 'other'
export type PlaceKind = 'home' | 'work' | 'other'
export type Phone = { kind: PhoneKind; value: string }
/** A postal address in the parts every provider keeps; `street` may span several lines. */
export type Place = { kind: PlaceKind; street: string; city: string; region: string; postalCode: string; country: string }
/** `birthday` is `YYYY-MM-DD`, or `--MM-DD` without the year. */
export type ContactDetails = { phones: Phone[]; places: Place[]; birthday: string | null; websites: string[]; notes: string }

export const PHONE_KINDS: PhoneKind[] = ['mobile', 'home', 'work', 'other']
export const PLACE_KINDS: PlaceKind[] = ['home', 'work', 'other']
/** Each kind's English name, to translate through `t`. */
export const KIND_NAMES: Record<PhoneKind, string> = { mobile: phrase('Mobile'), home: phrase('Home'), work: phrase('Work'), other: phrase('Other') }

export const noDetails = (): ContactDetails => ({ phones: [], places: [], birthday: null, websites: [], notes: '' })

/**
 * Normalises a vCard, Google or Outlook birthday to `YYYY-MM-DD`, or `--MM-DD` without the year. Null when empty or not a
 * real day. Apple and Outlook write 1604 when the year is unknown.
 */
export function birthdayOf(text: string | null | undefined): string | null {
  const match = String(text ?? '').trim().match(/^(?:(\d{4})|--)-?(\d{2})-?(\d{2})(?:T.*)?$/)
  if (!match) return null
  const [, year, month, day] = match
  if (!isDay(Number(month), Number(day), year && year !== '1604' ? Number(year) : null)) return null
  return `${year && year !== '1604' ? year : '-'}-${month}-${day}`
}

/** Splits a birthday; `year` is null when unknown. */
export function birthdayParts(birthday: string): { year: number | null; month: number; day: number } {
  const [, year, month, day] = birthday.match(/^(\d{4}|-)-(\d{2})-(\d{2})$/) as RegExpMatchArray
  return { year: year === '-' ? null : Number(year), month: Number(month), day: Number(day) }
}

/** Builds a birthday from its parts; null when they aren't a real day. */
export const birthdayFrom = ({ year = null, month, day }: { year?: number | null; month: number; day: number }): string | null =>
  isDay(month, day, year) ? `${year ? String(year).padStart(4, '0') : '-'}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null

/** Whether the day exists in `month` of `year`; without a year, February 29 counts. */
function isDay(month: number, day: number, year: number | null = null) {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1) return false
  return day <= new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate()
}

/** The age someone turns on their birthday in `year`; null when the birth year is unknown. */
export const turns = (birthday: string, year: number): number | null => {
  const born = birthdayParts(birthday).year
  return born && year > born ? year - born : null
}

/** The next birthday on or after `today`: its local-midnight Date, days away and the age turned. February 29 falls on the 28th in other years. */
export function nextBirthday(birthday: string, today = new Date()): { date: Date; days: number; turns: number | null } {
  const { month, day } = birthdayParts(birthday)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const on = (year: number) => new Date(year, month - 1, Math.min(day, new Date(year, month, 0).getDate()))
  const date = on(start.getFullYear()) < start ? on(start.getFullYear() + 1) : on(start.getFullYear())
  return { date, days: Math.round((date.getTime() - start.getTime()) / 86_400_000), turns: turns(birthday, date.getFullYear()) }
}

/** A postal address as envelope lines: street, postal code and city, region, country. */
export const placeLines = (place: Place): string[] =>
  [...place.street.split('\n'), [place.postalCode, place.city].filter(Boolean).join(' '), place.region, place.country].map((l) => l.trim()).filter(Boolean)

/** A postal address on one line, for map lookups. */
export const placeText = (place: Place): string => placeLines(place).join(', ')

const text = (value: unknown) => String(value ?? '').trim()

/** Trims typed details, drops blank entries and maps unknown kinds to `other`. */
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

/** The reason typed details are refused, as a `phrase` text with its values; null when they are fine. */
export function detailsRefusal(details: Partial<ContactDetails> | null | undefined): { text: string; values?: Record<string, string | number> } | null {
  const number = (details?.phones ?? []).map((p) => text(p.value)).find((v) => v && !/\d/.test(v))
  if (number) return { text: phrase('{number} isn’t a phone number.'), values: { number } }
  if (details?.birthday && !birthdayOf(details.birthday)) return { text: phrase('That birthday isn’t a day of the year.') }
  const site = (details?.websites ?? []).map(text).find((w) => w && /\s/.test(w))
  if (site) return { text: phrase('{site} isn’t a web address.'), values: { site } }
  return null
}

/** A web address with https:// added when it has no scheme. */
export const siteLink = (site: string) => (/^[a-z][a-z0-9+.-]*:/i.test(site) ? site : `https://${site}`)
