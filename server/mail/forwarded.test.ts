import { describe, expect, it } from 'vitest'
import { forwardInText, quotedHeaderIn, originOf, writtenPerson, shownFirst } from './forwarded.ts'

describe('writtenPerson', () => {
  it('reads a name and address as each app writes them', () => {
    expect(writtenPerson('Anna Becker <Anna@Example.org>')).toEqual({ name: 'Anna Becker', address: 'anna@example.org' })
    expect(writtenPerson('Anna Becker [mailto:anna@example.org]')).toEqual({ name: 'Anna Becker', address: 'anna@example.org' })
    expect(writtenPerson('"Becker, Anna" <anna@example.org>')).toEqual({ name: 'Anna Becker', address: 'anna@example.org' })
    expect(writtenPerson('anna@example.org')).toEqual({ address: 'anna@example.org' })
    expect(writtenPerson('Anna Becker')).toEqual({ name: 'Anna Becker' })
  })
})

describe('quotedHeaderIn', () => {
  it('reads Gmail’s, Outlook’s and Apple Mail’s fields', () => {
    expect(quotedHeaderIn(['---------- Forwarded message ---------', 'From: Anna <anna@example.org>', 'Date: Tue, 28 Oct 2026 at 09:14', 'Subject: Rooms', 'To: Lea <lea@example.org>, "Kim, Ben" <ben@example.org>', 'Cc: Eva Roth <eva@example.org>', '', 'Hi'])).toEqual({
      from: { name: 'Anna', address: 'anna@example.org' },
      date: 'Tue, 28 Oct 2026 at 09:14',
      subject: 'Rooms',
      to: [{ name: 'Lea', address: 'lea@example.org' }, { name: 'Ben Kim', address: 'ben@example.org' }],
      cc: [{ name: 'Eva Roth', address: 'eva@example.org' }],
      end: 5,
    })
    // Outlook leaves "Last, First" unquoted, and parts people with semicolons.
    expect(quotedHeaderIn(['From: Anna <anna@example.org>', 'Sent: Tuesday, 28 October 2026 09:14', 'To: Weber, Clara <clara@example.org>, Tom Berger <tom@example.org>', 'Cc: Roth, Eva <eva@example.org>; Ben Okafor <ben@example.org>'])).toMatchObject({
      to: [{ name: 'Clara Weber', address: 'clara@example.org' }, { name: 'Tom Berger', address: 'tom@example.org' }],
      cc: [{ name: 'Eva Roth', address: 'eva@example.org' }, { name: 'Ben Okafor', address: 'ben@example.org' }],
    })
    expect(quotedHeaderIn(['Von: Anna <anna@example.org>', 'Gesendet: Dienstag, 28. Oktober 2026 09:14', 'An: Lea', 'Betreff: Zimmer'])).toMatchObject({ date: 'Dienstag, 28. Oktober 2026 09:14', subject: 'Zimmer', to: [{ name: 'Lea' }] })
    expect(quotedHeaderIn(['From: Anna [mailto:anna@example.org]', 'Sent: Tuesday, 28 October 2026 09:14', 'To: Weber, Clara [mailto:clara@example.org]; Tom Berger', 'Subject: Rooms'])).toMatchObject({
      to: [{ name: 'Clara Weber', address: 'clara@example.org' }, { name: 'Tom Berger' }],
    })
  })

  it('needs fields, one of them who it was from', () => {
    expect(quotedHeaderIn(['Forwarded message', 'Hi Lea,'])).toBeNull()
    expect(quotedHeaderIn(['Note: bring snacks', 'Time: noon'])).toBeNull()
  })
})

