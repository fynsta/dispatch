import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import { describe, expect, it } from 'vitest'
import { flightsOf } from './flights.ts'
import { fromBcbp, fromPass, passesOf } from './passes.ts'

async function pkpass(pass) {
  const zip = new ZipWriter(new BlobWriter('application/vnd.apple.pkpass'))
  await zip.add('pass.json', new TextReader(JSON.stringify(pass)))
  await zip.add('manifest.json', new TextReader('{}'))
  return Buffer.from(await (await zip.close()).arrayBuffer())
}

// A boarding pass's barcode as SWISS writes it: one leg, ZRH to LHR on LX 282, day 95 of the year, seat 12A.
const BCBP = 'M1MORGAN/ALEX         EMWB4TD ZRHLHRLX 0282 095Y012A0045 100'
const SENT = '2026-04-03T06:00:00Z'

describe('passesOf', () => {
  it('reads the pass.json of the Wallet passes attached, by type or name, and nothing else', async () => {
    const pass = { boardingPass: { transitType: 'PKTransitTypeAir' }, barcode: { message: BCBP } }
    const found = await passesOf([
      { filename: 'boardingpass.pkpass', contentType: 'application/octet-stream', content: await pkpass(pass) },
      { filename: 'pass', contentType: 'application/vnd.apple.pkpass', content: await pkpass(pass) },
      { filename: 'notes.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') },
      { filename: 'broken.pkpass', contentType: 'application/vnd.apple.pkpass', content: Buffer.from('not a zip') },
    ])
    expect(found).toEqual([pass, pass])
  })
})

describe('fromBcbp', () => {
  it('reads each leg of a barcode, its day in the year after the mail', () => {
    expect(fromBcbp(BCBP, SENT)).toEqual([{ airline: 'LX', number: '0282', from: { code: 'ZRH' }, to: { code: 'LHR' }, departs: '2026-04-05', reference: 'MWB4TD', seat: '12A' }])
    // Sent in late December, day 3 is the next January's.
    expect(fromBcbp(BCBP.replace('095Y', '003Y'), '2026-12-30T10:00:00Z')[0].departs).toBe('2027-01-03')
    const two = 'M2MORGAN/ALEX         EMWB4TD ZRHDOHQR 0124 095Y012A0045 100MWB4TD DOHMNLQR 0932 096Y030C0046 100'
    expect(fromBcbp(two, SENT).map((l) => `${l.airline}${l.number} ${l.from.code}-${l.to.code} ${l.departs}`)).toEqual(['QR0124 ZRH-DOH 2026-04-05', 'QR0932 DOH-MNL 2026-04-06'])
  })

  it('reads nothing from a barcode that is no boarding pass', () => {
    expect(fromBcbp('https://example.com/ticket/123', SENT)).toEqual([])
    expect(fromBcbp('M1MORGAN/ALEX', SENT)).toEqual([])
  })
})

describe('fromPass', () => {
  it("takes Apple's semantic tags over the barcode, at the airports' clocks", () => {
    const pass = {
      boardingPass: { transitType: 'PKTransitTypeAir' },
      barcodes: [{ message: BCBP }],
      semantics: {
        airlineCode: 'LX',
        flightNumber: 282,
        departureAirportCode: 'ZRH',
        destinationAirportCode: 'LHR',
        // In UTC, which is 10:40 in Zürich and 11:25 in London.
        currentDepartureDate: '2026-04-05T08:40:00Z',
        currentArrivalDate: '2026-04-05T10:25:00Z',
        confirmationNumber: 'MWB4TD',
        seats: [{ seatNumber: '12A' }],
      },
    }
    expect(fromPass(pass, SENT)).toEqual([{ airline: 'LX', number: '282', from: { code: 'ZRH', name: undefined }, to: { code: 'LHR', name: undefined }, departs: '2026-04-05T10:40', arrives: '2026-04-05T11:25', reference: 'MWB4TD', seat: '12A' }])
  })

  it('reads no flight from a pass that is no boarding pass', () => {
    expect(fromPass({ eventTicket: {}, barcode: { message: BCBP } }, SENT)).toEqual([])
  })
})

describe('flightsOf, with a pass', () => {
  it("shows the pass's flight, with its time from the mail's text where the barcode gives its day alone", () => {
    const pass = { boardingPass: { transitType: 'PKTransitTypeAir' }, barcode: { message: BCBP } }
    expect(flightsOf({ text: 'Your boarding pass is attached.', date: SENT, passes: [pass] })).toEqual([
      { airline: 'LX', number: '282', name: 'Swiss International Air Lines', from: { code: 'ZRH', city: 'Zurich' }, to: { code: 'LHR', city: 'London' }, departs: '2026-04-05', reference: 'MWB4TD', seat: '12A' },
    ])
    const text = 'LX 282\nZRH\nLHR\n05 Apr 2026\n10:40\n11:25'
    expect(flightsOf({ text, date: SENT, passes: [pass] })[0]).toMatchObject({ departs: '2026-04-05T10:40', arrives: '2026-04-05T11:25', seat: '12A' })
  })
})
