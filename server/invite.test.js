import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { components } from './ical.js'
import { inviteText, readInvite, replyTo } from './invite.js'

const crlf = (lines) => lines.join('\r\n') + '\r\n'

// As Google Calendar sends one: an IANA zone, which it also defines, and a guest's line folded over two.
const GOOGLE = crlf([
  'BEGIN:VCALENDAR',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Europe/Berlin:20261022T100000',
  'DTEND;TZID=Europe/Berlin:20261022T110000',
  'DTSTAMP:20261021T090000Z',
  'ORGANIZER;CN=Anna Schmidt:mailto:anna@example.com',
  'UID:abc123@google.com',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=',
  ' TRUE;CN=me@example.com;X-NUM-GUESTS=0:mailto:me@example.com',
  'ATTENDEE;PARTSTAT=ACCEPTED;CN="Schmidt, Anna":mailto:Anna@Example.com',
  'DESCRIPTION:Let\'s go through the numbers\\, line by line.\\nBring coffee.',
  'LOCATION:Room 4.12\\, Main building',
  'SEQUENCE:2',
  'STATUS:CONFIRMED',
  'SUMMARY:Q3 budget review',
  'END:VEVENT',
  'END:VCALENDAR',
])

describe('readInvite', () => {
  it('reads what an invitation says', () => {
    expect(readInvite(GOOGLE)).toEqual({
      method: 'REQUEST',
      uid: 'abc123@google.com',
      sequence: 2,
      summary: 'Q3 budget review',
      location: 'Room 4.12, Main building',
      description: "Let's go through the numbers, line by line.\nBring coffee.",
      start: '2026-10-22T08:00:00.000Z',
      end: '2026-10-22T09:00:00.000Z',
      allDay: false,
      repeats: false,
      cancelled: false,
      organizer: { name: 'Anna Schmidt', address: 'anna@example.com' },
      attendees: [
        { name: '', address: 'me@example.com', status: 'needs-action' },
        { name: 'Schmidt, Anna', address: 'anna@example.com', status: 'accepted' },
      ],
    })
  })

  it('knows a cancellation', () => {
    const invite = readInvite(GOOGLE.replace('METHOD:REQUEST', 'METHOD:CANCEL').replace('STATUS:CONFIRMED', 'STATUS:CANCELLED'))
    expect(invite).toMatchObject({ method: 'CANCEL', cancelled: true })
  })

  it('reads the repeating event, not an occurrence it changes', () => {
    const changed = ['BEGIN:VEVENT', 'UID:abc123@google.com', 'RECURRENCE-ID:20261029T080000Z', 'DTSTART:20261029T090000Z', 'SUMMARY:Moved once', 'END:VEVENT']
    const repeating = GOOGLE.replace('SUMMARY:Q3 budget review', 'SUMMARY:Q3 budget review\r\nRRULE:FREQ=WEEKLY').replace('END:VCALENDAR', crlf(changed) + 'END:VCALENDAR')
    expect(readInvite(repeating)).toMatchObject({ summary: 'Q3 budget review', repeats: true })
  })

  it('is null for a calendar without an event', () => {
    expect(readInvite(crlf(['BEGIN:VCALENDAR', 'METHOD:PUBLISH', 'END:VCALENDAR']))).toBeNull()
    expect(readInvite('not a calendar')).toBeNull()
  })
})

