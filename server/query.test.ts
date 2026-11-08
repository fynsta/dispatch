import { describe, expect, it } from 'vitest'
import { bytes, clauses, criteria, day, forGmail, matches, matchesEvent, scope, serversOnly, tokens, withGroups, withTasks } from './query.ts'

const NOW = new Date('2026-10-21T10:00:00Z')

describe('tokens', () => {
  it('splits words, phrases and terms, each perhaps negated', () => {
    expect(tokens('budget from:anna "next week" -is:unread subject:"Q3 plan"')).toEqual([
      { negated: false, key: null, value: 'budget', raw: 'budget' },
      { negated: false, key: 'from', value: 'anna', raw: 'from:anna' },
      { negated: false, key: null, value: 'next week', raw: '"next week"' },
      { negated: true, key: 'is', value: 'unread', raw: '-is:unread' },
      { negated: false, key: 'subject', value: 'Q3 plan', raw: 'subject:"Q3 plan"' },
    ])
  })

  it('reads a phrase left open to the end', () => {
    expect(tokens('"left open')).toEqual([{ negated: false, key: null, value: 'left open', raw: '"left open' }])
  })
})

describe('clauses', () => {
  it('groups the terms OR joins, beside the others, without in:', () => {
    const raw = (text) => clauses(text).map((group) => group.map((t) => t.raw))
    expect(raw('a b OR c OR -d in:sent e')).toEqual([['a'], ['b', 'c', '-d'], ['e']])
    expect(raw('OR a OR')).toEqual([['OR'], ['a']])
  })
})

describe('scope', () => {
  it('takes in: out of the query, as roles where it names one', () => {
    expect(scope('invoice in:sent in:Done -in:spam')).toEqual({ places: ['sent', 'archive'], without: ['spam'], text: 'invoice' })
  })

  it('keeps a folder name it does not know as it is', () => {
    expect(scope('in:Receipts').places).toEqual(['Receipts'])
  })

  it('names no places without in:', () => {
    expect(scope('from:anna')).toEqual({ places: null, without: [], text: 'from:anna' })
  })
})

describe('withGroups', () => {
  const board = { name: 'Board', members: [{ address: 'anna@example.com' }, { address: 'ben@example.com' }] }
  const club = { name: 'Book club', members: [{ address: 'mara@example.com' }] }

  it('finds mail from, to or with any member of a contact group named in from:, to:, cc:, bcc: or with:', () => {
    expect(withGroups('from:board lunch', [board])).toBe('from:anna@example.com OR from:ben@example.com lunch')
    expect(withGroups('with:"Book club"', [board, club])).toBe('with:mara@example.com')
    expect(clauses(withGroups('from:Board lunch', [board])).map((g) => g.map((t) => t.raw))).toEqual([['from:anna@example.com', 'from:ben@example.com'], ['lunch']])
  })

  it('leaves out every member with a leading -', () => {
    expect(withGroups('-from:Board', [board])).toBe('-from:anna@example.com -from:ben@example.com')
  })

  it('leaves addresses, names no group has, and other terms as they are', () => {
    expect(withGroups('from:board@example.com subject:Board from:Nobody', [board])).toBe('from:board@example.com subject:Board from:Nobody')
    expect(withGroups('from:Board', [])).toBe('from:Board')
    // A group of no one yet stands for nobody.
    expect(withGroups('from:Hiking', [{ name: 'Hiking', members: [] }])).toBe('from:Hiking')
  })
})

describe('day', () => {
  it('reads ISO, slashed and German dates as the start of that day', () => {
    expect(day('2026-10-01')).toEqual(new Date(2026, 9, 1))
    expect(day('2026/10/01')).toEqual(new Date(2026, 9, 1))
    expect(day('1.10.2026')).toEqual(new Date(2026, 9, 1))
    expect(day('1.10.26')).toEqual(new Date(2026, 9, 1))
  })

  it('refuses days that do not exist', () => {
    expect(day('2026-02-30')).toBeNull()
    expect(day('yesterday')).toBeNull()
  })
})

