import { randomInt } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { freeTimes, isFree, isLength, MOST_GUESTS, withDefaults, type Busy } from './availability.ts'
import { DAY_MS, HOUR_MS, isDay, MINUTE_MS, SECOND_MS } from '../text/dates.ts'
import { clock, clockSpan, describe, fixedDay } from '../text/days.ts'
import { readData, writeData } from '../files.ts'
import { fold } from '../text/fold.ts'
import * as log from '../log.ts'
import { addressKey, domainOf, isAddress } from '../text/addresses.ts'
import { refusal } from '../refusal.ts'
import { locale, t } from '../text/words.ts'
import type { BookingLink, BookingLinkFields, BookingSettings } from '../api/link.ts'
import type { EventDraft } from '../api/calendar.ts'
import type { Form } from './bookpage.ts'

export type Link = { id: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null; booked: null | { at: string; start: string; uid: string | null } }

export type Booking = { token: string; link: string; start: string; end: string; calendar: string; uid: string | null; name: string; address: string }

export type Data = { settings: (BookingSettings & { zone: string }) | null; personal: { id: string; open: boolean } | null; address: string | null; links: Link[]; bookings: Booking[]; personalBookedAt: string[] }

export type Deps = {
counting: (busy: Record<string,boolean>) => string[]
busy: (from: number,to: number,calendars: string[]) => Busy[]
refresh: (calendars: string[]) => Promise<boolean>
create: (calendar: string,draft: Partial<EventDraft>) => Promise<{ uid: string|null} >
occurrence: (calendar: string,uid: string) => { start: string} |null
remove: (calendar: string,uid: string,options?: { untold?: string[]} ) => Promise<void>
notice: (text: string) => void
mailOwner: (calendar: string,mail: { subject: string; text: string; replyTo?: string} ) => Promise<void>
takesMail: (domain: string) => Promise<boolean>
writable: (calendar: string) => boolean
}

export type Open = { kind: 'personal' | 'message'; id: string; lengths: number[]; days?: string[]; to?: string[]; until?: string; calendar: string | null }

const bookingData = () => readData('booking.json', {})
const saveBookingData = (data: Partial<Data>) => writeData('booking.json', data)

const LETTERS = '23456789abcdefghjkmnpqrstuvwxyz'
export const randomLetters = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')

export function linkId(name: string) {
  const word = fold(name)
    .match(/[a-z]+/)?.[0]
    ?.slice(0, 16)
  return `${word || 'book'}-${randomLetters(6)}`
}

const SINGLE_USE_LINK_LIFETIME = 14 * DAY_MS
const HOURLY = 5
const LIMITS = { one: 60, all: 600 }

let deps: Deps = {
  counting: () => [],
  busy: () => [],
  refresh: async () => true,
  create: async () => ({ uid: null }),
  occurrence: () => null,
  remove: async () => {},
  notice: () => {},
  mailOwner: async () => {},
  takesMail: (domain) => takesMail(domain),
  writable: () => true,
}

export function start(given: Partial<Deps>) {
  deps = { ...deps, ...given }
}

function load(now = Date.now()): Data {
  const data: Data = { settings: null, personal: null, address: null, links: [], bookings: [], personalBookedAt: [], ...bookingData() }
  data.bookings = data.bookings.filter((b) => Date.parse(b.end) > now - 2 * DAY_MS)
  data.personalBookedAt = data.personalBookedAt.filter((at) => Date.parse(at) > now - HOUR_MS)
  return data
}
const save = (data: Partial<Data>) => saveBookingData(data)

export function configure(given: { settings: Data['settings']; personal?: Data['personal']; address?: string | null } | null | undefined) {
  if (!given?.settings) return save({})
  const data = load()
  save({ ...data, settings: given.settings, personal: given.personal ?? null, address: String(given.address ?? '').replace(/\/+$/, '') || null })
}

const settingsOf = (data: Data) => withDefaults(data.settings ?? undefined)
const titleFor = (config: ReturnType<typeof settingsOf>, name: string) => (config.title || '{name}').replace(/\{name\}/g, () => name)
const urlOf = (data: Data, id: string) => `${data.address}/book/${id}`
const cancelLink = (data: Data, token: string) => `${data.address}/book/cancel/${token}`

