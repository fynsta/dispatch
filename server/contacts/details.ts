// What a saved contact holds besides their name, work and mail addresses: phone numbers, postal addresses, birthday,
// websites and a note. Read from Google, Outlook and CardDAV alike (pictures.ts, addressbooks.ts), shown in the person
// panel, and checked here before Edit contact writes them back, in the window as typed and on the server again. The rules
// are here alone. Their words are English, marked with `phrase`, and each side says them through its own `t`.

const phrase = (text: string) => text

export type PhoneKind = 'mobile' | 'home' | 'work' | 'other'
export type PlaceKind = 'home' | 'work' | 'other'
export type Phone = { kind: PhoneKind; value: string }
/** A postal address, in the parts every provider keeps; `street` may have more than one line. */
export type Place = { kind: PlaceKind; street: string; city: string; region: string; postalCode: string; country: string }
/** What a saved contact holds besides their name, work and mail addresses; `birthday` is `YYYY-MM-DD`, or `--MM-DD` without the year. */
export type ContactDetails = { phones: Phone[]; places: Place[]; birthday: string | null; websites: string[]; notes: string }

/** What a phone number or a postal address is, as every provider can keep it. */
export const PHONE_KINDS: PhoneKind[] = ['mobile', 'home', 'work', 'other']
export const PLACE_KINDS: PlaceKind[] = ['home', 'work', 'other']
/** Each kind's name, in English, to say through `t`. */
export const KIND_NAMES: Record<PhoneKind, string> = { mobile: phrase('Mobile'), home: phrase('Home'), work: phrase('Work'), other: phrase('Other') }

/** A contact with nothing besides. */
export const noDetails = (): ContactDetails => ({ phones: [], places: [], birthday: null, websites: [], notes: '' })

/**
 * A birthday as written in vCard, Google or Outlook, as Dispatch keeps it: `YYYY-MM-DD`, or `--MM-DD` without the year.
 * Null for none, or for a day no year has. 1604 is the year Apple and Outlook write for a birthday whose year isn't known.
 */
export function birthdayOf(text: string | null | undefined): string | null {
  const m = String(text ?? '').trim().match(/^(?:(\d{4})|--)-?(\d{2})-?(\d{2})(?:T.*)?$/)
  if (!m) return null
  const [, year, month, day] = m
  if (!isDay(Number(month), Number(day), year && year !== '1604' ? Number(year) : null)) return null
  return `${year && year !== '1604' ? year : '-'}-${month}-${day}`
}

/** A birthday's parts, `year` null where it isn't known. */
export function birthdayParts(birthday: string): { year: number | null; month: number; day: number } {
  const [, year, month, day] = birthday.match(/^(\d{4}|-)-(\d{2})-(\d{2})$/) as RegExpMatchArray
  return { year: year === '-' ? null : Number(year), month: Number(month), day: Number(day) }
}

/** A birthday from its parts, or null where they make no day. */
export const birthdayFrom = ({ year = null, month, day }: { year?: number | null; month: number; day: number }): string | null =>
  isDay(month, day, year) ? `${year ? String(year).padStart(4, '0') : '-'}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null

/** Whether `day` is in `month` of `year`, or of some year: the 29th of February is. */
function isDay(month: number, day: number, year: number | null = null) {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1) return false
  return day <= new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate()
}

/** How old someone born on `birthday` turns on their birthday in `year`; null where the year isn't known. */
export const turns = (birthday: string, year: number): number | null => {
  const born = birthdayParts(birthday).year
  return born && year > born ? year - born : null
}

/**
 * Someone's next birthday from `today` (a date here), today's too: its day as a Date at midnight, how many days away,
 * and how old they turn. Born on the 29th of February, it is the 28th in other years.
 */
export function nextBirthday(birthday: string, today = new Date()): { date: Date; days: number; turns: number | null } {
  const { month, day } = birthdayParts(birthday)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const on = (year: number) => new Date(year, month - 1, Math.min(day, new Date(year, month, 0).getDate()))
  const date = on(start.getFullYear()) < start ? on(start.getFullYear() + 1) : on(start.getFullYear())
  return { date, days: Math.round((date.getTime() - start.getTime()) / 86_400_000), turns: turns(birthday, date.getFullYear()) }
}

/** A postal address as lines, as an envelope has it: street, postal code and city, region, country. */
export const placeLines = (place: Place): string[] =>
  [...place.street.split('\n'), [place.postalCode, place.city].filter(Boolean).join(' '), place.region, place.country].map((l) => l.trim()).filter(Boolean)

/** A postal address on one line, to look it up on a map. */
export const placeText = (place: Place): string => placeLines(place).join(', ')

const text = (value: unknown) => String(value ?? '').trim()

/** Details as typed, cleaned: what is blank goes, and a kind no provider has is `other`. */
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

/** Why details as typed would be refused, as { text, values }, or null if they would not. */
export function detailsRefusal(details: Partial<ContactDetails> | null | undefined): { text: string; values?: Record<string, string | number> } | null {
  const number = (details?.phones ?? []).map((p) => text(p.value)).find((v) => v && !/\d/.test(v))
  if (number) return { text: phrase('{number} isn’t a phone number.'), values: { number } }
  if (details?.birthday && !birthdayOf(details.birthday)) return { text: phrase('That birthday isn’t a day of the year.') }
  const site = (details?.websites ?? []).map(text).find((w) => w && /\s/.test(w))
  if (site) return { text: phrase('{site} isn’t a web address.'), values: { site } }
  return null
}

/** A web address as a link opens it: with https:// where it was typed without. */
export const siteLink = (site: string) => (/^[a-z][a-z0-9+.-]*:/i.test(site) ? site : `https://${site}`)