describe('criteria', () => {
  it('searches all mail for an empty query', () => {
    expect(criteria('')).toEqual({ all: true })
    expect(criteria('in:sent')).toEqual({ all: true })
  })

  it('looks for each word anywhere, all of them, or for the words as typed', () => {
    expect(criteria('quarterly budget')).toEqual({ or: [{ text: 'quarterly', or: [{ text: 'budget' }] }, { text: 'quarterly budget' }] })
    expect(criteria('budget')).toEqual({ text: 'budget' })
  })

  it('keeps phrases, negated words and terms out of the words typed together', () => {
    expect(criteria('"exact words" plan')).toEqual({ text: 'exact words', or: [{ text: 'plan' }] })
    expect(criteria('done with -this from:anna')).toEqual({
      not: { not: { or: [{ text: 'done', or: [{ text: 'with' }] }, { text: 'done with' }] } },
      or: [{ not: { text: 'this' }, or: [{ from: 'anna' }] }],
    })
  })

  it('turns terms into IMAP keys', () => {
    expect(criteria('from:anna subject:"Q3 plan"')).toEqual({ from: 'anna', or: [{ subject: 'Q3 plan' }] })
    expect(criteria('is:unread')).toEqual({ seen: false })
    expect(criteria('is:starred')).toEqual({ flagged: true })
    expect(criteria('has:attachment')).toEqual({ header: { 'content-type': 'multipart/mixed' } })
    // IMAP has no key for an attachment's name, which is in the headers of its part, in the message's text.
    expect(criteria('filename:pdf')).toEqual({ header: { 'content-type': 'multipart/mixed' }, or: [{ text: 'pdf' }] })
  })

  it('counts Cc and Bcc as whom a message is to, as Gmail does', () => {
    const to = { or: [{ to: 'ben' }, { cc: 'ben' }, { bcc: 'ben' }] }
    expect(criteria('to:ben')).toEqual(to)
    // An OR beside another term goes in twice turned round, which leaves room for the next.
    expect(criteria('to:ben invoice')).toEqual({ not: { not: to }, or: [{ text: 'invoice' }] })
  })

  it('finds mail with someone: from, to or copied to them', () => {
    expect(criteria('with:anna')).toEqual({ or: [{ from: 'anna' }, { to: 'anna' }, { cc: 'anna' }] })
  })

  // ImapFlow writes a Date's day in UTC, so each day is given as midnight UTC: local midnight (Europe/Berlin in tests)
  // would be asked for as the day before.
  it('reads dates and ages, as the days IMAP names', () => {
    expect(criteria('before:2026-10-01')).toEqual({ before: new Date('2026-10-01T00:00:00Z') })
    expect(criteria('after:1.10.2026')).toEqual({ since: new Date('2026-10-01T00:00:00Z') })
    expect(criteria('older_than:2w', NOW)).toEqual({ before: new Date('2026-10-07T00:00:00Z') })
    expect(criteria('newer_than:3d', NOW)).toEqual({ since: new Date('2026-10-18T00:00:00Z') })
  })

  it('turns a term round with a leading minus', () => {
    expect(criteria('-from:noreply -is:unread')).toEqual({ not: { from: 'noreply' }, or: [{ not: { seen: false } }] })
  })

  it('finds either of the terms OR joins, as Gmail does', () => {
    expect(criteria('from:lena OR from:jonas')).toEqual({ or: [{ from: 'lena' }, { from: 'jonas' }] })
    expect(criteria('budget from:lena OR -is:read OR q3')).toEqual({ text: 'budget', or: [{ or: [{ from: 'lena' }, { not: { seen: true } }, { text: 'q3' }] }] })
    // Joined by OR, words are not also looked for as typed together; or in small letters, and an OR with nothing on a side, is a word.
    expect(criteria('budget OR plan')).toEqual({ or: [{ text: 'budget' }, { text: 'plan' }] })
    expect(criteria('budget or plan')).toEqual({ or: [{ text: 'budget', or: [{ text: 'or', or: [{ text: 'plan' }] }] }, { text: 'budget or plan' }] })
    expect(criteria('OR budget OR')).toEqual({ or: [{ text: 'OR', or: [{ text: 'budget' }] }, { text: 'OR budget' }] })
  })

  it('reads me as the account’s own addresses, not as the letters “me”', () => {
    const own = ['me@example.com', 'sales@example.com']
    expect(criteria('from:me', NOW, own)).toEqual({ or: [{ from: 'me@example.com' }, { from: 'sales@example.com' }] })
    expect(criteria('cc:me', NOW, ['me@example.com'])).toEqual({ cc: 'me@example.com' })
    expect(criteria('to:me', NOW, ['me@example.com'])).toEqual({ or: [{ to: 'me@example.com' }, { cc: 'me@example.com' }, { bcc: 'me@example.com' }] })
  })

  it('reads sizes, lists, deliveries and, where the host has no labels, keywords', () => {
    expect(criteria('larger:5M')).toEqual({ larger: 5 * 1024 * 1024 })
    expect(criteria('size:100K')).toEqual({ larger: 100 * 1024 })
    expect(criteria('smaller:2000')).toEqual({ smaller: 2000 })
    expect(criteria('list:news.example.com')).toEqual({ header: { 'list-id': 'news.example.com' } })
    expect(criteria('deliveredto:me@example.com')).toEqual({ header: { 'delivered-to': 'me@example.com' } })
    expect(criteria('label:work')).toEqual({ keyword: 'work' })
    expect(bytes('1.5m')).toBe(1.5 * 1024 * 1024)
    expect(bytes('big')).toBeNull()
  })

  it('searches for what is not a term as text', () => {
    expect(criteria('larger:huge')).toEqual({ text: 'larger:huge' })
    expect(criteria('before:someday')).toEqual({ text: 'before:someday' })
    expect(criteria('-has:rocket')).toEqual({ not: { text: 'has:rocket' } })
  })
})