export function bookingIn(text: string, address: string) {
  const found = text.match(/(https?:\/\/\S+?)\/book\/cancel\/([a-z0-9]+)/)
  return found && found[1] === address.replace(/\/+$/, '') ? found[2] : null
}

export function makeLink({ length, days, to, calendar }: BookingLinkFields, now = Date.now()): BookingLink {
  const data = load(now)
  if (!data.settings || !data.address) throw refusal(409, t('Booking isn’t set up on the server yet.'))
  const config = settingsOf(data)
  length = Number(length)
  if (!config.lengths.includes(length) && !isLength(length)) throw refusal(400, t('That isn’t a length a meeting can have.'))
  if (typeof calendar === 'string' && calendar && !deps.writable(calendar)) throw refusal(400, t('That calendar can’t be booked into from here.'))
  const link: Link & { booked: null } = {
    id: `o-${randomLetters(6)}`,
    made: new Date(now).toISOString(),
    until: new Date(now + SINGLE_USE_LINK_LIFETIME).toISOString(),
    length,
    days: Array.isArray(days) ? days.filter(isDay) : [],
    to: (Array.isArray(to) ? to : []).map(addressKey).filter(isAddress),
    calendar: typeof calendar === 'string' && calendar ? calendar : null,
    booked: null,
  }
  save({ ...data, links: [...data.links.filter((l) => Date.parse(l.until) > now), link] })
  log.info('booking: made a link for one message', { days: link.days.length })
  return { ...link, url: urlOf(data, link.id) }
}

export function openLinks(now = Date.now()): BookingLink[] {
  const data = load(now)
  return data.links
    .filter((l) => !l.booked && Date.parse(l.until) > now)
    .map((l) => ({ ...l, booked: null, url: urlOf(data, l.id) }))
    .reverse()
}

export function closeLink(id: string) {
  const data = load()
  save({ ...data, links: data.links.filter((l) => l.id !== id) })
}

function find(data: Data, id: string, now: number): Open | null {
  if (!data.settings || !data.address) return null
  if (data.personal?.id && data.personal.id === id) return data.personal.open === false ? null : { kind: 'personal', id, lengths: settingsOf(data).lengths, calendar: data.settings.bookedIn }
  const link = data.links.find((l) => l.id === id)
  if (!link || link.booked || Date.parse(link.until) <= now) return null
  return { kind: 'message', id, lengths: [link.length], days: link.days.length ? link.days : undefined, to: link.to, until: link.until, calendar: link.calendar ?? data.settings.bookedIn }
}

export function about(id: string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) return null
  const config = settingsOf(data)
  return { kind: link.kind, name: config.name || '', line: config.line || '', lengths: link.lengths, zone: config.zone, to: link.to?.length === 1 ? link.to[0] : '' }
}

function busyFor(data: Data, now: number, calendar: string | null = data.settings?.bookedIn ?? null): Busy[] {
  const config = settingsOf(data)
  const [from, to] = [now - DAY_MS, now + (config.ahead + 2) * DAY_MS]
  const ownBookings = standing(data).map((b) => ({ start: b.start, end: b.end }))
  return [...deps.busy(from, to, deps.counting(config.busy ?? {})), ...(calendar ? deps.busy(from, to, [calendar]) : []), ...ownBookings]
}

const standing = (data: Data) =>
  data.bookings.filter((b) => {
    if (!b.uid) return true
    const occurrence = deps.occurrence(b.calendar, b.uid)
    return occurrence !== null && Date.parse(occurrence.start) === Date.parse(b.start)
  })
const booked = (data: Data) => standing(data).map((b) => b.start)

export function times(id: string, length: number | string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link || !link.lengths.includes(Number(length))) return []
  const config = settingsOf(data)
  return freeTimes(config, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, length: Number(length), days: link.days })
}

export function free(length: number | string, now = Date.now(), calendar?: string) {
  const data = load(now)
  if (!data.settings) return { free: [], busy: [], hours: {}, zone: 'UTC' }
  const config = settingsOf(data)
  const busy = busyFor(data, now, calendar || data.settings.bookedIn)
  return {
    free: freeTimes(config, { busy, booked: booked(data), now, length: Number(length) }),
    busy: busy.map(({ start, end, allDay }) => ({ start, end, allDay: Boolean(allDay) })),
    hours: config.hours,
    zone: config.zone,
  }
}

