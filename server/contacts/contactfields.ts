import { birthdayFrom, birthdayOf, birthdayParts, cleanDetails, PHONE_KINDS, PLACE_KINDS } from './details.ts'
import type { ContactDetails, PhoneKind, PlaceKind } from './details.ts'

/*
 * What a contact holds besides (details.ts) as Google's People API and Microsoft Graph keep it: read by pictures.ts, and
 * written by save-contact.ts, as vcard.ts reads and writes a card's.
 */

/** The People API's fields of a contact's details. */
export const GOOGLE_DETAILS = 'phoneNumbers,addresses,birthdays,urls,biographies'

type Kept = { metadata?: unknown }

/** A contact's details as the People API gives them. */
export type GoogleDetails = {
  phoneNumbers?: (Kept & { type?: string; value?: string })[]
  addresses?: (Kept & { type?: string; streetAddress?: string; extendedAddress?: string; city?: string; region?: string; postalCode?: string; country?: string })[]
  birthdays?: (Kept & { date?: { year?: number; month?: number; day?: number } })[]
  urls?: (Kept & { value?: string })[]
  biographies?: (Kept & { value?: string })[]
}

/** What a Google contact holds besides. */
export function googleDetails(person: GoogleDetails): ContactDetails {
  const kind = <K extends string>(type: string | undefined, kinds: K[]) => (type === 'workMobile' ? 'mobile' : kinds.includes(type as K) ? type : 'other') as K
  const birthday = person.birthdays?.find((b) => b.date?.month && b.date?.day)?.date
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
    birthday: birthday && birthdayFrom(birthday as { year?: number; month: number; day: number }),
    websites: (person.urls ?? []).map((u) => u.value ?? ''),
    notes: person.biographies?.[0]?.value,
  })
}

const GOOGLE_FIELD = { phones: 'phoneNumbers', places: 'addresses', websites: 'urls' } as const
const bare = <T extends Kept>({ metadata, ...rest }: T) => rest

/**
 * `details` as the People API's fields for `people:updateContact`, a phone number, postal address or website the contact
 * `person` had as it is kept as Google has it, with its type.
 */
export function googleFields(person: GoogleDetails, { phones, places, birthday, websites, notes }: ContactDetails) {
  // The entry of `list` Google had that reads as `wanted`, or the one `made`.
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
    birthdays: date ? [{ date: { ...(date.year && { year: date.year }), month: date.month, day: date.day } }] : [],
    urls: websites.map((w) => kept('websites', w, { value: w })),
    biographies: notes ? [{ value: notes, contentType: 'TEXT_PLAIN' }] : [],
  }
}

/** Graph's fields of a contact's details. Outlook keeps one mobile number, and one postal address of each kind. */
export const OUTLOOK_DETAILS = 'mobilePhone,homePhones,businessPhones,homeAddress,businessAddress,otherAddress,birthday,businessHomePage,personalNotes'

/**
 * The day of an Outlook birthday, an instant: Outlook writes noon less a minute in UTC, but older Outlooks the midnight
 * where they were, which east of UTC is the evening before.
 */
const outlookDay = (instant: string | null | undefined) => {
  const at = instant && new Date(instant)
  if (!at || Number.isNaN(at.getTime())) return null
  return new Date(at.getTime() + (at.getUTCHours() >= 12 ? 12 * 3600_000 : 0)).toISOString().slice(0, 10)
}

type OutlookAddress = { street?: string; city?: string; state?: string; postalCode?: string; countryOrRegion?: string }

/** A contact's details as Graph gives them. */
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

/** What an Outlook contact holds besides. */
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

/** `details` as Graph's fields: a birthday without a year in 1604, as Outlook writes it, at noon less a minute in UTC. */
export function outlookFields({ phones, places, birthday, websites, notes }: ContactDetails) {
  const of = (kind: PhoneKind) => phones.filter((p) => p.kind === kind).map((p) => p.value)
  const place = (kind: PlaceKind) => {
    const p = places.find((o) => o.kind === kind) ?? { street: '', city: '', region: '', postalCode: '', country: '' }
    return { street: p.street, city: p.city, state: p.region, postalCode: p.postalCode, countryOrRegion: p.country }
  }
  const { year, month, day } = birthday ? birthdayParts(birthday) : { year: null, month: 0, day: 0 }
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    mobilePhone: of('mobile')[0] ?? null,
    homePhones: of('home'),
    businessPhones: of('work'),
    homeAddress: place('home'),
    businessAddress: place('work'),
    otherAddress: place('other'),
    birthday: birthday ? `${year ?? 1604}-${pad(month)}-${pad(day)}T11:59:00Z` : null,
    businessHomePage: websites[0] ?? null,
    personalNotes: notes,
  }
}