describe('serversOnly', () => {
  it('names the operators the copy on this Mac cannot answer', () => {
    for (const q of ['larger:5M', 'smaller:1M', 'category:promotions', 'is:important', 'has:drive', 'list:news', 'deliveredto:me', 'budget -is:snoozed']) expect(serversOnly(q)).toBe(true)
    for (const q of ['budget', 'from:me', 'is:unread', 'has:attachment', 'filename:pdf', 'http://example.com', 'subject:"re: lunch"']) expect(serversOnly(q)).toBe(false)
    // Labels are Gmail's, which the copy keeps; elsewhere the server's keywords.
    expect(serversOnly('label:work', { labels: true })).toBe(false)
    expect(serversOnly('label:work')).toBe(true)
  })
})

describe('forGmail', () => {
  it('says with: as Gmail does, with braces for one of several', () => {
    expect(forGmail('with:anna@acme.de has:attachment')).toBe('{from:anna@acme.de to:anna@acme.de cc:anna@acme.de} has:attachment')
    expect(forGmail('budget -with:ben')).toBe('budget -{from:ben to:ben cc:ben}')
    expect(forGmail('withdrawal from:anna')).toBe('withdrawal from:anna')
  })

  it('says is:bulk as the categories Gmail sorts such mail into', () => {
    expect(forGmail('is:bulk -from:github')).toBe('{category:promotions category:updates category:forums} -from:github')
    expect(forGmail('-is:bulk')).toBe('-{category:promotions category:updates category:forums}')
  })

  it('names a label as Gmail does, which finds nothing by its name in quotes', () => {
    expect(forGmail('label:"[Clients] Äpfel/Kind ✓" budget')).toBe('label:[clients]-äpfel-kind-✓ budget')
    expect(forGmail('-label:Work/2026')).toBe('-label:work-2026')
    expect(forGmail('mislabel:x')).toBe('mislabel:x')
  })
})

