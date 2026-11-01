export type PhoneKind = 'mobile' | 'home' | 'work' | 'other'
export type PlaceKind = 'home' | 'work' | 'other'
export type Phone = { kind: PhoneKind; value: string }
/** A postal address, in the parts every provider keeps; `street` may have more than one line. */
export type Place = { kind: PlaceKind; street: string; city: string; region: string; postalCode: string; country: string }
/** What a saved contact holds besides their name, work and mail addresses; `birthday` is `YYYY-MM-DD`, or `--MM-DD` without the year. */
export type ContactDetails = { phones: Phone[]; places: Place[]; birthday: string | null; websites: string[]; notes: string }

export const PHONE_KINDS: PhoneKind[]
export const PLACE_KINDS: PlaceKind[]
/** Each kind's name, in English, to say through `t`. */
export const KIND_NAMES: Record<PhoneKind, string>
/** A contact with nothing besides. */
export function noDetails(): ContactDetails
/** A birthday as written in vCard, Google or Outlook, as Dispatch keeps it; null for none, or a day no year has. */
export function birthdayOf(text: string | null | undefined): string | null
/** A birthday's parts, `year` null where it isn't known. */
export function birthdayParts(birthday: string): { year: number | null; month: number; day: number }
/** A birthday from its parts, or null where they make no day. */
export function birthdayFrom(parts: { year?: number | null; month: number; day: number }): string | null
/** How old someone born on `birthday` turns on their birthday in `year`; null where the year isn't known. */
export function turns(birthday: string, year: number): number | null
/** Someone's next birthday from `today`, today's too: its day at midnight, how many days away, how old they turn. */
export function nextBirthday(birthday: string, today?: Date): { date: Date; days: number; turns: number | null }
/** A postal address as lines, as an envelope has it. */
export function placeLines(place: Place): string[]
/** A postal address on one line, to look it up on a map. */
export function placeText(place: Place): string
/** Details as typed, cleaned: what is blank goes, and a kind no provider has is `other`. */
export function cleanDetails(details: Partial<ContactDetails> | null | undefined): ContactDetails
/** Why details as typed would be refused, in English with its placeholders' values; null if they would not. */
export function detailsRefusal(details: Partial<ContactDetails> | null | undefined): { text: string; values?: Record<string, string | number> } | null
/** A web address as a link opens it: with https:// where it was typed without. */
export function siteLink(site: string): string
