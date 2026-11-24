import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as cache from '../mail/cache.ts'
import { matchesEvent, scope } from '../query.ts'
import { tidied, understood } from './said.ts'
import * as cachePages from '../mail/cachePages.ts'

// A Wednesday at noon in Berlin, where the tests keep this Mac: this week began on Monday the 19th.
const NOW = new Date('2026-10-21T10:00:00Z')
const read = (text) => understood(text, NOW).query

describe('reading what was said', () => {
  it.each([
    // Who
    ['from Anna', 'from:Anna'],
    ['mail from anna', 'from:anna'],
    ['von Anna', 'from:Anna'],
    ['from Anna Schmidt about the budget', 'from:"Anna Schmidt" budget'],
    ['from anna@northwind.com', 'from:anna@northwind.com'],
    ['everything from northwind.com', 'from:northwind.com'],
    ['from @northwind.com', 'from:@northwind.com'],
    ['sent by Ben', 'from:Ben'],
    ['the contract Carla sent', 'contract from:Carla'],
    ["Anna's invoice", 'from:Anna invoice'],
    ['mail to Ben', 'to:Ben'],
    ['mail to ben', 'to:ben'],
    ['invitations to ben', 'invitation to:ben'],
    ['an Ben', 'to:Ben'],
    ['with Anna', 'with:Anna'],
    ['mit Anna', 'with:Anna'],
    ['between Anna and Ben', 'with:Anna with:Ben'],
    ['zwischen Anna und Ben', 'with:Anna with:Ben'],
    ['between me and Ben', 'with:Ben'],
    ['cc Dana', 'cc:Dana'],
    // What is one's own
    ['mail from me', 'in:sent'],
    ['von mir', 'in:sent'],
    ['mails I sent to Ben', 'in:sent to:Ben'],
    ['what I wrote Anna about the offer', 'in:sent to:Anna offer'],
    ["I've sent last week", 'in:sent after:2026-10-12 before:2026-10-19'],
    ['sent to ben', 'in:sent to:ben'],
    ['ich habe an Ben geschickt', 'in:sent to:Ben'],
    ['gesendete Rechnungen', 'in:sent Rechnung'],
    // Nothing in it but what says nothing: searched for as typed.
    ['mail to me', 'mail to me'],
    // Days
    ['today', 'after:2026-10-21 before:2026-10-22'],
    ['heute morgen', 'after:2026-10-21 before:2026-10-22'],
    ['this morning', 'after:2026-10-21 before:2026-10-22'],
    ['yesterday', 'after:2026-10-20 before:2026-10-21'],
    ['gestern abend', 'after:2026-10-20 before:2026-10-21'],
    ['the day before yesterday', 'after:2026-10-19 before:2026-10-20'],
    ['vorgestern', 'after:2026-10-19 before:2026-10-20'],
    ['heute abends', 'after:2026-10-21 before:2026-10-22'],
    ['in den letzten fünf Tagen', 'newer_than:5d'],
    ['tomorrow', 'after:2026-10-22 before:2026-10-23'],
    ['morgen', 'after:2026-10-22 before:2026-10-23'],
    ['übermorgen', 'after:2026-10-23 before:2026-10-24'],
    // Weekdays: alone the last one, today if it is today; last before today, this from today, next after it.
    ['Monday', 'after:2026-10-19 before:2026-10-20'],
    ['on Wednesday', 'after:2026-10-21 before:2026-10-22'],
    ['am Freitag', 'after:2026-10-16 before:2026-10-17'],
    ['last Friday', 'after:2026-10-16 before:2026-10-17'],
    ['last Wednesday', 'after:2026-10-14 before:2026-10-15'],
    ['this Friday', 'after:2026-10-23 before:2026-10-24'],
    ['next Friday', 'after:2026-10-23 before:2026-10-24'],
    ['next Wednesday', 'after:2026-10-28 before:2026-10-29'],
    ['nächsten Montag', 'after:2026-10-26 before:2026-10-27'],
    // Weeks, months, years, from Monday and the first
    ['this week', 'after:2026-10-19 before:2026-10-26'],
    ['diese Woche', 'after:2026-10-19 before:2026-10-26'],
    ['last week', 'after:2026-10-12 before:2026-10-19'],
    ['letzte Woche', 'after:2026-10-12 before:2026-10-19'],
    ['vergangene Woche', 'after:2026-10-12 before:2026-10-19'],
    ['next week', 'after:2026-10-26 before:2026-11-02'],
    ['nächste Woche', 'after:2026-10-26 before:2026-11-02'],
    ['naechste woche', 'after:2026-10-26 before:2026-11-02'],
    ['this month', 'after:2026-10-01 before:2026-11-01'],
    ['last month', 'after:2026-09-01 before:2026-10-01'],
    ['letzten Monat', 'after:2026-09-01 before:2026-10-01'],
    ['next month', 'after:2026-11-01 before:2026-12-01'],
    ['this year', 'after:2026-01-01 before:2027-01-01'],
    ['last year', 'after:2025-01-01 before:2026-01-01'],
    ['letztes Jahr', 'after:2025-01-01 before:2026-01-01'],
    // A span back from now, or ahead of it
    ['the last 3 days', 'newer_than:3d'],
    ['past two weeks', 'newer_than:2w'],
    ['in den letzten 3 Tagen', 'newer_than:3d'],
    ['in the past week', 'newer_than:1w'],
    ['in the past year', 'newer_than:1y'],
    ['the next 3 days', 'after:2026-10-21 before:2026-10-25'],
    ['the next two weeks', 'after:2026-10-21 before:2026-11-05'],
    ['upcoming', 'after:2026-10-21'],
    ['anstehende Termine', 'after:2026-10-21'],
    // Ago: that day, week, month or year
    ['3 days ago', 'after:2026-10-18 before:2026-10-19'],
    ['2 weeks ago', 'after:2026-10-05 before:2026-10-12'],
    ['a month ago', 'after:2026-09-01 before:2026-10-01'],
    ['vor 2 Wochen', 'after:2026-10-05 before:2026-10-12'],
    ['vor einem Jahr', 'after:2025-01-01 before:2026-01-01'],
    ['older than a year', 'older_than:1y'],
    ['more than 6 months ago', 'older_than:6m'],
    ['over 2 years ago', 'older_than:2y'],
    ['älter als 3 Wochen', 'older_than:3w'],
    // Months: the last one begun, but for next; with a year or a day
    ['in March', 'after:2026-03-01 before:2026-04-01'],
    ['im März', 'after:2026-03-01 before:2026-04-01'],
    ['in maerz', 'after:2026-03-01 before:2026-04-01'],
    ['October', 'after:2026-10-01 before:2026-11-01'],
    ['Rechnungen Mai', 'Rechnung after:2026-05-01 before:2026-06-01'],
    ['Rechnungen Okt', 'Rechnung Okt'],
    ['im Okt', 'after:2026-10-01 before:2026-11-01'],
    ['in December', 'after:2025-12-01 before:2026-01-01'],
    ['next December', 'after:2026-12-01 before:2027-01-01'],
    ['last October', 'after:2025-10-01 before:2025-11-01'],
    ['March 2025', 'after:2025-03-01 before:2025-04-01'],
    ['in may', 'after:2026-05-01 before:2026-06-01'],
    ['October 3rd', 'after:2026-10-03 before:2026-10-04'],
    ['3 October 2025', 'after:2025-10-03 before:2025-10-04'],
    ['1. Oktober', 'after:2026-10-01 before:2026-10-02'],
    ['on 24 December', 'after:2025-12-24 before:2025-12-25'],
    ['in 2025', 'after:2025-01-01 before:2026-01-01'],
    ['2024', 'after:2024-01-01 before:2025-01-01'],
    ['on 2026-10-01', 'after:2026-10-01 before:2026-10-02'],
    ['am 1.10.2026', 'after:2026-10-01 before:2026-10-02'],
    // Since, after, before, until
    ['since Monday', 'after:2026-10-19'],
    ['seit Montag', 'after:2026-10-19'],
    ['since March', 'after:2026-03-01'],
    ['since last week', 'after:2026-10-12'],
    ['ab 1. Oktober', 'after:2026-10-01'],
    ['after Monday', 'after:2026-10-20'],
    ['after last week', 'after:2026-10-19'],
    ['nach Ostern', 'nach Ostern'],
    ['before March', 'before:2026-03-01'],
    ['before 1.10.2026', 'before:2026-10-01'],
    ['vor Montag', 'before:2026-10-19'],
    ['until Friday', 'before:2026-10-17'],
    ['bis Ende', 'bis Ende'],
    // Unread, starred, newsletters, attachments
    ['unread', 'is:unread'],
    ['ungelesene', 'is:unread'],
    ["mail I haven't read", 'is:unread'],
    ['nicht gelesen', 'is:unread'],
    ['starred', 'is:starred'],
    ['flagged', 'is:starred'],
    ['wichtige Mails', 'is:starred'],
    ['with a star', 'is:starred'],
    ['newsletters', 'is:bulk'],
    ['mailing lists', 'is:bulk'],
    ['no newsletters', '-is:bulk'],
    ['ohne Newsletter', '-is:bulk'],
    ['without mailing lists', '-is:bulk'],
    ['attachments', 'has:attachment'],
    ['with attachments', 'has:attachment'],
    ['with the PDF', 'has:attachment'],
    ['with photos', 'has:attachment'],
    ['mit Anhang', 'has:attachment'],
    ['mit dem Anhang', 'has:attachment'],
    ['without attachments', '-has:attachment'],
    ['ohne Anhang', '-has:attachment'],
    ['with a task', 'has:task'],
    // Folders
    ['in the inbox', 'in:inbox'],
    ['im Posteingang', 'in:inbox'],
    ['archived', 'in:archive'],
    ['in the trash', 'in:trash'],
    ['im Papierkorb', 'in:trash'],
    ['spam', 'in:spam'],
    ['drafts', 'in:drafts'],
    ['everywhere', 'in:anywhere'],
    ['draft contract', 'draft contract'],
    // Subject
    ['subject budget', 'subject:budget'],
    ['with subject Q3', 'subject:Q3'],
    ['subject: budget review', 'subject:budget review'],
    ['subject "budget review"', 'subject:"budget review"'],
    ['Betreff Rechnung', 'subject:Rechnung'],
    // What isn't read stays: words, plurals as the word they come from, and Dispatch's own terms as typed
    ['invoices', 'invoice'],
    ['receipts', 'receipt'],
    ['companies', 'compan'],
    ['boarding passes', 'boarding pass'],
    ['boxes', 'box'],
    ['Rechnungen', 'Rechnung'],
    ['address status analysis', 'address status analysis'],
    ['how to pay', 'how pay'],
    ['what did Ben say about the budget', 'Ben say budget'],
    ['"quarterly report" from ben', '"quarterly report" from:ben'],
    ['from:anna has:attachment', 'from:anna has:attachment'],
    ['? from:anna after last monday', 'from:anna after:2026-10-20'],
    ['re: budget', 'budget'],
    ['Q3 numbers', 'Q3 number'],
    ['may I ask', 'may ask'],
    ['flights may', 'flight may'],
  ])('%s → %s', (said, query) => {
    expect(read(said)).toBe(query)
  })

  it.each([
    ['invoices from Anna last week with a PDF', 'invoice from:Anna after:2026-10-12 before:2026-10-19 has:attachment'],
    ['unread newsletters from yesterday', 'is:unread is:bulk after:2026-10-20 before:2026-10-21'],
    ['mails I sent to Ben in March', 'in:sent to:Ben after:2026-03-01 before:2026-04-01'],
    ['Rechnungen von Anna seit Montag mit Anhang', 'Rechnung from:Anna after:2026-10-19 has:attachment'],
    ['the contract Carla sent 2 weeks ago', 'contract from:Carla after:2026-10-05 before:2026-10-12'],
    ['meetings with anna next week', 'with:anna after:2026-10-26 before:2026-11-02'],
    ['starred mail older than a year', 'is:starred older_than:1y'],
    ['in den letzten 3 Tagen ungelesen', 'newer_than:3d is:unread'],
    ['Lunch with Anna Schmidt tomorrow', 'Lunch with:"Anna Schmidt" after:2026-10-22 before:2026-10-23'],
    ['mail from acme.com without attachments', 'from:acme.com -has:attachment'],
    ['no newsletters this month', '-is:bulk after:2026-10-01 before:2026-11-01'],
    ['Termine nächste Woche', 'after:2026-10-26 before:2026-11-02'],
    ['flights in may with a pdf', 'flight after:2026-05-01 before:2026-06-01 has:attachment'],
    ['in the inbox from @northwind.com', 'in:inbox from:@northwind.com'],
    ['find all unread mails from Ben in the inbox please', 'is:unread from:Ben in:inbox'],
    ['zeig mir alle ungelesenen Nachrichten von Ben aus dem Posteingang', 'is:unread from:Ben in:inbox'],
    ['Anna lunch Friday', 'Anna lunch after:2026-10-16 before:2026-10-17'],
    // An OR and a minus mean what they do in any search, before words and terms this reading doesn't know.
    ['invoice OR rechnung OR faktura', 'invoice OR rechnung OR faktura'],
    ['from:anna OR from:ben', 'from:anna OR from:ben'],
    ['OR invoice OR OR', 'invoice'],
    ['invoice -draft -label:work', 'invoice -draft -label:work'],
    // A month's name is a person's first name before a surname.
    ['mails from Jan Müller', 'from:"Jan Müller"'],
    ['from April Smith last week', 'from:"April Smith" after:2026-10-12 before:2026-10-19'],
    ['von Mai Müller', 'from:"Mai Müller"'],
    ['mails from May', 'after:2026-05-01 before:2026-06-01'],
    // A date after von, vom or from is the day, not a sender.
    ['Rechnung vom 3.10.2026', 'Rechnung after:2026-10-03 before:2026-10-04'],
    ['von 2026-10-01', 'after:2026-10-01 before:2026-10-02'],
    // A day without its year is the last one that fell on it.
    ['Mails vom 3.3.', 'after:2026-03-03 before:2026-03-04'],
    ['mails am 12.10.', 'after:2026-10-12 before:2026-10-13'],
    ['Rechnung vom 30.11.', 'Rechnung after:2025-11-30 before:2025-12-01'],
    // A month of a year said apart is that month, not the year and a month of this one.
    ['mails last year in march', 'after:2025-03-01 before:2025-04-01'],
    ['Mails letztes Jahr im März', 'after:2025-03-01 before:2025-04-01'],
    // Not, nicht, ohne and except turn who around.
    ['not from anna', '-from:anna'],
    ['nicht von Anna', '-from:Anna'],
    ['mails except from Ben', '-from:Ben'],
    ['unread mails not to Ben', 'is:unread -to:Ben'],
    // German's "aus" is no word to search for, and "letztem" is "last".
    ['Mails von Anna aus 2024', 'from:Anna after:2024-01-01 before:2025-01-01'],
    ['Mails aus dem Archiv', 'in:archive'],
    ['Mails seit letztem Montag', 'after:2026-10-19'],
    // To someone after from someone is still to them.
    ['from anna to bob', 'from:anna to:bob'],
    ['mails from Anna to Ben', 'from:Anna to:Ben'],
  ])('%s → %s', (said, query) => {
    expect(read(said)).toBe(query)
  })

  it('says whether it read more than words', () => {
    expect(understood('from Anna', NOW).read).toBe(true)
    expect(understood('budget plan', NOW).read).toBe(false)
  })

  it('searches for what was typed when nothing is read', () => {
    expect(read('mail')).toBe('mail')
    expect(read('  ? ')).toBe('')
  })
})

