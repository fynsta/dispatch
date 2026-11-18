// The Dispatch server as the UI's tests see it: /api/* answered from mail kept in memory, every request recorded,
// and /api/events as a stand-in that tests push events into.
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { FEEDS, formatPerson } from '../ui/src/api'
import type { Account, Identity } from '../server/api/accounts.js'
import type { AutoReply, Filter, Folder, Message, Moved, Muted, Summary } from '../server/api/mail.js'
import type { Booking, CalendarEvent, CalendarInfo, Occurrence } from '../server/api/calendar.js'
import type { Contact, ContactGroup } from '../server/api/people.js'
import type { Draft, Outbox, Template } from '../server/api/compose.js'
import type { Imported, Offered } from '../server/api/feeds.js'
import type { Reminder, Scheduled } from '../server/api/later.js'
import type { Settings } from '../server/api/settings.js'
import { sectionOn } from '../server/sections.ts'
import type { Task, TaskList } from '../server/api/tasks.js'

/** A request the UI made, and what it was answered. */
export type Call = { method: string; path: string; params: URLSearchParams; body: any; result?: any }
type Handler = (call: Call) => unknown
type Item = { accountId: string; folder: string; uid: number; messageId: string | null }

/** Thrown by a handler, it answers with `status` and { error }. */
export class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 500,
  ) {
    super(message)
  }
}

/** The folders an IMAP host usually has, with Snoozed made and a folder of the user's own. */
export const FOLDERS: Folder[] = [
  { path: 'INBOX', name: 'INBOX', role: 'inbox' },
  { path: 'Sent', name: 'Sent', role: 'sent' },
  { path: 'Drafts', name: 'Drafts', role: 'drafts' },
  { path: 'Archive', name: 'Archive', role: 'archive' },
  { path: 'Junk', name: 'Junk', role: 'spam' },
  { path: 'Trash', name: 'Trash', role: 'trash' },
  { path: 'Snoozed', name: 'Snoozed', role: 'snoozed' },
  { path: 'Projects', name: 'Projects', role: null },
]

export const account = (id: string, email: string, name = ''): Account => ({ id, kind: 'password', name, email })

const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

/** An occurrence in a calendar, `c1` unless said, from `start` to `end`: ISO instants, or days for an all-day one. */
export function occurrence(summary: string, start: string, end: string, fields: Partial<Occurrence> = {}): Occurrence {
  return { id: `${summary}@${start}`, calendar: 'c1', uid: summary, start, end, allDay: start.length === 10, summary, location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: !fields.answer, ...fields }
}

/** A day in October 2026, at nine in the morning UTC. */
export const day = (n: number, hour = 9) => new Date(Date.UTC(2026, 9, n, hour)).toISOString()

let uids = 1
/** A message summary; without a date, each one made is newer than the one before. */
export function mail(fields: Partial<Summary> = {}): Summary {
  const accountId = fields.accountId ?? 'a1'
  const folder = fields.folder ?? 'INBOX'
  const uid = fields.uid ?? uids++
  return {
    accountId,
    folder,
    uid,
    messageId: `<m${uid}@test>`,
    parents: [],
    threadId: null,
    from: { name: 'Anna Schmidt', address: 'anna@example.com' },
    to: [{ name: 'Me', address: 'me@example.com' }],
    subject: `Message ${uid}`,
    date: new Date(Date.UTC(2026, 8, 1) + uid * 60_000).toISOString(),
    woke: null,
    seen: false,
    starred: false,
    draft: false,
    snippet: `About message ${uid}`,
    ...fields,
    id: `${accountId}:${folder}:${uid}`,
  }
}

const answer = (status: number, data: unknown) =>
  ({ ok: status < 400, status, statusText: status < 400 ? 'OK' : 'Error', json: async () => data, blob: async () => (data instanceof Blob ? data : new Blob([JSON.stringify(data)])) }) as unknown as Response
const newestFirst = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid

export class FakeServer {
  accounts: Account[]
  folders: Record<string, Folder[]> = {}
  mail: Summary[]
  /** What GET /api/message answers beyond the summary, by Message-ID. */
  bodies = new Map<string, Partial<Message>>()
  /** What GET /api/draft answers, by Message-ID. */
  drafts = new Map<string, Draft>()
  scheduled: Scheduled = { snoozed: [], sends: [] }
  /** Drafts kept on this Mac, by ID, as server/mail/kept.ts keeps them. */
  kept = new Map<string, { draft: Draft; open: boolean; error?: string }>()
  /** Drafts deleted, by the token that undoes it. */
  discarded = new Map<string, Summary[]>()
  scheduledDrafts = new Map<string, Draft>()
  /** Messages held for Undo, as the server holds them, by the ID the app sent them with: their draft, and how to let them go. */
  held = new Map<string, { draft: Draft; release: (sent: boolean) => void }>()
  /** Every message the app handed over to send, held for Undo or not, as it asked. */
  handed: Call[] = []
  /** Sent messages that come back if nobody answers them. */
  reminders: Reminder[] = []
  muted: Muted[] = []
  /** Accounts that can't be reached, and what waits for them; with `offline` holding the sender's account, sending waits too. */
  outbox: Outbox = { offline: [], waiting: [] }
  settings: Settings = {}
  /** What the Mac app offers, as GET /api/desktop answers; a browser has neither. */
  desktop: { quickLook: boolean; mailApp: 'default' | 'other' | null; login?: boolean | null; updates?: { status: string; version: string; next?: string; percent?: number; error?: string }; print?: boolean; pdf?: boolean; windows?: boolean; open?: boolean; saveAll?: boolean; menuBar?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null } = {
    quickLook: false,
    mailApp: null,
    login: null,
  }
  /** Templates, with what their files hold; GET templates lists them without it. */
  templates: Template[] = []
  /** Drafts opened in windows of their own, by the window's ID, and what each was closed with. */
  windows = new Map<string, { draft: Draft; error?: string }>()
  closed = new Map<string, { draft?: Draft; at?: string }>()
  /** The main windows opened, by the link each went to (undefined for none). */
  mainWindows: (string | undefined)[] = []
  /** Gmail's send-as addresses, by account ID; GET identities adds them after the account's own and before those typed in. */
  sendAs: Record<string, Identity[]> = {}
  contacts: Contact[] = []
  /**
   * The contact groups, which /api/groups lists; none served unless a test gives some, so the UI, which keeps them ten
   * minutes, doesn't keep a list of none for the tests after.
   */
  groups?: ContactGroup[]
  /** Each account's filters, which Dispatch keeps for it, and its auto-reply, as its mail server has it. */
  filters: Record<string, Filter[]> = {}
  autoReplies: Record<string, AutoReply> = {}
  /** Accounts that fail to list their messages. */
  errors: { email: string; error: string }[] = []
  /** How many messages a page of a list has, as the server's 50; all of them unless set. */
  pageSize = Infinity
  /** How unsubscribing from the list a message came through goes. */
  unsubscribe: (item: Item) => unknown = () => ({ how: 'one-click' })
  /** Feeds followed. Their items are mail of the account FEEDS, in the folder of their feed, read or not. */
  feeds: { id: string; url: string; title: string; error?: string | null; icon?: string | null; checked?: string | null; folder?: string | null; articles?: boolean }[] = []
  /** Folders of feeds kept with no feed in them. */
  feedFolders: string[] = []
  /** The calendars shown, and their occurrences, which GET occurrences lists in the span asked for. */
  calendars: CalendarInfo[] = []
  occurrences: Occurrence[] = []
  /** The feeds a site offers, by the address typed; any other is a feed of its own. */
  offered: Record<string, Offered[]> = {}
  /** What importing an OPML file does; the feeds it adds are named after the file's text. */
  imported: Imported = { added: 0, known: 0, failed: [] }
  /** What GET event adds to an occurrence, by its ID: its description, organizer, guests and link to join. */
  eventDetails: Record<string, Partial<CalendarEvent>> = {}
  // The mail that booked an event, by its ID.
  bookings: Record<string, Booking> = {}
  /** What was asked of events: made, changed, deleted or answered. */
  changed: Record<string, unknown>[] = []
  /** The task lists, the one on this Mac first unless set, and the tasks, which the task routes change as the server would. */
  taskLists: TaskList[] = [{ id: 'local', source: 'local', kind: 'local', name: 'On this Mac', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }]
  tasks: Task[] = []
  /** The accounts Google or Microsoft allow their tasks. */
  taskAccess: string[] = []
  /** Apple's Reminders: whether they can be shown here and are, whether macOS allows them, and their lists. */
  appleReminders = { here: false, shown: false, allowed: true, lists: ['Reminders'] }
  /** The largest message each account's server takes, by its ID; null where it doesn't say. */
  largest: Record<string, number | null> = {}
  private nextTask = 1
  calls: Call[] = []
  private overrides = new Map<string, Handler>()
  private nextUid = 10_000