describe('forwardInText', () => {
  it('splits what the forwarder wrote from the mail passed on', () => {
    const text = 'Can you take this one?\n\n---------- Forwarded message ---------\nFrom: Anna <anna@example.org>\nDate: Tue, 28 Oct 2026 at 09:14\nSubject: Rooms\nTo: Lea <lea@example.org>\n\n\nHi Lea,\n\nThe hotel needs the count.\n'
    expect(forwardInText(text)).toEqual({
      note: 'Can you take this one?',
      header: { from: { name: 'Anna', address: 'anna@example.org' }, date: 'Tue, 28 Oct 2026 at 09:14', subject: 'Rooms', to: [{ name: 'Lea', address: 'lea@example.org' }], cc: [] },
      text: 'Hi Lea,\n\nThe hotel needs the count.',
    })
  })

  it('finds Apple Mail’s, and Outlook’s by its subject alone', () => {
    expect(forwardInText('Begin forwarded message:\n\nFrom: Anna <anna@example.org>\nSubject: Rooms\nDate: 28 October 2026\nTo: Lea\n\nHi')).toMatchObject({ note: '', text: 'Hi' })
    const outlook = 'FYI\n\n________________________________\nFrom: Anna <anna@example.org>\nSent: Tuesday, October 28, 2026 9:14 AM\nTo: Lea\nSubject: Rooms\n\nHi'
    expect(forwardInText(outlook, 'FW: Rooms')).toMatchObject({ note: 'FYI', header: { subject: 'Rooms' }, text: 'Hi' })
    expect(forwardInText(outlook, 'Rooms')).toBeNull()
  })

  it('leaves Outlook’s summary of a forwarded meeting as a link', () => {
    const text = 'Microsoft Outlook Web Access: https://outlook.office365.com/owa/example.org/?path=/calendar/item\n\nVon: Dorian Weißmann\nBetreff: Team Weekly\nWann: Donnerstag 11:00-12:00'
    expect(forwardInText(text, 'WG: Team Weekly')).toBeNull()
  })

  it('reads the header under a German "Originalnachricht" rule', () => {
    const text = '-------- Originalnachricht --------\nBetreff: Re: Zimmer\nDatum: 2026-06-16 10:03\nVon: anna@example.org\nAn: lea@example.org\n\nGuten Morgen'
    expect(forwardInText(text, 'Fwd: Re: Zimmer')).toMatchObject({ note: '', header: { subject: 'Re: Zimmer', date: '2026-06-16 10:03' }, text: 'Guten Morgen' })
  })

  it('reads Outlook’s header under a bare rule', () => {
    const text = 'Best,\nJan\n\n----------------------------------------\n\nVon: Jan <jan@example.org>\nGesendet: Dienstag, 30. September 2025 13:27:33 (UTC+01:00) Amsterdam, Berlin,\nBern, Rome, Stockholm, Vienna\nAn: Lea <lea@example.org>\nBetreff: Talent Forge\n\nHi everyone'
    expect(forwardInText(text, 'WG: Talent Forge')).toMatchObject({
      note: 'Best,\nJan',
      header: { date: 'Dienstag, 30. September 2025 13:27:33 (UTC+01:00) Amsterdam, Berlin, Bern, Rome, Stockholm, Vienna', subject: 'Talent Forge', to: [{ address: 'lea@example.org' }] },
      text: 'Hi everyone',
    })
  })

  it('leaves mail that forwards nothing', () => {
    expect(forwardInText('From: the team\nTo: everyone\n\nHello')).toBeNull()
    expect(forwardInText('I forwarded the message to Anna.')).toBeNull()
  })
})

describe('shownFirst and originOf', () => {
  const header = (from) => `---------- Forwarded message ---------\nFrom: ${from}\nDate: Tue, 28 Oct 2026\nTo: Lea <lea@example.org>\n\n`

  it('show what the forwarder wrote, else the mail passed on', () => {
    expect(shownFirst(`FYI\n\n${header('Anna <anna@example.org>')}Hi Lea`)).toBe('FYI')
    expect(shownFirst(`${header('Greta <greta@example.org>')}${header('Billing <billing@example.com>')}Invoice attached.`)).toBe('Invoice attached.')
    expect(originOf(`FYI\n\n${header('Anna <anna@example.org>')}Hi Lea`)).toEqual({ name: 'Anna', address: 'anna@example.org' })
  })

  it('leave other mail as it is', () => {
    expect(shownFirst('Lunch?')).toBe('Lunch?')
    expect(originOf('Lunch?')).toBeNull()
  })
})
