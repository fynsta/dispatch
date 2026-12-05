import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { components } from '../text/contentlines.ts'
import { setLanguage } from '../text/words.ts'
import { counterTo, declineCounterTo, imip, inviteText, readInvite, replyTo } from './invite.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'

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
  'ATTACH;FILENAME=Q3 numbers;FMTTYPE=application/vnd.google-apps.spreadsheet:htt',
  ' ps://docs.google.com/spreadsheets/d/q3numbers/edit',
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
      meeting: null,
      start: '2026-10-22T08:00:00.000Z',
      end: '2026-10-22T09:00:00.000Z',
      allDay: false,
      repeat: null,
      lastEnds: '2026-10-22T09:00:00.000Z',
      cancelled: false,
      organizer: { name: 'Anna Schmidt', address: 'anna@example.com' },
      attendees: [
        { name: '', address: 'me@example.com', status: 'needs-action' },
        { name: 'Schmidt, Anna', address: 'anna@example.com', status: 'accepted' },
      ],
      files: [{ name: 'Q3 numbers', url: 'https://docs.google.com/spreadsheets/d/q3numbers/edit', type: 'application/vnd.google-apps.spreadsheet' }],
    })
  })

  it('takes as its meeting only a link on a known service, not a Join line its sender wrote', () => {
    const joining = (description) => readInvite(GOOGLE.replace(/^DESCRIPTION:.*$/m, `DESCRIPTION:${description}`))?.meeting
    expect(joining('Join: https://login.example-phish.test/teams')).toBeNull()
    expect(joining('Join: https://login.example-phish.test/teams\\nhttps://teams.microsoft.com/l/meetup-join/19%3ax')).toBe('https://teams.microsoft.com/l/meetup-join/19%3ax')
  })

  it('knows a cancellation', () => {
    const invite = readInvite(GOOGLE.replace('METHOD:REQUEST', 'METHOD:CANCEL').replace('STATUS:CONFIRMED', 'STATUS:CANCELLED'))
    expect(invite).toMatchObject({ method: 'CANCEL', cancelled: true })
  })

  it('reads the repeating event, not an occurrence it changes', () => {
    const changed = ['BEGIN:VEVENT', 'UID:abc123@google.com', 'RECURRENCE-ID:20261029T080000Z', 'DTSTART:20261029T090000Z', 'SUMMARY:Moved once', 'END:VEVENT']
    const repeating = GOOGLE.replace('SUMMARY:Q3 budget review', 'SUMMARY:Q3 budget review\r\nRRULE:FREQ=WEEKLY').replace('END:VCALENDAR', crlf(changed) + 'END:VCALENDAR')
    expect(readInvite(repeating)).toMatchObject({ summary: 'Q3 budget review', repeat: 'FREQ=WEEKLY' })
  })

  it('knows when the meeting last ends', () => {
    const every = (rule) => readInvite(GOOGLE.replace('SUMMARY:Q3 budget review', `SUMMARY:Q3 budget review\r\nRRULE:${rule}`))
    expect(every('FREQ=WEEKLY;COUNT=3')).toMatchObject({ lastEnds: '2026-11-05T10:00:00.000Z' })
    expect(every('FREQ=WEEKLY;UNTIL=20261022T080000Z')).toMatchObject({ lastEnds: '2026-10-22T09:00:00.000Z' })
    expect(every('FREQ=WEEKLY').lastEnds).toBeNull()
    expect(readInvite(GOOGLE).lastEnds).toBe('2026-10-22T09:00:00.000Z')
  })

  it('is null for a calendar without an event', () => {
    expect(readInvite(crlf(['BEGIN:VCALENDAR', 'METHOD:PUBLISH', 'END:VCALENDAR']))).toBeNull()
    expect(readInvite('not a calendar')).toBeNull()
  })
})