describe('what a model writes, in Dispatch’s words', () => {
  it.each([
    ['filename:pdf invoice', 'has:attachment invoice'],
    ['-filename:"report.xlsx"', '-has:attachment'],
    ['has:pdf from:anna', 'has:attachment from:anna'],
    ['has:drive has:document', 'has:attachment'],
    ['category:promotions', 'is:bulk'],
    ['-category:updates -category:forums', '-is:bulk'],
    ['is:important', 'is:starred'],
    ['older:2026/1/1 newer:2025/1/1', 'before:2026/1/1 after:2025/1/1'],
    ['on:2026-10-01', 'after:2026-10-01 before:2026-10-02'],
    ['on:someday', 'on:someday'],
    ['from:anna is:unread', 'from:anna is:unread'],
    // Every alternative keeps its OR, and phrases are not cut at their spaces.
    ['invoice OR rechnung OR faktura', 'invoice OR rechnung OR faktura'],
    ['from:a OR from:b OR from:c', 'from:a OR from:b OR from:c'],
    ['filename:pdf OR filename:doc', 'has:attachment OR has:attachment'],
    ['"a b" "a c" a', '"a b" "a c" a'],
    ['-from:news invoice invoice', '-from:news invoice'],
  ])('%s → %s', (written, query) => {
    expect(tidied(written)).toBe(query)
  })
})

