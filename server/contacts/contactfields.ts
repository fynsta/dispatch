import { birthdayFrom, birthdayOf, birthdayParts, cleanDetails, in1604, PHONE_KINDS, PLACE_KINDS } from './details.ts'
import type { ContactDetails, PhoneKind, PlaceKind } from '../api/people.ts'
import { day, HOUR_MS } from '../text/dates.ts'

const isEmpty = (value: unknown) => value == null || value === '' || (typeof value === 'object' && !Object.keys(value).length)

export function filled<T>(value: T): T {
  if (Array.isArray(value)) return value.map(filled).filter((entry) => !isEmpty(entry)) as T
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, filled(entry)]).filter(([, entry]) => !isEmpty(entry))) as T
}

export const GOOGLE_DETAILS = 'phoneNumbers,addresses,birthdays,urls,biographies'

export type Kept = { metadata?: unknown }
type GoogleBirthday = Kept & { date?: { year?: number; month?: number; day?: number }; text?: string }

const dayOf = ({ date, text }: GoogleBirthday) => (date?.month && date.day ? birthdayFrom(date as { year?: number; month: number; day: number }) : birthdayOf(text))

export type GoogleDetails = {
  phoneNumbers?: (Kept & { type?: string; value?: string })[]
  addresses?: (Kept & { type?: string; streetAddress?: string; extendedAddress?: string; city?: string; region?: string; postalCode?: string; country?: string })[]
  birthdays?: GoogleBirthday[]
  urls?: (Kept & { value?: string })[]
  biographies?: (Kept & { value?: string })[]
}

export function googleDetails(person: GoogleDetails): ContactDetails {
  const kind = <K extends string>(type: string | undefined, kinds: K[]) => (type === 'workMobile' ? 'mobile' : kinds.includes(type as K) ? type : 'other') as K
  return cleanDetails({
    phones: (person.phoneNumbers ?? []).map((p) => ({ kind: kind(p.type, PHONE_KINDS), value: p.value ?? '' })),
    places: (person.addresses ?? []).map((a) => ({
      kind: kind(a.type, PLACE_KINDS),
      street: [a.streetAddress, a.extendedAddress].filter(Boolean).join('\n'),
      city: a.city ?? '',
      region: a.region ?? '',
      postalCode: a.postalCode ?? '',
      country: a.country ?? '',
    })),
    birthday: (person.birthdays ?? []).map(dayOf).find(Boolean) ?? null,
    websites: (person.urls ?? []).map((u) => u.value ?? ''),
    notes: person.biographies?.[0]?.value,
  })
}

const GOOGLE_FIELD = { phones: 'phoneNumbers', places: 'addresses', websites: 'urls' } as const
export const bare = <T extends Kept>({ metadata, ...rest }: T) => rest

export function googleFields(person: GoogleDetails, { phones, places, birthday, websites, notes }: ContactDetails) {
  const kept = <L extends keyof typeof GOOGLE_FIELD, M extends object>(list: L, wanted: ContactDetails[L][number], made: M) => {
    const field = GOOGLE_FIELD[list]
    const had = ((person[field] ?? []) as (Kept & object)[]).find((entry) => JSON.stringify(googleDetails({ [field]: [entry] })[list][0]) === JSON.stringify(wanted))
    return had ? bare(had) : made
  }
  const date = birthday ? birthdayParts(birthday) : null
  return {
    phoneNumbers: phones.map((p) => kept('phones', p, { value: p.value, type: p.kind })),
    addresses: places.map((p) => {
      const [first, ...rest] = p.street.split('\n')
      return kept('places', p, { type: p.kind, streetAddress: first, extendedAddress: rest.join(', ') || undefined, city: p.city, region: p.region, postalCode: p.postalCode, country: p.country })
    }),
    birthdays: date ? [{ date: { ...(date.year && { year: date.year }), month: date.month, day: date.day } }] : (person.birthdays ?? []).filter((b) => !dayOf(b)).map(bare),
    urls: websites.map((w) => kept('websites', w, { value: w })),
    biographies: notes ? [{ value: notes, contentType: 'TEXT_PLAIN' }] : [],
  }
}

export const OUTLOOK_DETAILS = 'mobilePhone,homePhones,businessPhones,homeAddress,businessAddress,otherAddress,birthday,businessHomePage,personalNotes'

// Outlook writes a birthday as 11:59 UTC, older versions as local midnight, which east of UTC is the previous evening.
const outlookDay = (instant: string | null | undefined) => {
  const at = instant && new Date(instant)
  if (!at || Number.isNaN(at.getTime())) return null
  return day(at.getTime() + (at.getUTCHours() >= 12 ? 12 * HOUR_MS : 0))
}

type OutlookAddress = { street?: string; city?: string; state?: string; postalCode?: string; countryOrRegion?: string }

export type OutlookDetails = {
  mobilePhone?: string | null
  homePhones?: string[]
  businessPhones?: string[]
  homeAddress?: OutlookAddress | null
  businessAddress?: OutlookAddress | null
  otherAddress?: OutlookAddress | null
  birthday?: string | null
  businessHomePage?: string | null
  personalNotes?: string | null
}

export function outlookDetails(contact: OutlookDetails): ContactDetails {
  const place = (kind: PlaceKind, a: OutlookAddress | null | undefined) =>
    a ? { kind, street: a.street ?? '', city: a.city ?? '', region: a.state ?? '', postalCode: a.postalCode ?? '', country: a.countryOrRegion ?? '' } : null
  return cleanDetails({
    phones: [
      ...(contact.mobilePhone ? [{ kind: 'mobile' as const, value: contact.mobilePhone }] : []),
      ...(contact.homePhones ?? []).map((value) => ({ kind: 'home' as const, value })),
      ...(contact.businessPhones ?? []).map((value) => ({ kind: 'work' as const, value })),
    ],
    places: [place('home', contact.homeAddress), place('work', contact.businessAddress), place('other', contact.otherAddress)].filter((p) => p !== null),
    birthday: birthdayOf(outlookDay(contact.birthday)),
    websites: contact.businessHomePage ? [contact.businessHomePage] : [],
    notes: contact.personalNotes ?? undefined,
  })
}

export function outlookFields({ phones, places, birthday, websites, notes }: ContactDetails) {
  const numbersOf = (kind: PhoneKind) => phones.filter((p) => p.kind === kind).map((p) => p.value)
  const place = (kind: PlaceKind) => {
    const p = places.find((o) => o.kind === kind) ?? { street: '', city: '', region: '', postalCode: '', country: '' }
    return { street: p.street, city: p.city, state: p.region, postalCode: p.postalCode, countryOrRegion: p.country }
  }
  return {
    mobilePhone: numbersOf('mobile')[0] ?? null,
    homePhones: numbersOf('home'),
    businessPhones: numbersOf('work'),
    homeAddress: place('home'),
    businessAddress: place('work'),
    otherAddress: place('other'),
    // Outlook writes a birthday without a year as 1604 at 11:59 UTC.
    birthday: birthday ? `${in1604(birthday)}T11:59:00Z` : null,
    businessHomePage: websites[0] ?? null,
    personalNotes: notes,
  }
}
