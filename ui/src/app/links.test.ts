import { describe, expect, it } from 'vitest'
import { setLanguage } from '../i18n'
import { parseLink, resolveLink, type AppLink } from './links'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import { Folders, type Folder } from '../../../server/api/mail.ts'

const mail = { to: '', cc: '', bcc: '', subject: '', body: '' }

describe('dispatch: links', () => {
  it('reads compose as a mail link', () => {
    expect(parseLink('dispatch://compose?to=anna@example.com&cc=ben@example.com&subject=Lunch%3F&body=Hi%0Athere&from=Me@Work.com')).toEqual({
      action: 'compose',
      mail: { to: 'anna@example.com', cc: 'ben@example.com', bcc: '', subject: 'Lunch?', body: 'Hi\nthere' },
      from: 'Me@Work.com',
    })
    expect(parseLink('dispatch://compose')).toEqual({ action: 'compose', mail, from: '' })
  })

  it('keeps a plus in compose as a plus, as a mail link does', () => {
    expect(parseLink('dispatch://compose?to=anna+news@example.com&subject=1+1')).toMatchObject({ mail: { to: 'anna+news@example.com', subject: '1+1' } })
    expect(parseLink('dispatch://compose?to=a+b@x.com&from=me+work@x.com')).toMatchObject({ mail: { to: 'a+b@x.com' }, from: 'me+work@x.com' })
    expect(parseLink('dispatch://compose?from=Work%20Mail')).toMatchObject({ from: 'Work Mail' })
  })

  it('reads a search, with + as a space as a form writes it', () => {
    expect(parseLink('dispatch://search?q=from%3Aanna+invoice')).toEqual({ action: 'search', query: 'from:anna invoice', account: '' })
    expect(parseLink('dispatch://search?query=lunch&account=me@work.com')).toEqual({ action: 'search', query: 'lunch', account: 'me@work.com' })
  })

  it('reads open, with an account and a folder or neither', () => {
    expect(parseLink('dispatch://open')).toEqual({ action: 'open', account: '', folder: '' })
    expect(parseLink('dispatch://open?account=me%40work.com&folder=Projects%2FAcme')).toEqual({ action: 'open', account: 'me@work.com', folder: 'Projects/Acme' })
  })

  it('reads message by its Message-ID, with or without angle brackets', () => {
    expect(parseLink('dispatch://message?id=%3Cabc%40mail.example%3E&account=me@work.com')).toEqual({ action: 'message', id: '<abc@mail.example>', account: 'me@work.com' })
    expect(parseLink('dispatch://message?id=abc@mail.example')).toEqual({ action: 'message', id: '<abc@mail.example>', account: '' })
    expect(parseLink('dispatch://message')).toBeNull()
    expect(parseLink('dispatch://people')).toEqual({ action: 'people' })
  })

  it('takes the action whatever its case, with or without the slashes', () => {
    expect(parseLink('DISPATCH://Open/?folder=sent')).toMatchObject({ action: 'open', folder: 'sent' })
    expect(parseLink('dispatch:search?q=x')).toMatchObject({ action: 'search', query: 'x' })
    expect(parseLink('dispatch:///compose?to=a@b.c')).toMatchObject({ action: 'compose', mail: { to: 'a@b.c' } })
  })

  it('reads calendar links', () => {
    expect(parseLink('dispatch://calendar?date=2026-11-03&view=Agenda')).toEqual({ action: 'calendar', date: new Date(2026, 10, 3), view: 'agenda' })
    expect(parseLink('dispatch://calendar')).toEqual({ action: 'calendar', date: null, view: null })
    expect(parseLink('dispatch://calendar?date=2026-11-03&view=month')).toEqual({ action: 'calendar', date: new Date(2026, 10, 3), view: 'month' })
    expect(parseLink('dispatch://calendar?date=soon&view=year')).toEqual({ action: 'calendar', date: null, view: null })
  })

  it('reads event as a new event to fill in', () => {
    expect(parseLink('dispatch://event?title=Lunch+with+Anna&start=2026-11-03T12:30:00%2B01:00&location=Caf%C3%A9%20Rosa&notes=Booked')).toEqual({
      action: 'event',
      draft: { summary: 'Lunch with Anna', location: 'Café Rosa', description: 'Booked', allDay: false, start: '2026-11-03T11:30:00.000Z', end: '2026-11-03T12:30:00.000Z' },
    })
    expect(parseLink('dispatch://event?title=Trip&start=2026-11-03&end=2026-11-05')).toMatchObject({ draft: { allDay: true, start: '2026-11-03', end: '2026-11-06' } })
    expect(parseLink('webcal://team.example/cal.ics')).toEqual({ action: 'subscribe', url: 'webcal://team.example/cal.ics' })
    expect(parseLink('dispatch://event?title=Sometime')).toEqual({ action: 'event', draft: { summary: 'Sometime', location: '', description: '' } })
  })

  it('reads tasks and task links', () => {
    expect(parseLink('dispatch://tasks?view=Upcoming')).toEqual({ action: 'tasks', view: 'upcoming' })
    expect(parseLink('dispatch://tasks?view=month')).toEqual({ action: 'tasks', view: null })
    expect(parseLink('dispatch://task?title=Send+the+receipts&due=2026-10-23&notes=Both+of+them&list=Reminders')).toEqual({ action: 'task', title: 'Send the receipts', due: '2026-10-23', notes: 'Both of them', list: 'Reminders' })
    expect(parseLink('dispatch://task?title=Call&due=2026-10-23T10:00:00%2B02:00')).toMatchObject({ due: '2026-10-23T08:00:00.000Z' })
    expect(parseLink('dispatch://task?title=Call&due=soon')).toMatchObject({ due: null })
  })

  it('takes no day the month does not have', () => {
    expect(parseLink('dispatch://task?title=Call&due=2026-02-30')).toMatchObject({ due: null })
    expect(parseLink('dispatch://event?title=Trip&start=2026-02-30')).toEqual({ action: 'event', draft: { summary: 'Trip', location: '', description: '' } })
    expect(parseLink('dispatch://event?title=Trip&start=2026-02-27&end=2026-02-30')).toMatchObject({ draft: { start: '2026-02-27', end: '2026-02-28' } })
    expect(parseLink('dispatch://calendar?date=2026-02-30')).toMatchObject({ date: null })
  })

  it('knows no other action, and no other kind of link', () => {
    for (const url of ['dispatch://send?to=a@b.c', 'dispatch://delete', 'dispatch://', 'dispatch://open/inbox/more', 'mailto:a@b.c', 'https://example.com/']) {
      expect(parseLink(url)).toBeNull()
    }
  })
})

