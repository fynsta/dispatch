import { describe, expect, it } from 'vitest'
import { bytes, clauses, day, matches, matchesEvent, matchesPerson, matchesTask, matchesWords, relevance, scope, serversOnly, tokens, withGroups, withinDates, withTasks } from './query.ts'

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

  it('reads title: as subject:', () => {
    expect(tokens('-title:plan')).toEqual([{ negated: true, key: 'subject', value: 'plan', raw: '-title:plan' }])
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

  it('finds mail from, to or with any member of a contact group', () => {
    expect(withGroups('from:board lunch', [board])).toBe('from:anna@example.com OR from:ben@example.com lunch')
    expect(withGroups('with:"Book club"', [board, club])).toBe('with:mara@example.com')
    expect(clauses(withGroups('from:Board lunch', [board])).map((g) => g.map((t) => t.raw))).toEqual([['from:anna@example.com', 'from:ben@example.com'], ['lunch']])
  })

  it('leaves out every member with a leading -', () => {
    expect(withGroups('-from:Board', [board])).toBe('-from:anna@example.com -from:ben@example.com')
  })

  it('leaves addresses and other terms as they are', () => {
    expect(withGroups('from:board@example.com subject:Board from:Nobody', [board])).toBe('from:board@example.com subject:Board from:Nobody')
    expect(withGroups('from:Board', [])).toBe('from:Board')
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

describe('bytes', () => {
  it('reads a size in the units the app shows, and nothing that is none', () => {
    expect(bytes('1.5m')).toBe(1_500_000)
    expect(bytes('5mb')).toBe(5_000_000)
    expect(bytes('20k')).toBe(20_000)
    expect(bytes('big')).toBeNull()
  })
})

describe('serversOnly', () => {
  it('names the operators the copy on this Mac cannot answer', () => {
    for (const q of ['larger:5M', 'smaller:1M', 'category:promotions', 'is:important', 'has:drive', 'list:news', 'deliveredto:me', 'budget -is:snoozed']) expect(serversOnly(q)).toBe(true)
    for (const q of ['budget', 'from:me', 'is:unread', 'has:attachment', 'filename:pdf', 'http://example.com', 'subject:"re: lunch"']) expect(serversOnly(q)).toBe(false)
    expect(serversOnly('label:work', { labels: 'folders' })).toBe(false)
    expect(serversOnly('label:work', { labels: 'categories' })).toBe(false)
    expect(serversOnly('label:work')).toBe(true)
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

  it('folds letters as the copy does', () => {
    const big = { ...message, subject: 'Die Größe der Straße', from: { name: 'Jürgen Müller', address: 'jm@example.de' } }
    for (const query of ['grosse', '"der strasse"', 'subject:STRASSE', 'from:jurgen', 'from:juergen', 'mueller', 'from:müller']) expect(matches(query, big, now), query).toBe(true)
    expect(matches('from:miller', big, now)).toBe(false)
  })

  it('finds a bare word only as the start of a longer one', () => {
    expect(finds('lun')).toBe(true)
    expect(finds('unch')).toBe(false)
    expect(finds('+++')).toBe(false)
  })

  it('reads me as the account’s own addresses, not addresses with me in them', () => {
    const own = ['me@example.com', 'fynn@alias.example']
    const to = (address) => ({ ...message, to: [{ name: '', address }], cc: [] })
    expect(matches('to:me', message, now, own)).toBe(true)
    expect(matches('to:me', to('FYNN@alias.example'), now, own)).toBe(true)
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

  it('reads Gmail’s labels as the copy does', () => {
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

describe('matchesWords', () => {
  it('reads a search’s words as mail does, leaving its other terms out', () => {
    const pay = 'Pay the invoice'
    expect(['invoice -paid', '"pay the invoice"', 'rent OR invoice', 'inv from:anna'].map((q) => matchesWords(pay, q))).toEqual([true, true, true, true])
    expect(['invoice -pay', '"invoice pay"', 'voice', 'rent'].map((q) => matchesWords(pay, q))).toEqual([false, false, false, false])
  })
})

describe('relevance', () => {
  const at = (title: string, extra: Partial<Parameters<typeof relevance>[1]> = {}) => relevance('tap air', { title, date: '2026-10-20T10:00:00Z', ...extra }, NOW)

  it('weighs the words in order over all of them, over words they begin, over the text alone', () => {
    const order = [at('Tap Air refund'), at('Air miles on tap'), at('Tapas in the air'), at('Refund')]
    expect(order).toEqual(order.toSorted((a, b) => b - a))
    expect(new Set(order).size).toBe(order.length)
  })

  it('weighs the people as the title', () => {
    expect(at('Refund', { people: 'Tap Air Portugal' })).toBe(at('Tap Air refund'))
  })

  it('puts starred mail over the rest', () => {
    expect(at('Tap air', { starred: true })).toBeGreaterThan(at('Tap air'))
  })

  it('puts someone you wrote to over a stranger, and a newsletter last', () => {
    expect([at('Tap air', { known: 1 }), at('Tap air'), at('Tap air', { known: -1 })]).toEqual([at('Tap air', { known: 1 }), at('Tap air'), at('Tap air', { known: -1 })].toSorted((a, b) => b - a))
  })

  it('fades with age, without letting a fresh weak match pass a strong one', () => {
    expect(at('Tap air', { date: '2026-10-20T10:00:00Z' })).toBeGreaterThan(at('Tap air', { date: '2025-10-20T10:00:00Z' }))
    expect(at('Tap air', { date: '2020-01-01T10:00:00Z' })).toBeGreaterThan(at('Refund', { known: 1, starred: true, date: '2026-10-21T09:00:00Z' }))
  })
})

describe('withinDates', () => {
  const at = (iso: string) => new Date(iso)

  it('holds an age to the minute, as the cache does', () => {
    expect(withinDates('budget newer_than:1d', at('2026-10-20T11:00:00Z'), NOW)).toBe(true)
    expect(withinDates('budget newer_than:1d', at('2026-10-20T09:00:00Z'), NOW)).toBe(false)
    expect(withinDates('older_than:1d', at('2026-10-20T11:00:00Z'), NOW)).toBe(false)
  })

  it('leaves every other term to the server', () => {
    expect(withinDates('-from:anna OR newer_than:1d', at('2026-01-01T00:00:00Z'), NOW)).toBe(true)
    expect(withinDates('is:unread', at('2026-01-01T00:00:00Z'), NOW)).toBe(true)
  })
})

describe('has:task', () => {
  const ids = ['<q4@acme.de>', '<lunch@ben.de>']

  it('finds the mail open tasks came from', () => {
    expect(withTasks('has:task from:anna', ids)).toBe('rfc822msgid:q4@acme.de OR rfc822msgid:lunch@ben.de from:anna')
    expect(clauses(withTasks('has:task from:anna', ids)).map((g) => g.map((t) => t.value))).toEqual([['q4@acme.de', 'lunch@ben.de'], ['anna']])
    expect(matches(withTasks('has:task', ids), { messageId: '<lunch@ben.de>' })).toBe(true)
    expect(matches(withTasks('has:task', ids), { messageId: '<other@ben.de>' })).toBe(false)
  })

  it('leaves them out turned around', () => {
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
  const EVENTS = {
    standup: { summary: 'Daily standup', calendar: 'Work', start: at('2026-10-21T09:30'), organizer: { name: 'Ben Okafor', address: 'ben@example.com' }, attendees: [{ name: 'Me', address: 'me@example.com' }, { name: 'Anna Schmidt', address: 'anna@northwind.com' }] },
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
    ['"ly stand"', []],
    ['nothing here', []],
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
    ['title:review', ['review']],
    ['after:2026-10-21', ['standup', 'review', 'holiday']],
    ['after:2026-10-22 before:2026-10-23', ['review']],
    ['before:2026-10-01', ['party']],
    ['after:2026-10-26 before:2026-10-27', ['holiday']],
    ['newer_than:3d', ['standup', 'review', 'holiday', 'cafe']],
    ['older_than:2w', ['party']],
    ['after:tomorrow', []],
    ['-standup after:2026-10-19', ['review', 'holiday', 'cafe']],
    ['-with:anna before:2026-10-25', ['cafe', 'party']],
    ['standup OR kaffee', ['standup', 'cafe']],
    ['from:ben OR from:anna', ['standup', 'review']],
    ['is:unread', []],
    ['is:starred review', []],
    ['has:attachment', []],
    ['cc:anna', []],
    ['rfc822msgid:x@y', []],
    ['-is:bulk review', ['review']],
    ['-has:attachment', ['standup', 'review', 'holiday', 'cafe', 'party']],
    ['in:work', ['standup']],
    ['-in:work after:2026-10-21', ['review', 'holiday']],
    ['in:sent review', []],
    ['in:inbox', []],
    ['in:anywhere review', ['review']],
    ['-in:spam review', ['review']],
    ['is:done', []],
    ['label:work', []],
    ['foo:review', []],
    ['review:', ['review']],
  ])('%s finds %j', (query, names) => {
    expect(found(query)).toEqual(names)
  })
})

describe('matchesTask', () => {
  const TASKS = {
    invoice: { title: 'Pay the invoice', notes: 'Acme, quarterly', due: '2026-10-22', list: 'Work' },
    call: { title: 'Call Jörg', notes: '', due: '2026-10-19T15:00:00Z', done: '2026-10-19T16:00:00Z', list: 'Home' },
    someday: { title: 'Learn Portuguese', notes: 'for the invoice of life', list: 'Home' },
  }
  const found = (query) =>
    Object.entries(TASKS)
      .filter(([, task]) => matchesTask(query, task, NOW))
      .map(([name]) => name)

  it.each([
    ['invoice', ['invoice', 'someday']],
    ['joerg', ['call']],
    ['subject:invoice', ['invoice']],
    ['title:invoice', ['invoice']],
    ['in:home', ['call', 'someday']],
    ['-in:home', ['invoice']],
    ['is:done', ['call']],
    ['is:open', ['invoice', 'someday']],
    ['after:2026-10-21', ['invoice']],
    ['older_than:1d', ['call']],
    ['invoice OR is:done', ['invoice', 'call', 'someday']],
    ['from:anna', []],
    ['is:unread', []],
    ['has:attachment', []],
    ['-has:attachment is:open', ['invoice', 'someday']],
    ['in:anywhere', ['invoice', 'call', 'someday']],
  ])('%s finds %j', (query, names) => {
    expect(found(query)).toEqual(names)
  })
})

describe('matchesPerson', () => {
  const PEOPLE = {
    anna: { name: 'Anna Schmidt', address: 'anna@northwind.com', organization: 'Northwind', domain: 'northwind.com' },
    ben: { name: 'Ben Okafor', address: 'ben@example.com', addresses: ['b.okafor@work.example'] },
  }
  const found = (query) =>
    Object.entries(PEOPLE)
      .filter(([, person]) => matchesPerson(query, person))
      .map(([name]) => name)

  it.each([
    ['anna', ['anna']],
    ['northwind', ['anna']],
    ['okafor', ['ben']],
    ['-anna', ['ben']],
    ['with:anna', ['anna']],
    ['with:work.example', ['ben']],
    ['with:northwind', ['anna']],
    ['from:anna', []],
    ['subject:anna', []],
    ['in:inbox', []],
    ['after:2026-01-01', []],
  ])('%s finds %j', (query, names) => {
    expect(found(query)).toEqual(names)
  })
})