const refused = (why: string, message = why) => Object.assign(new Error(message), { refused: why })

export async function takesMail(domain: string) {
  if (process.env.DISPATCH_MAIL_DNS === 'none') return true
  const dns = new Resolver({ timeout: 3 * SECOND_MS, tries: 2 })
  const none = (error: any) => ['ENODATA', 'ENOTFOUND'].includes(error.code)
  try {
    const mx = await dns.resolveMx(domain)
    return !(mx.length === 1 && ['', '.'].includes(mx[0].exchange))
  } catch (error) {
    if (!none(error)) return true
  }
  const found = await Promise.all([dns.resolve4(domain), dns.resolve6(domain)].map((p) => p.then((a) => a.length > 0, (error) => !none(error))))
  return found.some(Boolean)
}

export function cleanName(name: unknown) {
  return String(name ?? '')
    .slice(0, 500)
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\b(https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/\S+\.(com|net|org|de|ch|io|ru|cn|xyz|info|biz|top|co|me|app|link|ly)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
}

const sayingIn = (timeZone: string) => ({ locale, t, timeZone })

const nearWhen = (start: string, zone: string, now: number) => describe(new Date(start), new Date(now), sayingIn(zone), true)

const onFixedDay = (start: string, zone: string, now: number, time: string) => t('{day}, {time}', { day: fixedDay(new Date(start), new Date(now), sayingIn(zone)), time })

const fixedWhen = (start: string, zone: string, now: number) => onFixedDay(start, zone, now, clock(new Date(start), sayingIn(zone)))

const spanText = (start: string, end: string, zone: string, now: number) => `${onFixedDay(start, zone, now, clockSpan(new Date(start), new Date(end), sayingIn(zone)))} (${zone})`

async function firstUnreached(addresses: string[]) {
  const domains = [...new Set(addresses.map(domainOf))]
  const takes = new Map(await Promise.all(domains.map(async (d) => ([d, await deps.takesMail(d)] as [string, boolean]))))
  return addresses.find((a) => !takes.get(domainOf(a))) ?? null
}

let queue: Promise<unknown> = Promise.resolve()

export function book(id: string, form: Form, now = Date.now()) {
  const run = queue.then(() => booking(id, form, now))
  queue = run.catch(() => {})
  return run
}

async function booking(id: string, form: Form, now: number) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) throw refused('closed')
  const config = settingsOf(data)
  const name = cleanName(form.name)
  const address = addressKey(form.address)
  const guests = [...new Set((Array.isArray(form.guests) ? form.guests : [form.guests]).map(addressKey).filter(Boolean))]
  if (!name || !isAddress(address) || guests.length > MOST_GUESTS || !guests.every(isAddress)) throw refused('form')
  const length = Number(form.length)
  if (!link.lengths.includes(length)) throw refused('taken')
  const unreached = await firstUnreached([address, ...guests])
  if (unreached) throw Object.assign(refused('address'), { address: unreached })
  if (link.kind === 'personal' && data.personalBookedAt.length >= HOURLY) throw refused('later')
  const counting = deps.counting(config.busy ?? {})
  if (!(await deps.refresh(counting)) || (link.calendar && !(await deps.refresh([link.calendar])))) throw refused('later', 'A calendar that counts could not be fetched.')
  if (!isFree(config, String(form.start), length, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, days: link.days, anyLength: true })) throw refused('taken')
  const start = new Date(Date.parse(String(form.start))).toISOString()
  const calendar = (link.calendar as string)
  const end = new Date(Date.parse(start) + length * MINUTE_MS).toISOString()
  const token = randomLetters(20)
  const cancelUrl = cancelLink(data, token)
  const draft = {
    summary: titleFor(config, name).slice(0, 200),
    start,
    end,
    allDay: false,
    timeZone: config.zone,
    ...(config.place === 'meeting' ? { meeting: true } : config.place ? { location: config.place } : {}),
    description: [config.notes, `To cancel: ${cancelUrl}`].filter(Boolean).join('\n\n'),
    guests: [{ name, address }, ...guests.map((g) => ({ name: '', address: g }))],
  }
  const { uid } = await deps.create(calendar, draft)
  const after = load(now)
  after.bookings.push({ token, link: id, start, end, calendar, uid, name, address })
  if (link.kind === 'personal') after.personalBookedAt.push(new Date(now).toISOString())
  else after.links = after.links.map((l) => (l.id === id ? { ...l, booked: { at: new Date(now).toISOString(), start, uid } } : l))
  save(after)
  log.info('booking: booked', { link: link.kind, guests: guests.length })
  const note = String(form.note ?? '').trim().slice(0, 1000)
  const when = nearWhen(start, config.zone, now)
  deps.notice(note ? t('{name} booked {when}: “{note}”', { name, when, note }) : t('{name} booked {when}.', { name, when }))
  await deps.mailOwner(calendar, {
    subject: t('Booked: {event}, {when}', { event: draft.summary, when: fixedWhen(start, config.zone, now) }),
    replyTo: address,
    text: [
      t('{name} ({address}) booked {span}.', { name, address, span: spanText(start, end, config.zone, now) }),
      guests.length ? t('Guests: {guests}', { guests: guests.join(', ') }) : '',
      note ? t('Note: “{note}”', { note }) : '',
      guests.length
        ? t('It is in your calendar, and the invitation went to them. Replies to this mail go to {name}.', { name })
        : t('It is in your calendar, and the invitation went to {name}. Replies to this mail go to {name}.', { name }),
      t('To cancel it: {link}', { link: cancelUrl }),
    ]
      .filter(Boolean)
      .join('\n\n'),
  })
  return { start, end, address }
}