describe('is:bulk on the server', () => {
  it('looks for the headers of mail sent to many', () => {
    expect(criteria('is:bulk')).toEqual({ or: [{ header: { 'list-id': true } }, { header: { 'list-unsubscribe': true } }] })
  })
})

describe('matches', () => {
  const now = new Date('2026-10-21T12:00:00Z')
  const message = {
    from: { name: 'Anna Schmidt', address: 'anna@northwind.example' },
    to: [{ name: 'Me', address: 'me@example.com' }],
    cc: [{ name: 'Ben', address: 'ben@example.com' }],
    subject: 'Lunch on Friday?',
    snippet: 'There’s a new café near the Römer.',
    date: '2026-10-20T09:00:00.000Z',
    seen: false,
    starred: false,
    bulk: false,
    attachment: true,
  }
  const finds = (query) => matches(query, message, now)

  it('folds letters as the copy does: ß as ss, ae and ue for ä and ü', () => {
    const big = { ...message, subject: 'Die Größe der Straße', from: { name: 'Jürgen Müller', address: 'jm@example.de' } }
    for (const query of ['grosse', '"der strasse"', 'subject:STRASSE', 'from:jurgen', 'from:juergen', 'mueller', 'from:müller']) expect(matches(query, big, now), query).toBe(true)
    expect(matches('from:miller', big, now)).toBe(false)
  })

  it('finds a bare word as the start of a longer one, as the copy does, and not inside it', () => {
    expect(finds('lun')).toBe(true)
    expect(finds('unch')).toBe(false)
    expect(finds('+++')).toBe(false)
  })

  it('reads me in from:, to:, cc:, bcc: and with: as the account’s own addresses, and literally without them', () => {
    const own = ['me@example.com', 'fynn@alias.example']
    const to = (address) => ({ ...message, to: [{ name: '', address }], cc: [] })
    expect(matches('to:me', message, now, own)).toBe(true)
    expect(matches('to:me', to('FYNN@alias.example'), now, own)).toBe(true)
    // Not anyone with "me" in their address.
    expect(matches('to:me', to('james@example.org'), now, own)).toBe(false)
    expect(matches('from:me', message, now, own)).toBe(false)
    expect(matches('from:me', { ...message, from: { name: 'Me', address: 'me@example.com' } }, now, own)).toBe(true)
    expect(matches('cc:me', message, now, own)).toBe(false)
    expect(matches('with:me', message, now, own)).toBe(true)
    expect(matches('-to:me', to('james@example.org'), now, own)).toBe(true)
    expect(matches('to:me', to('james@example.org'), now)).toBe(true)
  })

  it('reads people, the subject, flags, files and dates', () => {
    expect(finds('from:northwind.example')).toBe(true)
    expect(finds('from:ben')).toBe(false)
    expect(finds('to:ben cc:ben with:anna')).toBe(true)
    expect(finds('subject:friday is:unread has:attachment')).toBe(true)
    expect(finds('is:starred')).toBe(false)
    expect(finds('is:bulk')).toBe(false)
    expect(finds('newer_than:3d after:2026-10-01')).toBe(true)
    expect(finds('older_than:3d')).toBe(false)
  })

  it('reads Gmail’s labels as the copy does, and the names of the files known', () => {
    const labelled = { ...message, labels: ['Newsletters', 'Work/Q4 plans'], files: [{ name: 'Report.pdf', size: 10, type: 'application/pdf' }] }
    expect(matches('label:newsletters', labelled, now)).toBe(true)
    expect(matches('label:work-q4-plans', labelled, now)).toBe(true)
    expect(matches('label:invoices', labelled, now)).toBe(false)
    expect(matches('-label:newsletters', labelled, now)).toBe(false)
    expect(matches('label:newsletters', message, now)).toBe(false)
    expect(matches('filename:pdf', labelled, now)).toBe(true)
    expect(matches('filename:docx', labelled, now)).toBe(false)
  })

  it('finds words in what the message shows, without accents', () => {
    expect(finds('cafe romer')).toBe(true)
    expect(finds('"new café"')).toBe(true)
    expect(finds('dinner')).toBe(false)
    // A phrase's words together, in order, as the copy on this Mac finds them.
    expect(finds('"café new"')).toBe(false)
    expect(finds('"a new"')).toBe(true)
    expect(finds('-"cafe near"')).toBe(false)
    expect(finds('"lunch friday"')).toBe(false)
  })

  it('turns terms around with -, and takes either of those OR joins', () => {
    expect(finds('-from:anna')).toBe(false)
    expect(finds('-is:bulk')).toBe(true)
    expect(finds('from:ben OR from:anna')).toBe(true)
    expect(finds('from:ben OR is:starred')).toBe(false)
    expect(finds('')).toBe(true)
  })
})