  constructor({ accounts, mail = [] }: { accounts: Account[]; mail?: Summary[] }) {
    this.accounts = accounts
    this.mail = mail
  }

  /** Answers `route`, as "POST send", with `handler` instead. */
  on(route: string, handler: Handler) {
    this.overrides.set(route, handler)
  }

  /** The requests made to `route`, as "POST move". */
  requests(route: string) {
    return this.calls.filter((c) => `${c.method} ${c.path}` === route)
  }

  private templateList() {
    return this.templates.map(({ attachments, ...t }) => ({ ...t, attachments: attachments.map(({ content, ...file }) => file) }))
  }

  private filtersOf(accountId: string) {
    return { where: 'dispatch', when: ['from', 'to', 'subject', 'words', 'attachment'], then: ['folder', 'archive', 'read', 'star', 'trash'], rules: this.filters[accountId] ?? [], foreign: [] }
  }

  private autoReplyOf(accountId: string) {
    const value = this.autoReplies[accountId] ?? { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }
    return { where: 'sieve', audiences: ['all', 'organisation'], schedule: true, value }
  }

  install() {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) => this.fetch(String(input), init)),
    )
    vi.stubGlobal('EventSource', FakeEvents)
    return this
  }

  /** Whether a feed's item shows in a folder of the feeds: All feeds is every feed's items; Today, Unread and Starred are views of them. */
  inFeedView(folder: string, m: Summary) {
    const now = new Date()
    const views: Record<string, (m: Summary) => boolean> = {
      INBOX: () => true,
      today: (m) => m.date >= new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
      unread: (m) => !m.seen,
      starred: (m) => m.starred,
    }
    if (views[folder]) return views[folder](m)
    if (folder.startsWith('folder:')) return this.feeds.some((f) => f.id === m.folder && `folder:${f.folder}` === folder)
    return m.folder === folder
  }

  feedsOn() {
    return sectionOn(this.settings, 'feeds')
  }

  foldersOf(accountId: string): Folder[] {
    if (accountId === FEEDS)
      return [
        { path: 'INBOX', name: 'All feeds', role: 'inbox' },
        { path: 'today', name: 'Today', role: 'today' },
        { path: 'unread', name: 'Unread', role: 'unread' },
        { path: 'starred', name: 'Starred', role: 'starred' },
        ...[...new Set([...this.feedFolders, ...this.feeds.map((f) => f.folder).filter(Boolean)])].sort().map((name) => ({ path: `folder:${name}`, name: name!, role: 'folder' })),
        ...this.feeds.map((f) => ({ path: f.id, name: f.title, role: null, parent: f.folder ? `folder:${f.folder}` : null, url: f.url, error: f.error ?? null, icon: f.icon ?? null, articles: f.articles ?? true })),
      ]
    return this.folders[accountId] ?? FOLDERS
  }

  in(folder: string, accountId = 'a1') {
    return this.mail.filter((m) => m.accountId === accountId && m.folder === folder)
  }

  /**
   * The split of the inbox a message is in, '' for the inbox's own list, as server/mail/splits.ts puts it: the first saved
   * search marked to split it that finds the message, reading from: and words only.
   */
  splitOf(m: Summary) {
    const finds = (query: string) =>
      query.split(/\s+/).every((term) => {
        const [, key, value] = term.match(/^(\w+):(.+)$/) ?? []
        return key === 'from' ? `${m.from.name} ${m.from.address}`.toLowerCase().includes(value.toLowerCase()) : `${m.subject} ${m.snippet}`.toLowerCase().includes(term.toLowerCase())
      })
    const splits = (this.settings.searches ?? []).filter((s) => s.split && s.query.trim() && !s.folder && (!s.role || s.role === 'inbox') && (!s.account || s.account === m.accountId))
    return splits.find((s) => finds(s.query))?.id ?? ''
  }

  async fetch(input: string, init: RequestInit = {}) {
    const url = new URL(input, 'http://localhost')
    const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\//, ''), params: url.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }
    // A message sent with Undo's seconds is held until then, as the server holds it, and only then is it sent: what it
    // went as is the POST send a test sees, without the seconds and ID it was held by. Taken back, it is never sent.
    if (call.method === 'POST' && call.path === 'send' && call.body?.after !== undefined) {
      this.handed.push(call)
      const { id, after, ...draft } = call.body as Draft & { id: string; after: number }
      const sent = await new Promise<boolean>((release) => {
        this.held.set(id, { draft, release })
        setTimeout(() => release(true), after)
      })
      this.held.delete(id)
      if (!sent) return answer(200, { undone: true })
      call.body = draft
    } else if (call.method === 'POST' && call.path === 'send') this.handed.push(call)
    this.calls.push(call)
    const route = `${call.method} ${call.path}`
    // A route may end in :id, for any ID.
    const handler =
      this.overrides.get(route) ?? this.routes[route] ?? this.routes[route.replace(/\/[^/]+$/, '/:id')] ?? this.routes[route.replace(/\/[^/]+(\/[^/]+)$/, '/:id$1')]
    if (!handler) return answer(404, { error: `No route for ${route}` })
    try {
      const result = await handler(call)
      call.result = result ?? {}
      // A handler may answer as the server would, such as with a stream.
      if (call.result instanceof Response) return call.result
      // Null, as a route answers that found nothing, stays null.
      return answer(200, result === null ? null : call.result)
    } catch (e) {
      // `access`, as the server answers when Google or Microsoft has not allowed `permission` yet, to `accountId`.
      // `privacy`, when macOS has refused what was asked.
      const { access, permission, accountId, privacy } = e as { access?: string; permission?: string; accountId?: string; privacy?: boolean }
      return answer(e instanceof Refusal ? e.status : 500, { error: (e as Error).message, ...(access && { access, permission, accountId }), ...(privacy && { privacy }) })
    }
  }

  /** The messages of the view or search the params name, newest first or oldest. */
  private listed(params: URLSearchParams) {
    const account = params.get('account')
    const folder = params.get('folder') ?? 'INBOX'
    // With a role, each account's folder with that role.
    const role = params.get('role')
    // Where to look, in:, is the folder's: the words are the rest.
    const q = params.get('q')?.replace(/(^|\s)in:\S+/g, '').trim().toLowerCase()
    // Starred, where an account has no folder for it, is its starred mail but in Spam and Trash, as is:starred finds it.
    const flagged = (m: Summary) =>
      m.starred && !this.foldersOf(m.accountId).some((f) => f.role === 'starred' || (['spam', 'trash'].includes(f.role ?? '') && f.path === m.folder))
    // Gmail's Done is its mail out of the inbox: here, what is in its All Mail.
    const gmailDone = (m: Summary) =>
      role === 'archive' && this.accounts.find((a) => a.id === m.accountId)?.kind === 'google' && this.foldersOf(m.accountId).some((f) => f.role === 'all' && f.path === m.folder)
    const inView = (m: Summary) =>
      role
        ? this.foldersOf(m.accountId).some((f) => f.role === role && f.path === m.folder) || (role === 'starred' && flagged(m)) || gmailDone(m)
        : account === FEEDS
          ? this.inFeedView(folder, m)
          : m.folder === folder
    // An inbox lists what its splits leave, or with `split` that split's mail.
    const inbox = !role && !params.get('folder') && !q && account !== FEEDS
    const split = params.get('split') ?? ''
    return this.mail
      .filter((m) => {
        // A message by its Message-ID, in any folder, as a task's or a link's conversation is found.
        const id = q?.match(/^rfc822msgid:<?([^>]*)>?$/)?.[1]
        if (id) return (!account || m.accountId === account) && m.messageId?.toLowerCase() === `<${id}>`
        return (!account || m.accountId === account) && inView(m) && (!q || `${m.subject} ${m.snippet}`.toLowerCase().includes(q)) && (!inbox || this.splitOf(m) === split)
      })
      .sort(params.get('order') === 'oldest' ? (a, b) => newestFirst(b, a) : newestFirst)
  }

  private find(params: URLSearchParams) {
    return this.mail.find((m) => m.accountId === params.get('account') && m.folder === params.get('folder') && m.uid === Number(params.get('uid')))
  }

  private messageOf(m: Summary): Message {
    return {
      subject: m.subject,
      from: m.from,
      replyTo: [],
      to: m.to,
      cc: [],
      date: m.date,
      messageId: m.messageId ?? undefined,
      references: m.parents,
      html: null,
      text: `Text of ${m.subject}`,
      attachments: [],
      unsubscribe: false,
      ...this.bodies.get(m.messageId ?? ''),
    }
  }

  private relocate(accountId: string, folder: string, uid: number, to: string) {
    const next = this.nextUid++
    this.mail = this.mail.map((m) => (m.accountId === accountId && m.folder === folder && m.uid === uid ? { ...m, folder: to, uid: next, id: `${accountId}:${to}:${next}` } : m))
    return next
  }

  /** Moves messages as the server does, and returns how to move them back. */
  private move(items: Item[], destination: (accountId: string) => string | undefined): Moved[] {
    return [...Map.groupBy(items, (i) => `${i.accountId}\n${i.folder}`).values()].map((group) => {
      const { accountId, folder } = group[0]
      const to = destination(accountId)
      if (!to) throw new Refusal('There is no such folder.')
      const messages = group.map((item) => ({ was: item.uid, uid: this.relocate(accountId, folder, item.uid, to), messageId: item.messageId }))
      return { accountId, from: to, to: folder, messages }
    })
  }

  private routes: Record<string, Handler> = {
    'GET accounts': () => this.accounts,
    'POST discover': () => ({ kind: 'password', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, found: true }),
    'POST accounts': ({ body }) => {
      const added = account(`a${this.accounts.length + 1}`, body.email, body.name)
      this.accounts = [...this.accounts, added]
      return added
    },
    'GET accounts/:id/largest': ({ path }) => ({ largest: this.largest[path.split('/')[1]] ?? null }),
    'PATCH accounts/:id': ({ path, body }) => {
      const account = this.accounts.find((a) => a.id === path.split('/')[1])
      if (!account) throw new Refusal('That account no longer exists.')
      this.accounts = this.accounts.map((a) => (a === account ? { ...a, ...body } : a))
      return this.accounts.find((a) => a.id === account.id)
    },
    'GET folders': () => [...this.accounts.map((a) => a.id), ...(this.feedsOn() && this.feeds.length ? [FEEDS] : [])].map((id) => ({ accountId: id, folders: this.foldersOf(id) })),
    // Folders of the user's own, nested with '/', as an IMAP host would make, rename and delete them.
    'POST folders': ({ body }) => {
      const path = [body.parent, body.name].filter(Boolean).join('/')
      if (this.foldersOf(body.accountId).some((f) => f.path === path)) throw new Refusal(`There is a folder “${path}” already.`)
      this.folders[body.accountId] = [...this.foldersOf(body.accountId), { path, name: body.name, role: null, parent: body.parent ?? null }]
      return { path }
    },
    // A folder's color, kept with it, or none.
    'POST folders/color': ({ body }) => {
      this.folders[body.accountId] = this.foldersOf(body.accountId).map((f) => (f.path === body.path ? { ...f, color: body.color ?? undefined } : f))
      return {}
    },
    'POST folders/rename': ({ body }) => {
      const list = this.foldersOf(body.accountId)
      const folder = list.find((f) => f.path === body.path)!
      const parent = body.parent === undefined ? (folder.parent ?? null) : body.parent
      const to = [parent, body.name ?? folder.name].filter(Boolean).join('/')
      const within = (p: string) => p === body.path || p.startsWith(`${body.path}/`)
      const moved = list.filter((f) => within(f.path)).map((f) => ({ from: f.path, to: to + f.path.slice(body.path.length) }))
      const after = (p: string) => moved.find((m) => m.from === p)?.to ?? p
      this.folders[body.accountId] = list.map((f) =>
        within(f.path) ? { ...f, path: after(f.path), name: f.path === body.path ? (body.name ?? f.name) : f.name, parent: f.path === body.path ? parent : after(f.parent ?? '') } : f,
      )
      this.mail = this.mail.map((m) => (m.accountId === body.accountId && within(m.folder) ? { ...m, folder: after(m.folder), id: `${m.accountId}:${after(m.folder)}:${m.uid}` } : m))
      return { path: to, moved }
    },
    'GET folders/size': ({ params }) => {
      const path = params.get('path')!
      const inside = (p: string) => p === path || p.startsWith(`${path}/`)
      return { folders: this.foldersOf(params.get('account')!).filter((f) => inside(f.path)).length, messages: this.mail.filter((m) => m.accountId === params.get('account') && inside(m.folder)).length }
    },
    'POST folders/delete': ({ body }) => {
      const inside = (p: string) => p === body.path || p.startsWith(`${body.path}/`)
      const deleted = this.foldersOf(body.accountId).filter((f) => inside(f.path)).map((f) => f.path)
      this.folders[body.accountId] = this.foldersOf(body.accountId).filter((f) => !inside(f.path))
      this.mail = this.mail.filter((m) => m.accountId !== body.accountId || !inside(m.folder))
      return { deleted }
    },
    'POST folders/empty': ({ body }) => {
      const gone = this.mail.filter((m) => m.accountId === body.accountId && m.folder === body.path)
      this.mail = this.mail.filter((m) => !gone.includes(m))
      return { deleted: gone.length }
    },
    'GET settings': () => ({ ...this.settings, feeds: this.feedsOn() }),
    'GET desktop': () => this.desktop,
    'POST desktop/mail-app': () => ({ mailApp: (this.desktop.mailApp = 'default') }),
    'POST open': () => ({}),
    'POST desktop/updates': ({ body }) => ({ updates: (this.desktop.updates = body.action === 'check' ? { status: 'current', version: this.desktop.updates!.version } : this.desktop.updates!) }),
    'POST desktop/login': ({ body }) => ({ login: (this.desktop.login = body.on === true) }),
    'POST quicklook': () => ({}),
    'POST attachments/save': () => ({ files: [] }),
    'POST print': () => ({}),
    'POST pdf': () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
    'POST mbox': () => ({}),
    'GET identities': () =>
      Object.fromEntries(
        this.accounts.map((a) => [
          a.id,
          [
            { name: a.name, email: a.email, source: 'account' },
            ...(this.sendAs[a.id] ?? []),
            ...(this.settings.identities?.[a.id] ?? []).map((i) => ({ ...i, source: 'manual' })),
          ],
        ]),
      ),
    'POST settings': ({ body }) => ((this.settings = { ...this.settings, ...body }), { ...this.settings, feeds: this.feedsOn() }),
    'GET filters': ({ params }) => this.filtersOf(params.get('account')!),
    'POST filters': ({ body }) => {
      const { accountId, rule } = body as { accountId: string; rule: Omit<Filter, 'id'> }
      this.filters[accountId] = [...(this.filters[accountId] ?? []), { id: `f${this.nextUid++}`, ...rule }]
      return this.filtersOf(accountId)
    },
    'GET autoreply': ({ params }) => this.autoReplyOf(params.get('account')!),
    'PUT autoreply': ({ body }) => {
      const { accountId, ...reply } = body as AutoReply & { accountId: string }
      this.autoReplies[accountId] = reply
      return this.autoReplyOf(accountId)
    },
    'GET scheduled': () => this.scheduled,
    'GET contacts': () => this.contacts,
    'GET groups': () => {
      if (!this.groups) throw new Refusal('No route for GET groups', 404)
      return this.groups
    },
    'GET unread': () => {
      const accounts = Object.fromEntries(this.accounts.map((a) => [a.id, this.in('INBOX', a.id).filter((m) => !m.seen).length]))
      const items = this.mail.filter((m) => m.accountId === FEEDS && !m.seen)
      const feeds: Record<string, number> = { INBOX: items.length, today: items.filter((m) => this.inFeedView('today', m)).length, ...Object.fromEntries(this.feeds.map((f) => [f.id, items.filter((m) => m.folder === f.id).length])) }
      for (const f of this.feeds) if (f.folder) feeds[`folder:${f.folder}`] = (feeds[`folder:${f.folder}`] ?? 0) + feeds[f.id]
      // Each account's splits of its inbox count apart, '' the inbox's own list.
      const splits: Record<string, Record<string, number>> = {}
      for (const a of this.accounts) {
        const ids = (this.settings.searches ?? []).filter((s) => s.split && !s.folder && (!s.account || s.account === a.id)).map((s) => s.id)
        if (ids.length) splits[a.id] = Object.fromEntries(['', ...ids].map((id) => [id, this.in('INBOX', a.id).filter((m) => !m.seen && this.splitOf(m) === id).length]))
      }
      // What is in each account's Drafts, which the sidebar counts beside it.
      const drafts = Object.fromEntries(this.accounts.map((a) => [a.id, this.in('Drafts', a.id).length]))
      // The conversations those drafts answer, which the list marks.
      const replies = Object.fromEntries(
        this.accounts.map((a) => [a.id, this.in('Drafts', a.id).filter((m) => m.parents.length).map((m) => ({ threadId: m.threadId, ids: m.parents }))]),
      )
      // Each folder others share, with what is unread in it, where something is.
      const shared = Object.fromEntries(
        this.accounts.map((a) => [a.id, Object.fromEntries(this.foldersOf(a.id).filter((f) => f.shared).map((f) => [f.path, this.in(f.path, a.id).filter((m) => !m.seen).length] as const).filter(([, n]) => n > 0))]),
      )
      return { total: Object.values(accounts).reduce((sum, n) => sum + n, 0), accounts, splits, shared, drafts, replies, feeds }
    },
    'POST feeds': ({ body }) => {
      if (/nothing/.test(body.url)) throw new Refusal('There is no feed at nothing.example.')
      const feed = { id: `f${this.nextUid++}`, url: body.url, title: new URL(body.url).hostname, siteUrl: null, checked: null, error: null }
      this.feeds.push(feed)
      return feed
    },
    'POST feeds/find': ({ body }) => {
      if (/nothing/.test(body.url)) throw new Refusal('There is no feed at nothing.example.')
      return this.offered[body.url] ?? [{ url: body.url, title: body.url, following: false }]
    },
    'GET feeds': () => this.feeds.map((f) => ({ siteUrl: null, checked: null, error: null, icon: null, ...f })),
    'PATCH feeds/:id': ({ path, body }) => {
      const id = path.split('/')[1]
      this.feeds = this.feeds.map((f) => (f.id === id ? { ...f, ...body, folder: 'folder' in body ? body.folder || null : f.folder } : f))
      return this.feeds.find((f) => f.id === id)
    },
    'POST feeds/folders': ({ body }) => {
      this.feedFolders.push(body.name)
      return { name: body.name }
    },
    'POST feeds/folders/rename': ({ body }) => {
      this.feedFolders = this.feedFolders.map((f) => (f === body.from ? body.name : f))
      this.feeds = this.feeds.map((f) => (f.folder === body.from ? { ...f, folder: body.name } : f))
      return { name: body.name }
    },
    'POST feeds/folders/delete': ({ body }) => {
      this.feedFolders = this.feedFolders.filter((f) => f !== body.name)
      this.feeds = this.feeds.map((f) => (f.folder === body.name ? { ...f, folder: null } : f))
      return { ok: true }
    },
    'POST feeds/opml': ({ body }) => {
      for (let i = 0; i < this.imported.added; i++) this.feeds.push({ id: `f${this.nextUid++}`, url: `https://imported.example/${i}`, title: `${body.text.trim()} ${i + 1}` })
      return this.imported
    },
    'DELETE feeds/:id': ({ path }) => {
      const id = path.split('/')[1]
      this.feeds = this.feeds.filter((f) => f.id !== id)
      this.mail = this.mail.filter((m) => !(m.accountId === FEEDS && m.folder === id))
    },
    'POST feeds/refresh': () => ({ new: 0 }),
    'POST feeds/open': () => ({}),
    'POST feeds/read': ({ body }) => {
      const marked = this.mail.filter((m) => m.accountId === FEEDS && !m.seen && this.inFeedView(body.path, m))
      this.mail = this.mail.map((m) => (marked.includes(m) ? { ...m, seen: true } : m))
      return { uids: marked.map((m) => m.uid) }
    },
    'GET templates': () => this.templateList(),
    'GET templates/:id': ({ path }) => {
      const template = this.templates.find((t) => t.id === path.split('/')[1])
      if (!template) throw new Refusal('That template no longer exists.', 404)
      return template
    },
    'POST templates': ({ body }) => {
      const name = body.name.trim().replace(/^;+/, '').replace(/\s+/g, '-')
      const before = this.templates.find((t) => t.name.toLowerCase() === name.toLowerCase())
      const { quote, inReplyTo, references, saved, remind, ...draft } = body.draft
      const template = { ...draft, id: before?.id ?? `t${this.nextUid++}`, name }
      this.templates = before ? this.templates.map((t) => (t === before ? template : t)) : [...this.templates, template]
      return this.templateList().find((t) => t.id === template.id)
    },
    'PATCH templates/:id': ({ path, body }) => {
      this.templates = this.templates.map((t) => (t.id === path.split('/')[1] ? { ...t, name: body.name.trim().replace(/\s+/g, '-') } : t))
      return this.templateList()
    },
    'DELETE templates/:id': ({ path }) => {
      this.templates = this.templates.filter((t) => t.id !== path.split('/')[1])
      return this.templateList()
    },
    'POST windows': ({ body }) => {
      const id = `w${this.windows.size + this.closed.size + 1}`
      this.windows.set(id, body)
      return { id }
    },
    'POST windows/main': ({ body }) => {
      this.mainWindows.push(body.link)
      return { id: `m${this.mainWindows.length}` }
    },
    'GET windows/:id': ({ path }) => {
      const opened = this.windows.get(path.split('/')[1])
      if (!opened) throw new Refusal('This draft is no longer open here.', 404)
      return opened
    },
    'POST windows/:id/close': ({ path, body }) => {
      const id = path.split('/')[1]
      this.windows.delete(id)
      this.closed.set(id, body)
    },
    'GET calendars': () => [...this.calendars],
    'PATCH calendars/:id': ({ path, body }) => {
      const id = path.split('/')[1]
      this.calendars = this.calendars.map((c) => (c.id === id ? { ...c, ...body } : c))
      return this.calendars.find((c) => c.id === id)
    },
    'POST calendars': ({ body }) => {
      if (/nothing/.test(body.url)) throw new Refusal('There is no calendar at nothing.example.')
      const calendar = { id: `c${this.nextUid++}`, source: 'subscription', name: new URL(body.url.replace(/^webcal:/, 'https:')).hostname, color: null, writable: false, hidden: false, error: null, checked: null, url: body.url }
      this.calendars.push(calendar)
      return calendar
    },
    'DELETE calendars/:id': ({ path }) => {
      this.calendars = this.calendars.filter((c) => c.id !== path.split('/')[1])
      return {}
    },
    'POST calendars/refresh': () => ({ changed: false }),
    'GET occurrences': ({ params }) => {
      const [from, to] = [Date.parse(params.get('from')!), Date.parse(params.get('to')!)]
      const hidden = new Set(this.calendars.filter((c) => c.hidden).map((c) => c.id))
      return this.occurrences.filter((o) => !hidden.has(o.calendar) && msOf(o.start) < to && Math.max(msOf(o.end), msOf(o.start) + 1) > from)
    },
    // A search's events, here by words in the title or place alone (calendars.js `search` reads the whole query).
    'GET occurrences/search': ({ params }) => {
      const words = (params.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const hidden = new Set(this.calendars.filter((c) => c.hidden).map((c) => c.id))
      return this.occurrences.filter((o) => !hidden.has(o.calendar) && words.length && words.every((w) => `${o.summary} ${o.location}`.toLowerCase().includes(w)))
    },
    'GET clashes': ({ params }) => {
      const [from, to] = [Date.parse(params.get('start')!), Date.parse(params.get('end')!)]
      return this.occurrences.filter((o) => !o.allDay && o.busy && o.uid !== params.get('uid') && msOf(o.start) < to && msOf(o.end) > from)
    },
    'GET event/booking': ({ params }) => this.bookings[params.get('id') ?? ''] ?? null,
    'GET event': ({ params }): CalendarEvent => {
      const o = this.occurrences.find((x) => x.id === params.get('id'))
      if (!o) throw new Refusal('That event is no longer in the calendar.', 404)
      const calendar = this.calendars.find((c) => c.id === o.calendar)
      return {
        ...o,
        calendarName: calendar?.name ?? '',
        sequence: 0,
        description: '',
        cancelled: o.status === 'cancelled',
        organizer: null,
        attendees: [],
        url: null,
        meeting: null,
        writable: Boolean(calendar?.writable && calendar.source !== 'subscription'),
        kind: calendar?.source === 'subscription' || calendar?.source === 'birthdays' ? calendar.source : 'caldav',
        mine: !o.answer,
        reminders: null,
        timeZone: null,
        endTimeZone: null,
        repeat: null,
        files: [],
        fromGmail: false,
        guestsCanModify: false,
        birthday: null,
        mail: null,
        ...this.eventDetails[o.id],
        answer: (o.answer as CalendarEvent['answer']) ?? null,
      }
    },
    'GET tasks': () => ({ lists: this.taskLists, tasks: this.tasks, reminders: { here: this.appleReminders.here, shown: this.appleReminders.shown } }),
    // Showing Reminders: `appleReminders.allowed` says whether macOS does.
    'POST tasks/reminders': () => {
      if (!this.appleReminders.allowed) throw Object.assign(new Refusal('Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.', 403), { privacy: true })
      this.appleReminders.shown = true
      const keeps = { time: true, important: true, steps: false, reminder: true, repeat: true, files: false }
      const lists = this.appleReminders.lists.map((name) => ({ id: `reminders:${name}`, source: 'reminders', kind: 'reminders' as const, name, color: '#ff9500', writable: true, hidden: false, keeps, error: null }))
      this.taskLists = [...this.taskLists.filter((l) => l.source !== 'local'), ...lists, ...this.taskLists.filter((l) => l.source === 'local')]
      return { lists: this.taskLists }
    },
    'DELETE tasks/reminders': () => {
      this.appleReminders.shown = false
      this.taskLists = this.taskLists.filter((l) => l.kind !== 'reminders')
      return { lists: this.taskLists }
    },
    'POST tasks/reminders/privacy': () => ({}),
    'POST translate/download': () => ({ installed: true }),
    'POST tasks': ({ body }) => {
      const { list, mail: from, ...fields } = body
      const parent = this.tasks.find((t) => t.id === fields.parent)
      const made: Task = { id: `made${this.nextTask++}`, list: parent?.list ?? list ?? 'local', title: fields.title, notes: fields.notes ?? '', due: fields.due ?? null, remind: fields.remind ?? null, repeat: fields.repeat ?? null, important: Boolean(fields.important), done: fields.done ? new Date().toISOString() : null, parent: fields.parent ?? null, created: new Date(Date.now() + this.nextTask).toISOString(), attachments: [], mail: from ?? null }
      this.tasks.push(made)
      return made
    },
    'PATCH tasks/:id': ({ path, body }) => {
      const id = decodeURIComponent(path.split('/')[1])
      const before = this.tasks.find((t) => t.id === id)
      if (!before) throw new Refusal('That task is no longer there.', 500)
      const { done, list, ...fields } = body
      const after: Task = { ...before, ...fields, ...(done !== undefined && { done: done ? (before.done ?? new Date().toISOString()) : null }), ...(list && { id: `made${this.nextTask++}`, list }) }
      this.tasks = this.tasks.map((t) => (t.id === id ? after : t.parent === id ? { ...t, parent: after.id, list: after.list } : t))
      // A repeating task done makes its next, as the server does, and repeats no more.
      if (done && !before.done && before.repeat) {
        const next: Task = { ...before, id: `made${this.nextTask++}`, done: null, created: new Date().toISOString() }
        after.repeat = null
        this.tasks.push(next)
        return { ...after, next: next.id }
      }
      return after
    },
    'POST tasks/:id/files': ({ path, body }) => {
      const task = this.tasks.find((t) => t.id === decodeURIComponent(path.split('/')[1]))
      if (!task) throw new Refusal('That task is no longer there.', 500)
      task.attachments = [...task.attachments, { id: `file${this.nextTask++}`, name: body.filename, type: body.contentType, size: Math.floor((body.content.length * 3) / 4) }]
      return task
    },
    'DELETE tasks/:id/files/:file': ({ path }) => {
      const [, id, , file] = path.split('/').map(decodeURIComponent)
      const task = this.tasks.find((t) => t.id === id)
      if (!task) throw new Refusal('That task is no longer there.', 500)
      task.attachments = task.attachments.filter((f) => f.id !== file)
      return task
    },
    'DELETE tasks/:id': ({ path }) => {
      const id = decodeURIComponent(path.split('/')[1])
      const gone = this.tasks.filter((t) => t.id === id || t.parent === id)
      this.tasks = this.tasks.filter((t) => !gone.includes(t))
      return { gone }
    },
    'POST tasks/restore': ({ body }) => {
      this.tasks.push(...body.gone)
      return body.gone[0]
    },
    'POST tasks/refresh': () => ({ changed: false }),
    'PATCH tasks/lists/:id': ({ path, body }) => {
      const id = decodeURIComponent(path.split('/')[2])
      const given = Object.fromEntries((['hidden', 'name', 'color'] as const).filter((k) => k in body).map((k) => [k, body[k]]))
      this.taskLists = this.taskLists.map((l) => (l.id === id ? { ...l, ...given } : l))
      return this.taskLists.find((l) => l.id === id)
    },
    // Lists on this Mac, made after the others, and deleted with their tasks.
    'POST tasks/lists': ({ body }) => {
      const made: TaskList = { ...this.taskLists.find((l) => l.source === 'local')!, id: `local:${this.nextTask++}`, name: body.name, color: body.color ?? null, hidden: false }
      this.taskLists.push(made)
      return made
    },
    'DELETE tasks/lists/:id': ({ path }) => {
      const id = decodeURIComponent(path.split('/')[2])
      const deleted = this.tasks.filter((t) => t.list === id && !t.parent).length
      this.taskLists = this.taskLists.filter((l) => l.id !== id)
      this.tasks = this.tasks.filter((t) => t.list !== id)
      return { deleted }
    },
    // The tasks given take the places they had among themselves, in the order given; see tasks.js `order`.
    'POST tasks/order': ({ body }) => {
      let last = Math.max(0, ...this.tasks.map((t) => t.position ?? 0))
      for (const t of this.tasks.filter((t) => t.position == null).sort((a, b) => a.created.localeCompare(b.created))) t.position = ++last
      const places = (body.ids as string[]).map((id) => this.tasks.find((t) => t.id === id)!.position!).sort((a, b) => a - b)
      ;(body.ids as string[]).forEach((id, i) => (this.tasks.find((t) => t.id === id)!.position = places[i]))
      return {}
    },
    // Showing a Google or Microsoft account's tasks: `taskAccess` says which accounts Google or Microsoft allow it.
    'POST accounts/:id/tasks': ({ path }) => {
      const id = path.split('/')[1]
      const account = this.accounts.find((a) => a.id === id)!
      if (!this.taskAccess.includes(id)) throw Object.assign(new Refusal('Dispatch may not see this account’s tasks yet. Sign in again to allow it.', 403), { access: account.kind, permission: 'tasks' })
      account.tasks = true
      this.taskLists.unshift({ id: `${id}:tasks`, source: id, kind: account.kind as 'google', name: 'My Tasks', color: null, writable: true, hidden: false, keeps: { time: false, important: false, steps: true, reminder: false, repeat: false, files: false }, error: null })
      return account
    },
    'DELETE accounts/:id/tasks': ({ path }) => {
      const id = path.split('/')[1]
      const account = this.accounts.find((a) => a.id === id)!
      account.tasks = false
      this.taskLists = this.taskLists.filter((l) => l.source !== id)
      return account
    },
    // Events made, changed, deleted and answered, kept in `changed` as asked, and in the occurrences as the server would.
    'POST event': ({ body }) => {
      this.changed.push({ made: body })
      this.occurrences.push(occurrence(body.summary, body.start, body.end, { calendar: body.calendar, location: body.location ?? '' }))
      return {}
    },
    'PATCH event': ({ body }) => {
      this.changed.push({ changed: body })
      this.occurrences = this.occurrences.map((o) => (o.id === body.id ? { ...o, ...(body.summary != null && { summary: body.summary }), ...(body.start && { start: body.start, end: body.end }), ...(body.calendar && { calendar: body.calendar }) } : o))
      return {}
    },
    'DELETE event': ({ body }) => {
      this.changed.push({ deleted: body.id, which: body.which ?? null })
      this.occurrences = this.occurrences.filter((o) => o.id !== body.id)
      return {}
    },
    'POST event/answer': ({ body }) => {
      this.changed.push({ answered: body.id, answer: body.answer, ...(body.which === 'one' && { which: 'one' }) })
      this.occurrences = this.occurrences.map((o) => (o.id === body.id ? { ...o, answer: body.answer } : o))
      return { answer: body.answer }
    },
    'GET messages': ({ params }) => {
      const messages = this.listed(params)
      if (this.pageSize === Infinity) return { messages, cursor: null, errors: this.errors }
      // Paged as the server pages, after the message the cursor names, with how many come after the page.
      const after = Object.values(JSON.parse(params.get('cursor') ?? '{}'))[0]
      const from = after ? messages.findIndex((m) => m.id === after) + 1 : 0
      const page = messages.slice(from, from + this.pageSize)
      const left = messages.length - from - page.length
      return { messages: page, cursor: left ? { [params.get('account') ?? 'all']: page.at(-1)!.id } : null, errors: this.errors, left }
    },
    // Its inbox, else its first other folder, as the copy of mail answers.
    'GET where': ({ params }) => {
      const copies = this.mail.filter((m) => m.messageId === params.get('messageId') && (!params.get('account') || m.accountId === params.get('account')))
      const inInbox = (m: Summary) => this.foldersOf(m.accountId).some((f) => f.role === 'inbox' && f.path === m.folder)
      const m = copies.find(inInbox) ?? copies[0]
      return m ? { accountId: m.accountId, folder: m.folder, inbox: inInbox(m), date: m.date } : null
    },
    // Every message of a view or search, unpaged.
    'GET every': ({ params }) => ({ messages: this.listed(params), errors: this.errors }),
    'GET message': ({ params }) => {
      const m = this.find(params)
      if (!m) throw new Refusal('This message is gone; it may have been moved.')
      return this.messageOf(m)
    },
    'GET attachments': ({ params }) => {
      const m = this.find(params)
      if (!m) throw new Refusal('This message is gone; it may have been moved.')
      return this.messageOf(m).attachments.map(({ filename, contentType, size }) => ({ filename, contentType, size, content: btoa(`Content of ${filename}`) }))
    },
    'POST conversation': ({ body }) => {
      const { accountId, folder, threadId, ids } = body as { accountId: string; folder: string; threadId: string | null; ids: string[] }
      // Each feed item is its own conversation, which the server leaves to the list (sources.ts).
      if (accountId === FEEDS) return []
      return this.mail
        .filter((m) => m.accountId === accountId && [folder, 'INBOX', 'Sent', 'Archive', 'Drafts'].includes(m.folder))
        .filter((m) => (threadId ? m.threadId === threadId : ids.includes(m.messageId ?? '') || m.parents.some((p) => ids.includes(p))))
        .sort(oldestFirst)
    },
    // How many messages each conversation has, as the conversation above finds them, drafts aside.
    'POST sizes': ({ body }) => {
      const sizes: Record<string, number> = {}
      for (const { key, accountId, folder, threadId, ids } of body.conversations as { key: string; accountId: string; folder: string; threadId: string | null; ids: string[] }[]) {
        sizes[key] = this.mail
          .filter((m) => m.accountId === accountId && !m.draft && [folder, 'INBOX', 'Sent', 'Archive'].includes(m.folder))
          .filter((m) => (threadId ? m.threadId === threadId : ids.includes(m.messageId ?? '') || m.parents.some((p) => ids.includes(p)))).length
      }
      return { sizes }
    },
    'GET draft': ({ params }) => {
      const m = this.find(params)
      if (!m) throw new Refusal('This message is gone; it may have been moved.')
      return (
        this.drafts.get(m.messageId ?? '') ?? {
          accountId: m.accountId,
          to: m.to.map(formatPerson).join(', '),
          cc: '',
          bcc: '',
          subject: m.subject,
          text: `Text of ${m.subject}`,
          ...(m.parents.length && { inReplyTo: m.parents.at(-1), references: m.parents }),
          attachments: [],
          saved: { accountId: m.accountId, folder: m.folder, uid: m.uid },
        }
      )
    },
    'POST drafts': ({ body }) => ({ accountId: body.accountId, folder: 'Drafts', uid: this.nextUid++ }),
    'POST drafts/discard': () => ({}),
    // Deleted for good; Undo saves them to Drafts again, with new UIDs.
    'POST drafts/delete': ({ body }) => {
      const gone = (body.items as Item[]).flatMap((i) => this.mail.filter((m) => m.accountId === i.accountId && m.folder === i.folder && m.uid === i.uid))
      this.mail = this.mail.filter((m) => !gone.includes(m))
      const undo = `u${this.nextUid++}`
      this.discarded.set(undo, gone)
      return { undo }
    },
    'POST drafts/undelete': ({ body }) => {
      const back = (this.discarded.get(body.undo) ?? []).map((m) => ({ ...m, uid: this.nextUid, id: `${m.accountId}:${m.folder}:${this.nextUid++}` }))
      this.mail.push(...back)
      return { restored: back.map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid })) }
    },
    'GET kept': () =>
      [...this.kept]
        .filter(([, k]) => !k.open)
        .map(([id, k]) => ({ id, accountId: k.draft.accountId, to: k.draft.to, subject: k.draft.subject, at: '', error: k.error ?? null })),
    'POST kept': ({ body }) => void this.kept.set(body.id, { draft: { ...body.draft, kept: body.id }, open: body.open !== false }),
    'POST kept/:id/open': ({ path }) => {
      const id = path.split('/')[1]
      const found = this.kept.get(id)
      if (!found) throw new Refusal('That draft is in Drafts by now.', 404)
      this.kept.set(id, { ...found, open: true })
      return found.draft
    },
    'DELETE kept/:id': ({ path }) => void this.kept.delete(path.split('/')[1]),
    'POST flag': ({ body }) => {
      const name = body.flag as 'seen' | 'starred'
      // A feed's item is its UID, in whichever of the feeds' folders it was listed.
      const flagged = (m: Summary) => body.items.some((i: Item) => i.accountId === m.accountId && (i.folder === m.folder || m.accountId === FEEDS) && i.uid === m.uid)
      this.mail = this.mail.map((m) => (flagged(m) ? { ...m, [name]: body.value } : m))
    },
    // Gmail labels: on every message of each conversation, by its thread ID or its messages' IDs; one taken off takes them out of its folder.
    'POST labels': ({ body }) => {
      const inIt = (m: Summary) =>
        m.accountId === body.accountId &&
        body.conversations.some((c: { threadId: string | null; ids: string[] }) => (c.threadId ? m.threadId === c.threadId : c.ids.includes(m.messageId ?? '')))
      this.mail = this.mail
        .filter((m) => !(inIt(m) && body.remove.includes(m.folder)))
        .map((m) => (inIt(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...body.add])].filter((l) => !body.remove.includes(l)).sort() } : m))
    },
    'POST move': ({ body }) => {
      const to = typeof body.to === 'string' ? { role: body.to } : body.to
      // Done on Gmail from a label, Starred or Important takes the inbox's copies out, as mail.move does, and leaves the label's.
      const items = (body.items as Item[]).flatMap((i) => {
        const gmail = this.accounts.find((a) => a.id === i.accountId)?.kind === 'google'
        const role = this.foldersOf(i.accountId).find((f) => f.path === i.folder)?.role
        if (!gmail || to.role !== 'archive' || to.path || role === 'inbox' || role === 'snoozed') return [i]
        const copy = this.mail.find((m) => m.accountId === i.accountId && m.folder === 'INBOX' && m.messageId === i.messageId)
        return copy ? [{ ...i, folder: 'INBOX', uid: copy.uid }] : []
      })
      // Gmail has no Archive folder: Done moves to All Mail.
      const role = (accountId: string, r: string) => this.foldersOf(accountId).find((f) => f.role === r)?.path
      return { undo: this.move(items, (accountId) => to.path ?? role(accountId, to.role) ?? (to.role === 'archive' ? role(accountId, 'all') : undefined)) }
    },
    'POST restore': ({ body }) => ({
      restored: (body.moves as Moved[]).flatMap((move) =>
        move.messages.map((m) => ({ accountId: move.accountId, folder: move.to, was: m.was, uid: this.relocate(move.accountId, move.from, m.uid!, move.to) })),
      ),
    }),
    'POST snooze': ({ body }) => {
      const undo: Moved[] = []
      for (const { items } of body.threads as { items: Item[] }[]) {
        const snoozed = this.foldersOf(items[0].accountId).find((f) => f.role === 'snoozed')?.path ?? 'Snoozed'
        if (items[0].folder !== snoozed) undo.push(...this.move(items, () => snoozed))
      }
      return { undo }
    },
    'POST schedule': ({ body }) => {
      const id = `s${this.nextUid++}`
      const { saved: _, ...draft } = body.draft as Draft
      this.scheduledDrafts.set(id, draft)
      this.scheduled.sends.push({ id, at: body.at, accountId: draft.accountId, to: draft.to, subject: draft.subject, error: null })
      return { id }
    },
    'POST unschedule': ({ body }) => {
      const held = this.held.get(body.id)
      if (held) {
        held.release(false)
        return held.draft
      }
      const draft = this.scheduledDrafts.get(body.id)
      if (!draft) throw new Refusal('That message has been sent already.', 404)
      this.scheduledDrafts.delete(body.id)
      this.scheduled.sends = this.scheduled.sends.filter((s) => s.id !== body.id)
      return draft
    },
    // Sent, as the server does: the draft it was saved as goes, and its copy is in Sent with the Message-ID it went with.
    'POST send': ({ body }) => {
      if (!this.outbox.offline.includes(body.accountId)) {
        const { saved } = body as { saved?: Item }
        if (saved) this.mail = this.mail.filter((m) => !(m.accountId === saved.accountId && m.folder === saved.folder && m.uid === saved.uid))
        const uid = this.nextUid++
        const messageId = `<sent-${uid}@test>`
        const parents = [...((body.references as string[] | undefined) ?? []), ...(body.inReplyTo ? [body.inReplyTo as string] : [])]
        const me = this.accounts.find((a) => a.id === body.accountId)
        this.mail.push(mail({ accountId: body.accountId, folder: 'Sent', uid, messageId, parents: [...new Set(parents)], from: { name: 'Me', address: me?.email ?? '' }, subject: body.subject ?? '', date: new Date().toISOString(), seen: true, snippet: body.text ?? '' }))
        return { messageId }
      }
      this.scheduled.sends.push({ id: `s${this.nextUid++}`, at: new Date().toISOString(), accountId: body.accountId, to: body.to, subject: body.subject, error: null, soon: true })
      return { queued: true }
    },
    // Every recipient has a certificate, unless a test says otherwise.
    'GET encryption': () => ({ missing: [], problem: null }),
    'GET outbox': () => this.outbox,
    'POST outbox/cancel': ({ body }) => {
      if (!this.outbox.waiting.some((w) => w.id === body.id)) throw new Refusal('That is done already.', 404)
      this.outbox.waiting = this.outbox.waiting.filter((w) => w.id !== body.id)
      return {}
    },
    'POST outbox/retry': () => ({ offline: this.outbox.offline }),
    'POST unsubscribe': ({ body }) => this.unsubscribe(body),
    'GET reminders': () => this.reminders,
    'POST unremind': ({ body }) => {
      if (!this.reminders.some((r) => r.id === body.id)) throw new Refusal('That reminder has gone already.', 404)
      this.reminders = this.reminders.filter((r) => r.id !== body.id)
    },
    'GET muted': () => this.muted,
    'POST mute': ({ body }) => {
      const threads = body.threads as { items: Item[]; ids: string[]; threadId: string | null }[]
      const list = body.list as { accountId: string; id: string; name: string } | undefined
      if (list) this.muted.push({ accountId: list.accountId, threadId: null, ids: [], list: list.id, name: list.name })
      else this.muted.push(...threads.map((t) => ({ accountId: t.items[0].accountId, threadId: t.threadId, ids: [...t.ids] })))
      const archive = (accountId: string) => this.foldersOf(accountId).find((f) => f.role === 'archive')?.path
      return { undo: threads.flatMap((t) => this.move(t.items, archive)) }
    },
    'POST unmute': ({ body }) => {
      const list = body.list as { accountId: string; id: string } | undefined
      if (list) return void (this.muted = this.muted.filter((e) => e.accountId !== list.accountId || e.list !== list.id))
      const ids = (body.threads as { ids: string[] }[]).flatMap((t) => t.ids)
      this.muted = this.muted.filter((e) => !e.ids.some((id) => ids.includes(id)))
    },
    'GET source': ({ params }) => {
      const m = this.find(params)
      if (!m) throw new Refusal('This message is gone; it may have been moved.')
      return { source: `Subject: ${m.subject}\r\n\r\nText of ${m.subject}` }
    },
  }
}

/** /api/events: the UI's EventSource, which tests send events through with `emit`. */
export class FakeEvents {
  static current: FakeEvents | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false

  constructor(readonly url: string) {
    FakeEvents.current = this
  }

  close() {
    this.closed = true
  }
}

/** Sends the UI an event, as the server does when mail arrives or a notification is clicked. */
export function emit(event: object) {
  act(() => FakeEvents.current?.onmessage?.({ data: JSON.stringify(event) }))
}

/** Drops the UI's EventSource, as sleep or the server restarting does; `reconnect` opens it again, as the browser does. */
export function dropEvents() {
  act(() => FakeEvents.current?.onerror?.())
  return { reconnect: () => act(() => FakeEvents.current?.onopen?.()) }
}