export function cancelling(token: string, now = Date.now()) {
  const data = load(now)
  const stored = data.bookings.find((x) => x.token === token && Date.parse(x.end) > now)
  if (!stored) return null
  const config = settingsOf(data)
  const occurrence = stored.uid ? deps.occurrence(stored.calendar, stored.uid) : null
  return { name: config.name || '', title: titleFor(config, stored.name), start: stored.start, end: stored.end, zone: config.zone, gone: !occurrence || Date.parse(occurrence.start) !== Date.parse(stored.start), link: stored.link === data.personal?.id ? urlOf(data, stored.link) : null }
}

export async function cancel(token: string, now: number = Date.now(), { untold = [], owner = false }: { untold?: string[]; owner?: boolean } = {}) {
  const was = cancelling(token, now)
  if (!was) throw refused('closed')
  const data = load(now)
  const stored = (data.bookings.find((x) => x.token === token) as Booking)
  if (!was.gone) await deps.remove(stored.calendar, (stored.uid as string), { untold })
  const after = load(now)
  after.bookings = after.bookings.filter((x) => x.token !== token)
  after.links = after.links.map((l) => (l.id === stored.link && l.booked ? { ...l, booked: null } : l))
  save(after)
  if (!was.gone && !owner) {
    const span = spanText(stored.start, stored.end, was.zone, now)
    deps.notice(t('{name} canceled {when}.', { name: stored.name, when: nearWhen(stored.start, was.zone, now) }))
    await deps.mailOwner(stored.calendar, {
      subject: t('Canceled: {event}, {when}', { event: was.title, when: fixedWhen(stored.start, was.zone, now) }),
      ...(stored.address && { replyTo: stored.address }),
      text: stored.address
        ? t('{name} ({address}) canceled {span}. It is gone from your calendar.', { name: stored.name, address: stored.address, span })
        : t('{name} canceled {span}. It is gone from your calendar.', { name: stored.name, span }),
    })
  }
  log.info('booking: cancelled', { gone: was.gone })
  return was
}

const hits: Map<string, number[]> = new Map()
let allHits: number[] = []

export function allowed(ip: string, now = Date.now()) {
  const since = now - MINUTE_MS
  allHits = allHits.filter((at) => at > since)
  const fromIp = (hits.get(ip) ?? []).filter((at) => at > since)
  if (fromIp.length >= LIMITS.one || allHits.length >= LIMITS.all) return false
  fromIp.push(now)
  allHits.push(now)
  hits.set(ip, fromIp)
  if (hits.size > 10_000) for (const [key, times] of hits) if (!times.some((at) => at > since)) hits.delete(key)
  return true
}

export function resetLimits() {
  hits.clear()
  allHits = []
}