describe('has:task', () => {
  const ids = ['<q4@acme.de>', '<lunch@ben.de>']

  it('finds the mail open tasks came from, by Message-ID, with the rest of the query', () => {
    expect(withTasks('has:task from:anna', ids)).toBe('rfc822msgid:q4@acme.de OR rfc822msgid:lunch@ben.de from:anna')
    expect(clauses(withTasks('has:task from:anna', ids)).map((g) => g.map((t) => t.value))).toEqual([['q4@acme.de', 'lunch@ben.de'], ['anna']])
    expect(matches(withTasks('has:task', ids), { messageId: '<lunch@ben.de>' })).toBe(true)
    expect(matches(withTasks('has:task', ids), { messageId: '<other@ben.de>' })).toBe(false)
  })

  it('leaves them out turned around, and finds nothing while no task came from mail', () => {
    expect(withTasks('-has:task is:unread', ids)).toBe('-rfc822msgid:q4@acme.de -rfc822msgid:lunch@ben.de is:unread')
    expect(matches(withTasks('-has:task', ids), { messageId: '<q4@acme.de>' })).toBe(false)
    expect(matches(withTasks('-has:task', ids), { messageId: '<other@ben.de>' })).toBe(true)
    expect(matches(withTasks('has:task', []), { messageId: '<q4@acme.de>' })).toBe(false)
  })

  it('keeps them out beside an OR as one term', () => {
    const anna = { address: 'anna@example.com' }
    for (const query of ['-has:task OR from:anna', 'from:anna OR -has:task']) {
      expect(matches(withTasks(query, ids), { messageId: '<q4@acme.de>', from: anna })).toBe(true)
      expect(matches(withTasks(query, ids), { messageId: '<lunch@ben.de>', from: anna })).toBe(true)
      expect(matches(withTasks(query, ids), { messageId: '<q4@acme.de>', from: { address: 'ben@example.com' } })).toBe(false)
      expect(matches(withTasks(query, ids), { messageId: '<other@ben.de>', from: { address: 'ben@example.com' } })).toBe(true)
    }
    expect(scope(withTasks('-has:task OR from:anna in:sent', ids)).places).toEqual(['sent'])
  })

  it('leaves alone a query without it, and words that only start so', () => {
    expect(withTasks('has:attachment has:tasklist', ids)).toBe('has:attachment has:tasklist')
  })
})