describe('replyTo', () => {
  const NOW = new Date('2026-10-21T12:00:00Z')

  it('answers with the event, its time and zone, and the guest’s answer', () => {
    const reply = replyTo(GOOGLE, { name: 'Me', address: 'me@example.com' }, 'accepted', NOW)
    const [calendar] = components(reply)
    expect(calendar.lines.map((l) => l.raw)).toEqual(['PRODID:-//Dispatch//Dispatch//EN', 'VERSION:2.0', 'METHOD:REPLY'])
    expect(calendar.children.map((c) => c.name)).toEqual(['VTIMEZONE', 'VEVENT'])
    const event = calendar.children[1]
    expect(event.lines.map((l) => l.raw)).toEqual([
      'DTSTART;TZID=Europe/Berlin:20261022T100000',
      'DTEND;TZID=Europe/Berlin:20261022T110000',
      'ORGANIZER;CN=Anna Schmidt:mailto:anna@example.com',
      'UID:abc123@google.com',
      'SEQUENCE:2',
      'SUMMARY:Q3 budget review',
      'DTSTAMP:20261021T120000Z',
      'ATTENDEE;PARTSTAT=ACCEPTED;CN="Me":mailto:me@example.com',
    ])
    expect(readInvite(reply)).toMatchObject({ method: 'REPLY', start: '2026-10-22T08:00:00.000Z' })
  })

  it('answers an invitation to just one occurrence of a repeating event, naming the occurrence', () => {
    // A single occurrence moved comes without the repeating event, only the one it changes.
    const moved = GOOGLE.replace('UID:abc123@google.com', 'UID:abc123@google.com\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261022T090000')
    expect(readInvite(moved)).toMatchObject({ method: 'REQUEST', summary: 'Q3 budget review' })
    const reply = replyTo(moved, { name: 'Me', address: 'me@example.com' }, 'accepted', NOW)
    expect(reply).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261022T090000\r\n')
    expect(reply).toContain('ATTENDEE;PARTSTAT=ACCEPTED;CN="Me":mailto:me@example.com')
  })

  it('folds lines longer than 75 octets', () => {
    const long = GOOGLE.replace('SUMMARY:Q3 budget review', `SUMMARY:${'Überlänge '.repeat(12)}`)
    const reply = replyTo(long, { name: '', address: 'me@example.com' }, 'declined', NOW)
    for (const l of reply.split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75)
    expect(readInvite(reply).summary).toBe('Überlänge '.repeat(12).trim())
    expect(reply).toContain('ATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com')
  })

  it('refuses what is not an answer, or a calendar without an event', () => {
    expect(() => replyTo(GOOGLE, { address: 'me@example.com' }, 'maybe')).toThrow()
    expect(() => replyTo('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { address: 'me@example.com' }, 'accepted')).toThrow()
  })
})

describe('inviteText', () => {
  const part = (contentType, filename, text) => ({ contentType, filename, content: Buffer.from(text) })

  it('takes the calendar part over an attached .ics, and an attached one when that is all', () => {
    expect(inviteText([part('application/ics', 'invite.ics', 'attached'), part('text/calendar', undefined, 'inline')])).toBe('inline')
    expect(inviteText([part('application/octet-stream', 'meeting.ics', 'attached')])).toBe('attached')
    expect(inviteText([part('application/pdf', 'a.pdf', '')])).toBeNull()
  })

  // A message with one calendar part, in the charset and transfer encoding given, as mailparser reads it.
  const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261101T100000Z\r\nSUMMARY:Übung für Größe\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
  const summaryIn = async (charset, body, encoding = '8bit') => {
    const head = `From: a@example.com\r\nTo: b@example.com\r\nSubject: x\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nhi\r\n--b\r\nContent-Type: text/calendar; charset=${charset}; method=REQUEST\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n`
    const parsed = await simpleParser(Buffer.concat([Buffer.from(head), body, Buffer.from('\r\n--b--\r\n')]))
    return readInvite(inviteText(parsed.attachments)).summary
  }

  it('reads the calendar part in the charset it says it has', async () => {
    expect(await summaryIn('utf-8', Buffer.from(ics))).toBe('Übung für Größe')
    expect(await summaryIn('iso-8859-1', Buffer.from(ics, 'latin1'))).toBe('Übung für Größe')
    const quoted = Buffer.from(ics.replace(/Ü/g, '=DC').replace(/ü/g, '=FC').replace(/ö/g, '=F6').replace(/ß/g, '=DF'))
    expect(await summaryIn('windows-1252', quoted, 'quoted-printable')).toBe('Übung für Größe')
  })

  it('reads one that says no charset, as UTF-8, or as Windows-1252 where it is not UTF-8, and one with a byte order mark', async () => {
    expect(await summaryIn('', Buffer.from(ics))).toBe('Übung für Größe')
    expect(await summaryIn('', Buffer.from(ics, 'latin1'))).toBe('Übung für Größe')
    expect(await summaryIn('utf-8', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ics)]))).toBe('Übung für Größe')
  })
})