describe('replyTo', () => {
  const NOW = new Date('2026-10-21T12:00:00Z')

  it('answers with the event, its time and the guest’s answer', () => {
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

  it('answers an invitation to just one occurrence of a repeating event', () => {
    const moved = GOOGLE.replace('UID:abc123@google.com', 'UID:abc123@google.com\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261022T090000')
    expect(readInvite(moved)).toMatchObject({ method: 'REQUEST', summary: 'Q3 budget review' })
    const reply = replyTo(moved, { name: 'Me', address: 'me@example.com' }, 'accepted', NOW)
    expect(reply).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261022T090000\r\n')
    expect(reply).toContain('ATTENDEE;PARTSTAT=ACCEPTED;CN="Me":mailto:me@example.com')
  })

  it('answers one occurrence of a repeating event the calendar holds whole', () => {
    const changed = GOOGLE.replace('SUMMARY:Q3 budget review', 'SUMMARY:Q3 budget review\r\nRRULE:FREQ=WEEKLY').replace(
      'END:VCALENDAR',
      'BEGIN:VEVENT\r\nUID:abc123@google.com\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261029T100000\r\nDTSTART;TZID=Europe/Berlin:20261029T120000\r\nDTEND;TZID=Europe/Berlin:20261029T130000\r\nSUMMARY:Q3 budget review\r\nEND:VEVENT\r\nEND:VCALENDAR',
    )
    const reply = replyTo(changed, { name: 'Me', address: 'me@example.com' }, 'declined', NOW, '2026-10-29T09:00:00.000Z')
    expect(reply).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261029T100000\r\n')
    expect(reply).toContain('DTSTART;TZID=Europe/Berlin:20261029T120000\r\n')
    expect(reply).not.toContain('RRULE:FREQ=WEEKLY')
  })

  it('folds lines longer than 75 octets', () => {
    const long = GOOGLE.replace('SUMMARY:Q3 budget review', `SUMMARY:${'Überlänge '.repeat(12)}`)
    const reply = replyTo(long, { name: '', address: 'me@example.com' }, 'declined', NOW)
    for (const l of reply.split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75)
    expect(readInvite(reply).summary).toBe('Überlänge '.repeat(12).trim())
    expect(reply).toContain('ATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com')
  })

  it('refuses what is not an answer', () => {
    expect(() => replyTo(GOOGLE, { address: 'me@example.com' }, 'maybe')).toThrow()
    expect(() => replyTo('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { address: 'me@example.com' }, 'accepted')).toThrow()
  })
})

describe('imip', () => {
  it('says in its subject and text what a calendar mail is', () => {
    const anna = { name: 'Schmidt, "Anna"', address: 'anna@example.com' }
    const reply = replyTo(GOOGLE, { name: 'Me', address: 'me@example.com' }, 'tentative')
    expect(imip({ method: 'REPLY', ics: reply, to: [anna], summary: 'Q3 budget review', name: 'Me' })).toEqual({
      to: '"Schmidt, \\"Anna\\"" <anna@example.com>',
      subject: 'Tentatively accepted: Q3 budget review',
      text: 'Me has tentatively accepted this invitation.',
      icalEvent: { method: 'REPLY', content: reply },
    })
    expect(imip({ method: 'COUNTER', ics: '', to: [{ name: '', address: 'anna@example.com' }], summary: '', name: 'Me', from: 'me@alias.example', said: 'Friday?' })).toEqual({
      to: 'anna@example.com',
      subject: 'New time proposed: Event',
      text: 'Me proposes another time for an event.\n\nFriday?',
      icalEvent: { method: 'COUNTER', content: '' },
      from: 'me@alias.example',
    })
  })

  it('writes in the language picked', () => {
    setLanguage('de')
    try {
      expect(imip({ method: 'REQUEST', ics: '', to: [], summary: 'Q3 budget review', name: 'Anna' })).toMatchObject({
        subject: 'Einladung: Q3 budget review',
        text: 'Anna lädt dich zu Q3 budget review ein.',
      })
    } finally {
      setLanguage('en')
    }
  })
})

describe('counterTo and declineCounterTo', () => {
  const NOW = new Date('2026-10-21T12:00:00Z')
  const me = { name: 'Me', address: 'me@example.com' }
  const proposed = { start: '2026-10-23T12:00:00.000Z', end: '2026-10-23T13:00:00.000Z' }

  it('proposes another time with the guest’s answer', () => {
    const counter = counterTo(GOOGLE, me, 'tentative', { ...proposed, comment: 'Dentist on Thursday, sorry; Friday?' }, NOW)
    const [calendar] = components(counter)
    expect(calendar.lines.map((l) => l.raw)).toContain('METHOD:COUNTER')
    expect(calendar.children.map((c) => c.name)).toEqual(['VEVENT'])
    expect(calendar.children[0].lines.map((l) => l.raw)).toEqual([
      'ORGANIZER;CN=Anna Schmidt:mailto:anna@example.com',
      'UID:abc123@google.com',
      'LOCATION:Room 4.12\\, Main building',
      'SEQUENCE:2',
      'SUMMARY:Q3 budget review',
      'DTSTAMP:20261021T120000Z',
      'DTSTART:20261023T120000Z',
      'DTEND:20261023T130000Z',
      'ATTENDEE;PARTSTAT=TENTATIVE;CN="Me";X-RESPONSE-COMMENT="Dentist on Thursday, sorry; Friday?":mailto:me@example.com',
      'COMMENT:Dentist on Thursday\\, sorry\\; Friday?',
    ])
    expect(readInvite(counter)).toMatchObject({ method: 'COUNTER', ...proposed, comment: 'Dentist on Thursday, sorry; Friday?', attendees: [{ address: 'me@example.com', status: 'tentative' }] })
  })

  it('reads a proposal as Google Calendar mails one', () => {
    const google = crlf([
      'BEGIN:VCALENDAR',
      'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
      'VERSION:2.0',
      'CALSCALE:GREGORIAN',
      'METHOD:COUNTER',
      'BEGIN:VEVENT',
      'DTSTART:20261102T013000Z',
      'DTEND:20261102T020000Z',
      'DTSTAMP:20261031T133602Z',
      'ORGANIZER;CN=me@example.com:mailto:me@example.com',
      'UID:hsi2vu9agd4rfin4rk4kqit8ls@google.com',
      'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=DECLINED;CN=Ben We',
      ' ber;X-NUM-GUESTS=0;X-RESPONSE-COMMENT=":)":mailto:ben@example.com',
      'SEQUENCE:0',
      'STATUS:CONFIRMED',
      'SUMMARY:Ben x Me',
      'END:VEVENT',
      'END:VCALENDAR',
    ])
    expect(readInvite(google)).toMatchObject({
      method: 'COUNTER',
      start: '2026-11-02T01:30:00.000Z',
      end: '2026-11-02T02:00:00.000Z',
      comment: ':)',
      attendees: [{ name: 'Ben Weber', address: 'ben@example.com', status: 'declined' }],
    })
    expect(readInvite(google.replace('METHOD:COUNTER', 'METHOD:REQUEST')).comment).toBeUndefined()
  })

  it('names the occurrence a proposal is for', () => {
    const one = GOOGLE.replace('UID:abc123@google.com', 'UID:abc123@google.com\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261022T100000')
    const counter = counterTo(one, me, 'declined', proposed, NOW)
    expect(counter).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261022T100000\r\n')
    expect(counter).not.toContain('COMMENT')
    expect(readInvite(counter)).toMatchObject({ occurrence: '2026-10-22T08:00:00.000Z' })
  })

  it('keeps the time to the guest who proposed another', () => {
    const counter = counterTo(GOOGLE, me, 'tentative', proposed, NOW)
    const kept = declineCounterTo(counter, me, { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' }, NOW)
    expect(readInvite(kept)).toMatchObject({
      method: 'DECLINECOUNTER',
      uid: 'abc123@google.com',
      start: '2026-10-22T08:00:00.000Z',
      attendees: [{ address: 'me@example.com', status: 'needs-action' }],
    })
    expect(declineCounterTo(counter, me, null, NOW)).not.toContain('DTSTART')
  })
})

describe('inviteText', () => {
  const part = (contentType, filename, text) => ({ contentType, filename, content: Buffer.from(text) })

  it('takes the calendar part over an attached .ics', () => {
    expect(inviteText([part('application/ics', 'invite.ics', 'attached'), part('text/calendar', undefined, 'inline')])).toBe('inline')
    expect(inviteText([part('application/octet-stream', 'meeting.ics', 'attached')])).toBe('attached')
    expect(inviteText([part('application/pdf', 'a.pdf', '')])).toBeNull()
  })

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

  it('reads one that says no charset', async () => {
    expect(await summaryIn('', Buffer.from(ics))).toBe('Übung für Größe')
    expect(await summaryIn('', Buffer.from(ics, 'latin1'))).toBe('Übung für Größe')
    expect(await summaryIn('utf-8', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ics)]))).toBe('Übung für Größe')
  })
})
