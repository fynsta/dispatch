import { TextWriter, Uint8ArrayReader, ZipReader } from '@zip.js/zip.js'
import { wallIn } from '../calendar/ical.ts'
import { BEFORE } from './bookings.ts'
import { airports } from './itineraries.ts'

/*
 * Finds the flights that boarding passes attached to a message are for. These are Apple Wallet .pkpass files, ZIPs whose
 * pass.json describes the flight. Newer passes name it directly in `semantics` (airline, number, airports, departure and
 * arrival). The others carry a boarding pass barcode, which every airline writes the same way (IATA BCBP, resolution
 * 792), holding the airports, flight, day, booking code and seat. A pass with neither isn't a flight's.
 */

// Limits when reading a message: at most MOST passes, each file at most LARGEST bytes (a pass is a few dozen kB).
const MOST = 8
const LARGEST = 2_000_000

/** The parsed pass.json of each Wallet pass among a message's `attachments`; [] when there are none. */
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
    // Some airlines prefix it with a byte-order mark, which JSON.parse rejects.
    return JSON.parse((await entry.getData(new TextWriter())).replace(/^\uFEFF/, ''))
  } finally {
    await zip.close()
  }
}

/** The flights a pass.json is for, in the form flights.ts reads them, for a message sent at `sent`; [] when none. */
export function fromPass(pass: any, sent: Date | string | number): import('./flights.ts').Found[] {
  if (!pass || typeof pass !== 'object' || !pass.boardingPass) return []
  const tagged = fromSemantics(pass.semantics ?? {})
  if (tagged) return [tagged]
  const barcodes = [pass.barcode, ...(Array.isArray(pass.barcodes) ? pass.barcodes : [])].filter((b) => typeof b?.message === 'string')
  for (const { message } of barcodes) {
    const legs = fromBcbp(message, sent)
    if (legs.length) return legs
  }
  return []
}

/** A flight from Apple's pass `semantics` tags; null unless it has airline, number, airports and a departure day. */
function fromSemantics(semantics: any) {
  const from = String(semantics.departureAirportCode ?? '').toUpperCase()
  const to = String(semantics.destinationAirportCode ?? '').toUpperCase()
  const departs = local(semantics.currentDepartureDate ?? semantics.originalDepartureDate, from)
  if (!semantics.airlineCode || semantics.flightNumber == null || !from || !to || !departs) return null
  const seat = [semantics.seats].flat().find((x) => x?.seatNumber || x?.seatRow)
  return {
    airline: semantics.airlineCode,
    number: String(semantics.flightNumber),
    from: { code: from, name: semantics.departureAirportName },
    to: { code: to, name: semantics.destinationAirportName },
    departs,
    arrives: local(semantics.currentArrivalDate ?? semantics.originalArrivalDate, to),
    reference: semantics.confirmationNumber,
    seat: seat && (seat.seatNumber ?? `${seat.seatRow}${seat.seatNumber ?? ''}`),
  }
}

/**
 * A time on the airport's local clock. A time with the airport's own offset (as passes usually give) is used as written;
 * one in UTC is converted to the airport's zone.
 */
function local(value: unknown, code: string) {
  const text = String(value ?? '')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null
  const zone = airports[code]?.[3]
  if (!/(?:Z|[+-]00:?00)$/.test(text) || !zone) return text.slice(0, 16)
  const wall = wallIn(Date.parse(text), zone)
  return wall && `${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}T${wall.slice(9, 11)}:${wall.slice(11, 13)}`
}

/**
 * The legs of a boarding pass barcode (BCBP), e.g. "M1MORGAN/ALEX        EABC123 ZRHDOHQR 0096 123Y012A0045 100". Each
 * leg's fields sit at fixed offsets. The day is a day of the year, resolved to the year that puts it nearest after the
 * mail was sent. A variable-size field, whose size the leg states, follows each leg.
 */
export function fromBcbp(message: string, sent: Date | string | number) {
  const header = /^M([1-4])/.exec(message)
  if (!header) return []
  const legs: import('./flights.ts').Found[] = []
  let at = 23
  for (let leg = 0; leg < +header[1]; leg++) {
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

/** Day `n` of the year as '2026-04-03', in the first year where it falls no earlier than three days before `sent`. */
function dayOfYear(n: number, sent: Date | string | number) {
  const from = new Date(sent).getTime() - BEFORE
  for (let y = new Date(sent).getUTCFullYear() - 1; ; y++) {
    const at = Date.UTC(y, 0, n)
    if (n <= (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 366 : 365) && at >= from) return new Date(at).toISOString().slice(0, 10)
  }
}