describe('where a link goes', () => {
  const accounts: Account[] = [
    { id: 'a1', kind: 'password', name: 'Me', email: 'me@home.org' },
    { id: 'a2', kind: 'google', name: 'Me at work', email: 'me@work.com', label: 'Work' },
  ]
  const folder = (path: string, role: string | null = null): Folder => ({ path, name: path.split('/').pop()!, role })
  const folders = {
    a1: new Folders([folder('INBOX', 'inbox'), folder('Sent', 'sent'), folder('Archive', 'archive'), folder('Receipts')]),
    a2: new Folders([folder('INBOX', 'inbox'), folder('[Gmail]/Sent Mail', 'sent'), folder('Projects/Acme'), folder('Receipts')]),
  }
  const identities: Record<string, Identity[]> = { a2: [{ name: 'Team', email: 'team@work.com', source: 'google' }] }
  const resolve = (url: string, writingAccount = 'a1') => resolveLink(parseLink(url) as AppLink, { accounts, folders, identities, writingAccount })

  it('writes from the account shown', () => {
    expect(resolve('dispatch://compose?to=anna@example.com')).toEqual({ compose: { accountId: 'a1', mail: { ...mail, to: 'anna@example.com' } } })
    expect(resolve('dispatch://compose', 'a2')).toMatchObject({ compose: { accountId: 'a2' } })
  })

  it('writes from the account or send-as address named', () => {
    expect(resolve('dispatch://compose?from=ME@WORK.COM')).toEqual({ compose: { accountId: 'a2', mail } })
    expect(resolve('dispatch://compose?from=work')).toMatchObject({ compose: { accountId: 'a2' } })
    expect(resolve('dispatch://compose?from=Team@work.com')).toMatchObject({ compose: { accountId: 'a2', from: 'team@work.com' } })
  })

  it('writes from no other address than one named', () => {
    expect(resolve('dispatch://compose?from=someone@else.com')).toEqual({ error: 'There is no account or address someone@else.com to write from.' })
  })

  it('searches every account, or the one named', () => {
    expect(resolve('dispatch://search?q=lunch')).toEqual({ view: {}, search: 'lunch' })
    expect(resolve('dispatch://search?q=lunch&account=me@home.org')).toEqual({ view: { account: 'a1' }, search: 'lunch' })
  })

  it('opens a message’s conversation and People', () => {
    expect(resolve('dispatch://message?id=abc@mail.example')).toEqual({ message: { messageId: '<abc@mail.example>' } })
    expect(resolve('dispatch://message?id=abc@mail.example&account=Work')).toEqual({ message: { messageId: '<abc@mail.example>', accountId: 'a2' } })
    expect(resolve('dispatch://people')).toEqual({ view: { account: 'contacts' } })
    expect(resolve('dispatch://feeds')).toEqual({ view: { account: 'feeds' } })
  })

  it('opens every inbox, or an account’s', () => {
    expect(resolve('dispatch://open')).toEqual({ view: {} })
    expect(resolve('dispatch://open?folder=inbox')).toEqual({ view: {} })
    expect(resolve('dispatch://open?account=Work')).toEqual({ view: { account: 'a2' } })
    expect(resolve('dispatch://open?account=Work&folder=Inbox')).toEqual({ view: { account: 'a2' } })
  })

  it('finds a folder by role, name or path', () => {
    expect(resolve('dispatch://open?account=me@work.com&folder=sent')).toEqual({ view: { account: 'a2', folder: '[Gmail]/Sent Mail' } })
    expect(resolve('dispatch://open?account=me@home.org&folder=Done')).toEqual({ view: { account: 'a1', folder: 'Archive' } })
    expect(resolve('dispatch://open?folder=projects/acme')).toEqual({ view: { account: 'a2', folder: 'Projects/Acme' } })
    expect(resolve('dispatch://open?folder=Acme')).toEqual({ view: { account: 'a2', folder: 'Projects/Acme' } })
  })

  it('opens a role without an account across accounts', () => {
    expect(resolve('dispatch://open?folder=sent')).toEqual({ view: { role: 'sent' } })
    expect(resolve('dispatch://open?folder=Done')).toEqual({ view: { role: 'archive' } })
  })

  it('finds a folder by its German or English name', () => {
    setLanguage('de')
    try {
      expect(resolve('dispatch://open?account=me@home.org&folder=Erledigt')).toEqual({ view: { account: 'a1', folder: 'Archive' } })
      expect(resolve('dispatch://open?account=me@home.org&folder=Done')).toEqual({ view: { account: 'a1', folder: 'Archive' } })
      expect(resolve('dispatch://open?folder=Gesendet')).toEqual({ view: { role: 'sent' } })
    } finally {
      setLanguage('en')
    }
  })

  it('leaves the pick to the palette for an ambiguous folder', () => {
    expect(resolve('dispatch://open?folder=Receipts')).toEqual({ pick: 'Receipts' })
  })

  it('says so for an account or folder there is not', () => {
    expect(resolve('dispatch://open?account=nobody@x.org')).toEqual({ error: 'There is no account nobody@x.org.' })
    expect(resolve('dispatch://search?q=x&account=nobody@x.org')).toEqual({ error: 'There is no account nobody@x.org.' })
    expect(resolve('dispatch://open?account=me@home.org&folder=Acme')).toEqual({ error: 'There is no folder Acme in me@home.org.' })
  })
})