describe('matchesEvent', () => {
  const at = (local) => new Date(local).toISOString()
  // A week of events around Wednesday 21 October, as calendars.js reads them.
  const EVENTS = {
    standup: { summary: 'Daily standup', start: at('2026-10-21T09:30'), organizer: { name: 'Ben Okafor', address: 'ben@example.com' }, attendees: [{ name: 'Me', address: 'me@example.com' }, { name: 'Anna Schmidt', address: 'anna@northwind.com' }] },
    review: { summary: 'Q3 review', start: at('2026-10-22T14:00'), location: 'Room Moon', description: 'Bring the quarterly numbers.\nJoin: https://meet.example.com/q3', organizer: { name: 'Anna Schmidt', address: 'anna@northwind.com' }, attendees: [{ name: 'Carla', address: 'carla@lawfirm.it' }] },
    holiday: { summary: 'Herbstferien', start: '2026-10-26', allDay: true },
    cafe: { summary: 'Kaffee mit Jörg', start: at('2026-10-19T15:00'), location: 'Café Größenwahn' },
    party: { summary: 'Leaving party', start: at('2026-09-30T18:00'), description: 'For Dana, who moves to Lisbon.', attendees: [{ name: '', address: 'dana@example.com' }] },
  }
  const found = (query) =>
    Object.entries(EVENTS)
      .filter(([, e]) => matchesEvent(query, e, NOW))
      .map(([name]) => name)

  it.each([
    // Words: each, in the title, place, notes or people, also as the start of a longer word, without accents
    ['standup', ['standup']],
    ['stand', ['standup']],
    ['review moon', ['review']],
    ['quarterly', ['review']],
    ['meet.example.com', ['review']],
    ['joerg', ['cafe']],
    ['jorg', ['cafe']],
    ['grossenwahn', ['cafe']],
    ['größenwahn', ['cafe']],
    ['groß', ['cafe']],
    ['kaffee', ['cafe']],
    ['lisbon', ['party']],
    ['dana', ['party']],
    ['anna', ['standup', 'review']],
    ['northwind', ['standup', 'review']],
    ['"quarterly numbers"', ['review']],
    ['"numbers quarterly"', []],
    ['"room moon"', ['review']],
    ['nothing here', []],
    // Who
    ['from:ben', ['standup']],
    ['from:anna', ['review']],
    ['from:anna@northwind.com', ['review']],
    ['to:anna', ['standup']],
    ['to:carla', ['review']],
    ['with:anna', ['standup', 'review']],
    ['with:"Anna Schmidt"', ['standup', 'review']],
    ['with:@lawfirm.it', ['review']],
    ['with:dana', ['party']],
    ['from:dana', []],
    ['subject:review', ['review']],
    ['subject:moon', []],
    // When it starts
    ['after:2026-10-21', ['standup', 'review', 'holiday']],
    ['after:2026-10-22 before:2026-10-23', ['review']],
    ['before:2026-10-01', ['party']],
    ['after:2026-10-26 before:2026-10-27', ['holiday']],
    ['newer_than:3d', ['standup', 'review', 'holiday', 'cafe']],
    ['older_than:2w', ['party']],
    // A date it can't read is words, as in mail
    ['after:tomorrow', []],
    // Turned around, and either
    ['-standup after:2026-10-19', ['review', 'holiday', 'cafe']],
    ['-with:anna before:2026-10-25', ['cafe', 'party']],
    ['standup OR kaffee', ['standup', 'cafe']],
    ['from:ben OR from:anna', ['standup', 'review']],
    // What only mail has finds no events, and turned around finds all of them
    ['is:unread', []],
    ['is:starred review', []],
    ['has:attachment', []],
    ['cc:anna', []],
    ['rfc822msgid:x@y', []],
    ['-is:bulk review', ['review']],
    ['-has:attachment', ['standup', 'review', 'holiday', 'cafe', 'party']],
    // Folders: none for a folder, all of them anywhere
    ['in:sent review', []],
    ['in:inbox', []],
    ['in:anywhere review', ['review']],
    ['-in:spam review', ['review']],
    // Unknown terms are words, all of them
    ['label:work', []],
    ['foo:review', []],
    ['review:', ['review']],
  ])('%s finds %j', (query, names) => {
    expect(found(query)).toEqual(names)
  })
})
