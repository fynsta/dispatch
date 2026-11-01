import { TextWriter, Uint8ArrayReader, ZipReader } from '@zip.js/zip.js'
import { wallIn } from '../calendar/ical.ts'
import { airports } from './itineraries.ts'

/*
 * The flights the boarding passes attached to a message are for: Apple Wallet's .pkpass files, a ZIP whose pass.json says
 * it. Newer passes name the flight outright in their `semantics` (airline, number, airports, when it leaves and lands);
 * the rest carry the boarding pass's barcode, which every airline writes the same way (IATA's BCBP, resolution 792), with
 * the airports, the flight and its day, the booking's code and the seat. A pass that has neither is no flight's.
 */

// The most passes read from one message, and the largest file read, as a pass is a few dozen kB.
const MOST = 8
const LARGEST = 2_000_000

/**
 * The pass.json of each Wallet pass among a message's `attachments`, parsed; [] for none.
 */
export async function passesOf(attachments: { content?: Uint8Array; contentType: string; filename?: string }[] = []): Promise<any[]> {
  const files = attachments.filter((a) => a.content && a.content.length <= LARGEST && (/^application\/vnd\.apple\.pkpass$/i.test(a.contentType) || /\.pkpass$/i.test(a.filename ?? ''))).slice(0, MOST)
  const read = await Promise.all(files.map((a) => passJson((a.content as Uint8Array)).catch(() => null)))
  return read.filter(Boolean)
}

async function passJson(content: Uint8Array) {
  const zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(content)))
  try {
    const entry = (await zip.getEntries()).find((e) => e.filename === 'pass.json')
    if (!entry || entry.directory === true || entry.uncompressedSize > LARGEST) return null
    // Some airlines start it with a byte-order mark, which JSON doesn't allow.
    return JSON.parse((await entry.getData(new TextWriter())).replace(/^\uFEFF/, ''))
  } finally {
    await zip.close()
  }
}

/**
 * The flights a pass.json is for, as flights.js reads them, sent at `sent`; [] for none.
 */
export function fromPass(pass: any, sent: Date | string | number): import('./flights.ts').Found[] {
  if (!pass || typeof pass !== 'object' || !pass.boardingPass) return []
  const meant = fromSemantics(pass.semantics ?? {})
  if (meant) return [meant]
  const barcodes = [pass.barcode, ...(Array.isArray(pass.barcodes) ? pass.barcodes : [])].filter((b) => typeof b?.message === 'string')
  for (const { message } of barcodes) {
    const legs = fromBcbp(message, sent)
    if (legs.length) return legs
  }
  return []
}

/**
 * A flight as Apple's semantic tags give it, or null without its airline, number, airports and day.
 */
function fromSemantics(s: any) {
  const from = String(s.departureAirportCode ?? '').toUpperCase()
  const to = String(s.destinationAirportCode ?? '').toUpperCase()
  const departs = local(s.currentDepartureDate ?? s.originalDepartureDate, from)
  if (!s.airlineCode || s.flightNumber == null || !from || !to || !departs) return null
  const seat = [s.seats].flat().find((x) => x?.seatNumber || x?.seatRow)
  return {
    airline: s.airlineCode,
    number: String(s.flightNumber),
    from: { code: from, name: s.departureAirportName },
    to: { code: to, name: s.destinationAirportName },
    departs,
    arrives: local(s.currentArrivalDate ?? s.originalArrivalDate, to),
    reference: s.confirmationNumber,
    seat: seat && (seat.seatNumber ?? `${seat.seatRow}${seat.seatNumber ?? ''}`),
  }
}

/**
 * A time as the clock at the airport gives it: as said where it is said with the airport's own offset, as passes give
 * them, and by the airport's clock where it is said in UTC.
 */
function local(value: unknown, code: string) {
  const text = String(value ?? '')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null
  const tz = airports[code]?.[3]
  if (!/(?:Z|[+-]00:?00)$/.test(text) || !tz) return text.slice(0, 16)
  const w = wallIn(Date.parse(text), tz)
  return w && `${w.slice(0, 4)}-${w.slice(4, 6)}-${w.slice(6, 8)}T${w.slice(9, 11)}:${w.slice(11, 13)}`
}

/**
 * The legs of a boarding pass's barcode (BCBP): "M1MORGAN/ALEX        EABC123 ZRHDOHQR 0096 123Y012A0045 100". Each leg's
 * fields are at fixed places, its day the day of the year, which comes in the year that puts it nearest after the mail
 * was sent; a field of a size the pass gives follows each leg.
 */
export function fromBcbp(message: string, sent: Date | string | number) {
  const m = /^M([1-4])/.exec(message)
  if (!m) return []
  const legs: import('./flights.ts').Found[] = []
  let at = 23
  for (let leg = 0; leg < +m[1]; leg++) {
    const field = message.slice(at, at + 37)
    if (field.length < 37) return []
    const [reference, from, to, airline, number, day, seat] = [field.slice(0, 7), field.slice(7, 10), field.slice(10, 13), field.slice(13, 16), field.slice(16, 21), field.slice(21, 24), field.slice(25, 29)].map((f) => f.trim())
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || !/^\d{1,4}[A-Z]?$/.test(number) || !/^\d{1,3}$/.test(day)) return []
    const size = parseInt(message.slice(at + 35, at + 37), 16)
    if (Number.isNaN(size)) return []
    legs.push({
      airline,
      number: number.replace(/[A-Z]$/, ''),
      from: { code: from },
      to: { code: to },
      departs: dayOfYear(+day, sent),
      reference,
      seat: seat.replace(/^0+/, ''),
    })
    at += 37 + size
  }
  return legs
}

/**
 * The day `n` of the year, '2026-04-03', in the year that puts it from a few days before `sent` on.
 */
function dayOfYear(n: number, sent: Date | string | number) {
  const from = new Date(sent).getTime() - 3 * 86_400_000
  for (let y = new Date(sent).getUTCFullYear() - 1; ; y++) {
    const at = Date.UTC(y, 0, n)
    if (n <= (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 366 : 365) && at >= from) return new Date(at).toISOString().slice(0, 10)
  }
}