// What a phrase finds, end to end: read as a search, then searched for in the copy of mail on this Mac and in the events.
describe('what a phrase finds', () => {
  const people = {
    me: { name: 'Me', address: 'me@example.com' },
    anna: { name: 'Anna Schmidt', address: 'anna@northwind.com' },
    ben: { name: 'Ben Okafor', address: 'ben@example.com' },
    carla: { name: 'Carla Rossi', address: 'carla@lawfirm.it' },
  }
  let uid = 0
  const message = ({ subject, from = people.anna, to = [people.me], date, seen = true, starred = false, bulk = false, attachment = false, body = '' }) => ({
    uid: ++uid,
    messageId: `<m${uid}@example.com>`,
    parents: [],
    threadId: null,
    from,
    to,
    cc: [],
    bcc: [],
    subject,
    date,
    seen,
    starred,
    draft: false,
    bulk,
    attachment,
    snippet: body,
    body,
  })
  const INBOX = [
    message({ subject: 'Invoice October', date: '2026-10-14T09:00:00Z', attachment: true, seen: false, body: 'Please find the invoice attached.' }),
    message({ subject: 'Rechnung Oktober', from: { name: 'Stadtwerke', address: 'rechnung@stadtwerke.de' }, date: '2026-10-20T07:00:00Z', attachment: true, body: 'Ihre Rechnung als PDF.' }),
    message({ subject: 'Lunch Friday?', from: people.ben, date: '2026-10-21T08:00:00Z', starred: true, body: 'Shall we try the new place?' }),
    message({ subject: 'Weekly digest', from: { name: 'Northwind News', address: 'news@substack.com' }, date: '2026-10-19T06:00:00Z', bulk: true, seen: false, body: 'This week in tech.' }),
    message({ subject: 'Contract draft', from: people.carla, date: '2026-10-07T15:00:00Z', attachment: true, body: 'Here is the draft for your review.' }),
    message({ subject: 'Old receipt', from: { name: 'Shop', address: 'orders@shop.example' }, date: '2025-06-01T10:00:00Z', starred: true, body: 'Thanks for your order.' }),
    message({ subject: 'Your flight to Lisbon', from: { name: 'TAP', address: 'booking@flytap.com' }, date: '2026-05-12T10:00:00Z', attachment: true, body: 'Boarding pass attached.' }),
  ]
  const SENT = [message({ subject: 'Re: Contract', from: people.me, to: [people.carla], date: '2026-03-10T10:00:00Z', body: 'Signed and returned.' })]

  let dir
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'dispatch-said-'))
    cache.open(dir)
    cache.put('a', 'INBOX', INBOX)
    cache.put('a', 'Sent', SENT)
    cache.putBodies('a', 'INBOX', Object.fromEntries(INBOX.map((m) => [m.uid, m.body])))
  })
  afterAll(() => cache.close())

  /** The subjects of the mail a phrase finds, in the folders its in: names or else everywhere. */
  const mailFound = (said) => {
    const { places, text } = scope(read(said))
    const folders = places ? places.map((p) => ({ path: p === 'sent' ? 'Sent' : 'INBOX' })) : [{ path: 'INBOX' }, { path: 'Sent' }]
    return cachePages.search('a', folders, text, NOW)
      .map((m) => m.subject)
      .sort()
  }

  it.each([
    ['invoices from Anna last week', ['Invoice October']],
    ['unread newsletters', ['Weekly digest']],
    ['Rechnungen von gestern mit Anhang', ['Rechnung Oktober']],
    ['mail I sent to Carla in March', ['Re: Contract']],
    ['the contract Carla sent 2 weeks ago', ['Contract draft']],
    ['starred mail older than a year', ['Old receipt']],
    ['flights in may with a pdf', ['Your flight to Lisbon']],
    ['no newsletters this week', ['Lunch Friday?', 'Rechnung Oktober']],
    ['anything with attachments from northwind.com', ['Invoice October']],
    ['what Ben wrote today', ['Lunch Friday?']],
    ['unread mail without attachments', ['Weekly digest']],
    ['mail from me', ['Re: Contract']],
    ['contracts', ['Contract draft', 'Re: Contract']],
    ['Lisbon boarding passes', ['Your flight to Lisbon']],
    ['ungelesene Mails mit Anhang', ['Invoice October']],
    ['starred this week', ['Lunch Friday?']],
  ])('%s finds %j', (said, subjects) => {
    expect(mailFound(said)).toEqual(subjects)
  })

  const at = (local) => new Date(local).toISOString()
  const EVENTS = [
    { summary: 'Lunch with Anna', start: at('2026-10-23T12:00'), location: 'Café Rosa', organizer: people.me, attendees: [people.anna] },
    { summary: 'Sprint planning', start: at('2026-10-26T10:00'), location: 'Room Moon', organizer: people.ben, attendees: [people.me, people.anna] },
    { summary: 'Dentist', start: at('2026-11-05T09:00'), location: 'Dr. Weber, Lindenweg 7', description: 'Bring the insurance card.' },
    { summary: 'Board meeting', start: at('2026-10-14T16:00'), organizer: people.carla, attendees: [people.me] },
    { summary: 'Lisbon', start: '2026-05-12', allDay: true, description: 'Flight TP 571' },
    { summary: 'Steuerberater', start: at('2026-10-22T15:00'), location: 'Kanzlei Müller' },
  ]
  const eventsFound = (said) => EVENTS.filter((e) => matchesEvent(read(said), e, NOW)).map((e) => e.summary)

  it.each([
    ['meetings with Anna next week', ['Sprint planning']],
    ['lunch with anna', ['Lunch with Anna']],
    ['dentist appointment', ['Dentist']],
    ['Termine morgen', ['Steuerberater']],
    ["what's on this week", ['Lunch with Anna', 'Steuerberater']],
    ['events organized by Carla', ['Board meeting']],
    ['flights in may', ['Lisbon']],
    ['Kanzlei Muller', ['Steuerberater']],
    ['upcoming meetings with Ben', ['Sprint planning']],
    ['insurance card', ['Dentist']],
    ['unread from Anna', []],
    ['mail I sent to Carla', []],
    ['with Anna', ['Lunch with Anna', 'Sprint planning']],
    ['last week', ['Board meeting']],
    ['nächsten Monat', ['Dentist']],
    ['in Room Moon', ['Sprint planning']],
  ])('%s finds the events %j', (said, summaries) => {
    expect(eventsFound(said)).toEqual(summaries)
  })
})
