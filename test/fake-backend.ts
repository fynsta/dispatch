import { act } from '@testing-library/react'
import * as v from 'valibot'
import { vi } from 'vitest'
import { NO_ABILITIES } from '../ui/src/abilities'
import { formatPerson } from '../server/text/addresses.ts'
import { byFolder, FEEDS, listedId, pageOrder } from '../server/mail/listed.ts'
import { FOLDER, folderPath, SPANNING } from '../server/feeds/spanning.ts'
import { isInbox, splitOf, splitsOf } from '../server/mail/splits.ts'
import { snippetName } from '../server/mail/snippetnames.ts'
import { within } from '../server/mail/foldernames.ts'
import type { Account, Identity, Storage } from '../server/api/accounts.ts'
import type { Booked } from '../server/api/bookings.ts'
import type { AutoReply, Failed, Filter, Folder, FolderPlace, Item, Label, Message, Moved, Muted, MutedList, Resaved, SearchOrder, Summary } from '../server/api/mail.ts'
import { CalendarEvent, Occurrence, type Booking, type CalendarEventFields, type CalendarInfo, type EventColor, type OccurrenceFields } from '../server/api/calendar.ts'
import type { Contact, ContactGroup } from '../server/api/people.ts'
import type { Draft, Outbox, Template } from '../server/api/compose.ts'
import type { Feed, Imported, Offered } from '../server/api/feeds.ts'
import type { Desktop, Unread } from '../server/api/desktop.ts'
import type { Reminder, Scheduled } from '../server/api/later.ts'
import { ShownSettings } from '../server/api/settings.ts'
import type { VoiceState } from '../server/api/voice.ts'
import type { TaskFields, TaskListFields } from '../server/api/tasks.ts'

export type Call = { method: string; path: string; params: URLSearchParams; body: any; result?: any }
type Handler = (call: Call) => unknown

export class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 500,
  ) {
    super(message)
  }
}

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

export const voiceState = (fields: Partial<VoiceState> = {}): VoiceState => ({
  on: true,
  languages: ['en', 'de'],
  engine: 'apple',
  engines: { apple: true, whisper: false },
  apple: null,
  model: 'turbo',
  models: { turbo: { size: 574041195, here: false }, small: { size: 190085487, here: false } },
  provider: null,
  providerModel: null,
  url: null,
  key: null,
  borrowed: false,
  tidy: 'ask',
  commands: true,
  usage: 0,
  needs: null,
  why: null,
  ...fields,
})

export const account = (id: string, email: string, name = ''): Account => ({ id, kind: 'password', name, email })

export function occurrence(summary: string, start: string, end: string, fields: Partial<OccurrenceFields> = {}): Occurrence {
  return new Occurrence({ id: `${summary}@${start}`, calendar: 'c1', uid: summary, start, end, allDay: start.length === 10, summary, location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: !fields.answer, reschedulable: !fields.answer, color: null, ...fields })
}

export const day = (n: number, hour = 9) => new Date(Date.UTC(2026, 9, n, hour)).toISOString()

export const message = (fields: Partial<Message> = {}): Message => ({ subject: '', from: {}, replyTo: [], to: [], cc: [], date: '', references: [], html: null, text: '', attachments: [], unsubscribe: 'none', ...fields })

export const booked = (fields: Partial<Booked> = {}): Booked => ({ flights: [], hotels: [], trains: [], buses: [], restaurants: [], tickets: [], appointments: [], ...fields })

type Followed = Pick<Feed, 'id' | 'url' | 'title'> & Partial<Feed>
const feed = (fields: Followed): Feed => ({ siteUrl: null, checked: null, error: null, icon: null, articles: true, ...fields })

let uids = 1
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
    id: listedId({ accountId, folder, uid }),
  }
}

const answer = (status: number, data: unknown) =>
  ({ ok: status < 400, status, statusText: status < 400 ? 'OK' : 'Error', json: async () => data, blob: async () => (data instanceof Blob ? data : new Blob([JSON.stringify(data)])) }) as unknown as Response
const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid
const inThread = (m: Summary, threadId: string | null, ids: string[]) => (threadId ? m.threadId === threadId : ids.includes(m.messageId ?? '') || m.parents.some((p) => ids.includes(p)))

export class FakeServer {
  accounts: Account[]
  folders: Record<string, Folder[]> = {}
  labels: Record<string, Label[]> = {}
  mail: Summary[]
  bodies = new Map<string, Partial<Message>>()
  drafts = new Map<string, Draft>()
  scheduled: Scheduled = { snoozed: [], sends: [] }
  kept = new Map<string, { draft: Draft; open: boolean; error?: string }>()
  discarded = new Map<string, Summary[]>()
  scheduledDrafts = new Map<string, Draft>()
  held = new Map<string, { draft: Draft; release: (sent: boolean) => void }>()
  handed: Call[] = []
  reminders: Reminder[] = []
  muted: Muted[] = []
  outbox: Outbox = { offline: [], cutOff: false, waiting: [] }
  downloading: string[] = []
  settings: v.InferInput<typeof ShownSettings> = {}
  desktop: Partial<Desktop> = {}
  templates: Template[] = []
  windows = new Map<string, { draft: Draft; error?: string }>()
  closed = new Map<string, { draft?: Draft; at?: string }>()
  mainWindows: (string | undefined)[] = []
  sendAs: Record<string, Identity[]> = {}
  contacts: Contact[] = []
  groups?: ContactGroup[]
  filters: Record<string, Filter[]> = {}
  autoReplies: Record<string, AutoReply> = {}
  errors: Failed[] = []
  pageSize = Infinity
  unsubscribe: (item: Item) => unknown = () => ({ how: 'one-click' })
  feeds: Followed[] = []
  feedFolders: string[] = []
  calendars: CalendarInfo[] = []
  eventColors: Record<string, EventColor[]> = {}
  occurrences: Occurrence[] = []
  offered: Record<string, Offered[]> = {}
  imported: Imported = { added: 0, known: 0, failed: [] }
  eventDetails: Record<string, Partial<CalendarEventFields>> = {}
  bookings: Record<string, Booking> = {}
  meetings: Record<string, string> = {}
  changed: Record<string, unknown>[] = []
  private goneEvents = new Map<string, Occurrence>()
  taskLists: TaskListFields[] = [{ id: 'local', source: 'local', kind: 'local', name: 'Tasks', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }]
  tasks: TaskFields[] = []
  taskAccess: string[] = []
  appleReminders = { here: false, shown: false, allowed: true, lists: ['Reminders'] }
  largest: Record<string, number | null> = {}
  storage: Record<string, Storage> = {}
  private nextTask = 1
  calls: Call[] = []
  private overrides = new Map<string, Handler>()
  private nextUid = 10_000

  constructor({ accounts, mail = [] }: { accounts: Account[]; mail?: Summary[] }) {
    this.accounts = accounts
    this.mail = mail
  }

  on(route: string, handler: Handler) {
    this.overrides.set(route, handler)
  }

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

  inFeedView(folder: string, m: Summary) {
    const now = new Date()
    const views: Record<string, (m: Summary) => boolean> = {
      INBOX: () => true,
      today: (m) => m.date >= new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
      unread: (m) => !m.seen,
      starred: (m) => m.starred,
    }
    if (views[folder]) return views[folder](m)
    if (folder.startsWith(FOLDER)) return this.feeds.some((f) => f.id === m.folder && f.folder && folderPath(f.folder) === folder)
    return m.folder === folder
  }

  get shownSettings() {
    return v.parse(ShownSettings, this.settings)
  }
  feedsOn() {
    return this.shownSettings.feeds
  }

  foldersOf(accountId: string): Folder[] {
    if (accountId === FEEDS)
      return [
        ...SPANNING,
        ...[...new Set([...this.feedFolders, ...this.feeds.map((f) => f.folder).filter(Boolean)])].sort().map((name) => ({ path: folderPath(name!), name: name!, role: 'folder' })),
        ...this.feeds.map((f) => ({ path: f.id, name: f.title, role: null, parent: f.folder ? folderPath(f.folder) : null, url: f.url, error: f.error ?? null, icon: f.icon ?? null, articles: f.articles ?? true })),
      ]
    return this.folders[accountId] ?? FOLDERS
  }

  in(folder: string, accountId = 'a1') {
    return this.mail.filter((m) => m.accountId === accountId && m.folder === folder)
  }

  splitOf(m: Summary) {
    return splitOf(this.shownSettings.searches, m.accountId, m)?.id ?? ''
  }

  private pathOf(accountId: string, role: string) {
    return this.foldersOf(accountId).find((f) => f.role === role)?.path
  }

  async fetch(input: string, init: RequestInit = {}) {
    const url = new URL(input, 'http://localhost')
    const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\//, ''), params: url.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }
    if (call.method === 'POST' && call.path === 'send') {
      this.handed.push(call)
      if (call.body?.after !== undefined) {
        const { id, after, ...draft } = call.body as Draft & { id: string; after: number }
        const sent = await new Promise<boolean>((release) => {
          this.held.set(id, { draft, release })
          setTimeout(() => release(true), after)
        })
        this.held.delete(id)
        if (!sent) return answer(200, { undone: true })
        call.body = draft
      }
    }
    this.calls.push(call)
    const route = `${call.method} ${call.path}`
    const handler =
      this.overrides.get(route) ?? this.routes[route] ?? this.routes[route.replace(/\/[^/]+$/, '/:id')] ?? this.routes[route.replace(/\/[^/]+(\/[^/]+)$/, '/:id$1')] ?? this.routes[route.replace(/\/[^/]+(\/files\/)[^/]+$/, '/:id$1:file')]
    if (!handler) return answer(404, { error: `No route for ${route}` })
    try {
      const result = await handler(call)
      call.result = result ?? {}
      if (call.result instanceof Response) return call.result
      return answer(200, result === null ? null : call.result)
    } catch (e) {
      const { access, permission, accountId, privacy } = e as { access?: string; permission?: string; accountId?: string; privacy?: boolean }
      return answer(e instanceof Refusal ? e.status : 500, { error: (e as Error).message, ...(access && { access, permission, accountId }), ...(privacy && { privacy }) })
    }
  }

  private listed(params: URLSearchParams) {
    const account = params.get('account')
    const folder = params.get('folder') ?? 'INBOX'
    const role = params.get('role')
    const label = params.get('label')
    const withFiles = role === 'attachments' || params.get('q')?.includes('has:attachment')
    const q = params.get('q')?.replace(/(^|\s)(in:\S+|has:attachment)/g, '').trim().toLowerCase()
    const flagged = (m: Summary) =>
      m.starred && !this.foldersOf(m.accountId).some((f) => f.role === 'starred' || (['spam', 'trash'].includes(f.role ?? '') && f.path === m.folder))
    const gmailDone = (m: Summary) =>
      role === 'archive' && this.accounts.find((a) => a.id === m.accountId)?.kind === 'google' && this.foldersOf(m.accountId).some((f) => f.role === 'all' && f.path === m.folder)
    const inView = (m: Summary) =>
      label
        ? Boolean(m.labels?.includes(label))
        : role
        ? this.foldersOf(m.accountId).some((f) => f.role === role && f.path === m.folder) || (role === 'starred' && flagged(m)) || role === 'attachments' || gmailDone(m)
        : account === FEEDS
          ? this.inFeedView(folder, m)
          : m.folder === folder
    const inbox = isInbox(Object.fromEntries(params)) && !q
    const split = params.get('split') ?? ''
    return this.mail
      .filter((m) => {
        const id = q?.match(/^rfc822msgid:<?([^>]*)>?$/)?.[1]
        if (id) return (!account || m.accountId === account) && m.messageId?.toLowerCase() === `<${id}>`
        return (!account || m.accountId === account) && inView(m) && (!withFiles || Boolean(m.files?.length)) && (!q || `${m.subject} ${m.snippet}`.toLowerCase().includes(q)) && (!inbox || this.splitOf(m) === split)
      })
      .sort(pageOrder((params.get('order') as SearchOrder | null) ?? undefined))
  }

  private found(params: URLSearchParams) {
    const m = this.mail.find((m) => m.accountId === params.get('account') && m.folder === params.get('folder') && m.uid === Number(params.get('uid')))
    if (!m) throw new Refusal('This message is gone; it may have been moved.')
    return m
  }

  private taskAt(path: string) {
    const task = this.tasks.find((t) => t.id === decodeURIComponent(path.split('/')[1]))
    if (!task) throw new Refusal('That task is no longer there.', 500)
    return task
  }

  private shownOccurrences() {
    const hidden = new Set(this.calendars.filter((c) => c.hidden).map((c) => c.id))
    return this.occurrences.filter((o) => !hidden.has(o.calendar))
  }

  private messageOf(m: Summary): Message {
    return message({
      subject: m.subject,
      from: m.from,
      to: m.to,
      date: m.date,
      messageId: m.messageId ?? undefined,
      references: m.parents,
      text: `Text of ${m.subject}`,
      ...this.bodies.get(m.messageId ?? ''),
    })
  }

  private relocate(accountId: string, folder: string, uid: number, to: string) {
    const next = this.nextUid++
    this.mail = this.mail.map((m) => (m.accountId === accountId && m.folder === folder && m.uid === uid ? { ...m, folder: to, uid: next, id: listedId({ accountId, folder: to, uid: next }) } : m))
    return next
  }

  private move(items: Item[], destination: (accountId: string) => string | undefined): Moved[] {
    return byFolder(items).map(({ accountId, folder, items }) => {
      const to = destination(accountId)
      if (!to) throw new Refusal('There is no such folder.')
      const messages = items.map((item) => ({ was: item.uid, uid: this.relocate(accountId, folder, item.uid, to), messageId: item.messageId ?? null }))
      return { accountId, from: to, to: folder, messages }
    })
  }

  private copy(items: Item[], { accountId, path }: FolderPlace): Moved[] {
    return items.map((item) => {
      const uid = this.nextUid++
      const original = this.mail.find((m) => m.accountId === item.accountId && m.folder === item.folder && m.uid === item.uid)!
      this.mail.push({ ...original, accountId, folder: path, uid, id: listedId({ accountId, folder: path, uid }) })
      return { accountId, from: path, to: this.pathOf(accountId, 'trash')!, messages: [{ was: item.uid, uid, messageId: item.messageId ?? null }] }
    })
  }

  private moveAcross(items: Item[], to: FolderPlace): Moved[] {
    const copies = this.copy(items, to)
    return items.map((item, i) => ({ ...this.move([item], (accountId) => this.pathOf(accountId, 'trash'))[0], copy: copies[i] }))
  }

  private markDone(threads: { items: Item[] }[]): Moved[] {
    const notDone = threads.flatMap((t) => t.items).filter((i) => i.folder !== this.pathOf(i.accountId, 'archive'))
    return this.move(notDone, (accountId) => this.pathOf(accountId, 'archive'))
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
    'GET accounts/:id/storage': ({ path }) => ({ storage: this.storage[path.split('/')[1]] ?? null }),
    'PATCH accounts/:id': ({ path, body }) => {
      const account = this.accounts.find((a) => a.id === path.split('/')[1])
      if (!account) throw new Refusal('That account no longer exists.')
      this.accounts = this.accounts.map((a) => (a === account ? { ...a, ...body } : a))
      return this.accounts.find((a) => a.id === account.id)
    },
    'GET folders': () =>
      [...this.accounts.map((a) => a.id), ...(this.feedsOn() && this.feeds.length ? [FEEDS] : [])].map((id) => ({ accountId: id, folders: this.foldersOf(id), ...(this.labels[id] && { labels: this.labels[id] }) })),
    'POST categories': ({ body }) => void (this.labels[body.accountId] = [...(this.labels[body.accountId] ?? []), { name: body.name, color: body.color ?? null }]),
    'PATCH categories': ({ body }) => {
      this.labels[body.accountId] = this.labels[body.accountId].map((l) => (l.name === body.name ? { name: body.to ?? l.name, color: 'color' in body ? body.color : l.color } : l))
      if (body.to) this.mail = this.mail.map((m) => (m.accountId === body.accountId && m.labels?.includes(body.name) ? { ...m, labels: m.labels.map((l) => (l === body.name ? body.to : l)).sort() } : m))
    },
    'DELETE categories': ({ body }) => {
      this.labels[body.accountId] = this.labels[body.accountId].filter((l) => l.name !== body.name)
      this.mail = this.mail.map((m) => (m.accountId === body.accountId ? { ...m, labels: m.labels?.filter((l) => l !== body.name) } : m))
    },
    'POST folders': ({ body }) => {
      const path = [body.parent, body.name].filter(Boolean).join('/')
      if (this.foldersOf(body.accountId).some((f) => f.path === path)) throw new Refusal(`There is a folder “${path}” already.`)
      this.folders[body.accountId] = [...this.foldersOf(body.accountId), { path, name: body.name, role: null, parent: body.parent ?? null }]
      return { path }
    },
    'POST folders/done': ({ body }) => {
      this.folders[body.accountId] = [...this.foldersOf(body.accountId), { path: 'Archive', name: 'Archive', role: 'archive', parent: null }]
      return { path: 'Archive' }
    },
    'POST folders/color': ({ body }) => {
      this.folders[body.accountId] = this.foldersOf(body.accountId).map((f) => (f.path === body.path ? { ...f, color: body.color ?? undefined } : f))
      return {}
    },
    'POST folders/rename': ({ body }) => {
      const list = this.foldersOf(body.accountId)
      const folder = list.find((f) => f.path === body.path)!
      const parent = body.parent === undefined ? (folder.parent ?? null) : body.parent
      const to = [parent, body.name ?? folder.name].filter(Boolean).join('/')
      const inside = (p: string) => within(p, body.path, '/')
      const moved = list.filter((f) => inside(f.path)).map((f) => ({ from: f.path, to: to + f.path.slice(body.path.length) }))
      const after = (p: string) => moved.find((m) => m.from === p)?.to ?? p
      this.folders[body.accountId] = list.map((f) =>
        inside(f.path) ? { ...f, path: after(f.path), name: f.path === body.path ? (body.name ?? f.name) : f.name, parent: f.path === body.path ? parent : after(f.parent ?? '') } : f,
      )
      this.mail = this.mail.map((m) => (m.accountId === body.accountId && inside(m.folder) ? { ...m, folder: after(m.folder), id: listedId({ ...m, folder: after(m.folder) }) } : m))
      return { path: to, moved }
    },
    'GET folders/size': ({ params }) => {
      const inside = (p: string) => within(p, params.get('path')!, '/')
      return { folders: this.foldersOf(params.get('account')!).filter((f) => inside(f.path)).length, messages: this.mail.filter((m) => m.accountId === params.get('account') && inside(m.folder)).length }
    },
    'POST folders/delete': ({ body }) => {
      const inside = (p: string) => within(p, body.path, '/')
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
    'GET settings': () => this.settings,
    'GET desktop': (): Desktop => ({ ...NO_ABILITIES,...this.desktop }),
    'POST desktop/default-app': ({ body }) => (Object.assign(this.desktop, { [(body as { app: string }).app]: 'default' }), { mailApp: this.desktop.mailApp, calendarApp: this.desktop.calendarApp }),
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
            ...(this.shownSettings.identities[a.id] ?? []).map((i) => ({ ...i, source: 'manual' })),
          ],
        ]),
      ),
    'POST settings': ({ body }) => ((this.settings = { ...this.settings, ...body }), this.settings),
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
    'GET unread': (): Unread => {
      const accounts = Object.fromEntries(this.accounts.map((a) => [a.id, this.in('INBOX', a.id).filter((m) => !m.seen).length]))
      const items = this.mail.filter((m) => m.accountId === FEEDS && !m.seen)
      const feeds: Record<string, number> = { INBOX: items.length, today: items.filter((m) => this.inFeedView('today', m)).length, ...Object.fromEntries(this.feeds.map((f) => [f.id, items.filter((m) => m.folder === f.id).length])) }
      for (const f of this.feeds) if (f.folder) feeds[folderPath(f.folder)] = (feeds[folderPath(f.folder)] ?? 0) + feeds[f.id]
      const splits: Record<string, Record<string, number>> = {}
      for (const a of this.accounts) {
        const ids = splitsOf(this.shownSettings.searches, a.id).map((s) => s.id)
        if (ids.length) splits[a.id] = Object.fromEntries(['', ...ids].map((id) => [id, this.in('INBOX', a.id).filter((m) => !m.seen && this.splitOf(m) === id).length]))
      }
      const drafts = Object.fromEntries(this.accounts.map((a) => [a.id, this.in('Drafts', a.id).length]))
      const replies = Object.fromEntries(
        this.accounts.map((a) => [a.id, this.in('Drafts', a.id).filter((m) => m.parents.length).map((m) => ({ threadId: m.threadId, ids: m.parents }))]),
      )
      const shared = Object.fromEntries(
        this.accounts.map((a) => [a.id, Object.fromEntries(this.foldersOf(a.id).filter((f) => f.shared).map((f) => [f.path, this.in(f.path, a.id).filter((m) => !m.seen).length] as const).filter(([, n]) => n > 0))]),
      )
      return { total: Object.values(accounts).reduce((sum, n) => sum + n, 0), accounts, loud: accounts, splits, shared, drafts, replies, feeds }
    },
    'POST feeds': ({ body }) => {
      if (/nothing/.test(body.url)) throw new Refusal('There is no feed at nothing.example.')
      const followed = { id: `f${this.nextUid++}`, url: body.url, title: new URL(body.url).hostname }
      this.feeds.push(followed)
      return feed(followed)
    },
    'POST feeds/find': ({ body }) => {
      if (/nothing/.test(body.url)) throw new Refusal('There is no feed at nothing.example.')
      return this.offered[body.url] ?? [{ url: body.url, title: body.url, following: false }]
    },
    'PATCH feeds/:id': ({ path, body }) => {
      const id = path.split('/')[1]
      this.feeds = this.feeds.map((f) => (f.id === id ? { ...f, ...body, folder: 'folder' in body ? body.folder || null : f.folder } : f))
      return feed(this.feeds.find((f) => f.id === id)!)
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
      return {}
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
    'POST feeds/open': () => ({}),
    'GET templates': () => this.templateList(),
    'GET templates/:id': ({ path }) => {
      const template = this.templates.find((t) => t.id === path.split('/')[1])
      if (!template) throw new Refusal('That template no longer exists.', 404)
      return template
    },
    'POST templates': ({ body }) => {
      const name = snippetName(body.name)
      const before = this.templates.find((t) => t.name.toLowerCase() === name.toLowerCase())
      const { quote, inReplyTo, references, saved, remind, ...draft } = body.draft
      const template = { ...draft, id: before?.id ?? `t${this.nextUid++}`, name }
      this.templates = before ? this.templates.map((t) => (t === before ? template : t)) : [...this.templates, template]
      return this.templateList().find((t) => t.id === template.id)
    },
    'PATCH templates/:id': ({ path, body }) => {
      this.templates = this.templates.map((t) => (t.id === path.split('/')[1] ? { ...t, name: snippetName(body.name) } : t))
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
    'GET calendars/:id/colors': ({ path }) => this.eventColors[path.split('/')[1]] ?? [],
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
      return this.shownOccurrences().filter((o) => o.overlaps(from, to))
    },
    'GET occurrences/search': ({ params }) => {
      const words = (params.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      return this.shownOccurrences().filter((o) => words.length && words.every((w) => `${o.summary} ${o.location}`.toLowerCase().includes(w)))
    },
    'GET clashes': ({ params }) => {
      const [from, to] = [Date.parse(params.get('start')!), Date.parse(params.get('end')!)]
      return this.occurrences.filter((o) => !o.allDay && o.busy && o.uid !== params.get('uid') && o.overlaps(from, to))
    },
    'GET event/booking': ({ params }) => this.bookings[params.get('id') ?? ''] ?? null,
    'GET event': ({ params }): CalendarEvent => {
      const o = this.occurrences.find((x) => x.id === params.get('id'))
      if (!o) throw new Refusal('That event is no longer in the calendar.', 404)
      const calendar = this.calendars.find((c) => c.id === o.calendar)
      return new CalendarEvent({
        ...o,
        calendarName: calendar?.name ?? '',
        sequence: 0,
        description: '',
        cancelled: o.status === 'cancelled',
        organizer: null,
        attendees: [],
        url: null,
        meeting: this.meetings[o.id] ?? null,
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
      })
    },
    'GET tasks': () => ({ lists: this.taskLists, tasks: this.tasks, reminders: { here: this.appleReminders.here, shown: this.appleReminders.shown } }),
    'POST tasks/reminders': () => {
      if (!this.appleReminders.allowed) throw Object.assign(new Refusal('Allow Dispatch to see your Reminders in System Settings → Privacy & Security → Reminders.', 403), { privacy: true })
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
      const made: TaskFields = { id: `made${this.nextTask++}`, list: parent?.list ?? list ?? 'local', title: fields.title, notes: fields.notes ?? '', due: fields.due ?? null, remind: fields.remind ?? null, repeat: fields.repeat ?? null, important: Boolean(fields.important), done: fields.done ? new Date().toISOString() : null, parent: fields.parent ?? null, created: new Date(Date.now() + this.nextTask).toISOString(), attachments: [], mail: from ?? null }
      this.tasks.push(made)
      return made
    },
    'PATCH tasks/:id': ({ path, body }) => {
      const before = this.taskAt(path)
      const id = before.id
      const { done, list, ...fields } = body
      const after: TaskFields = { ...before, ...fields, ...(done !== undefined && { done: done ? (before.done ?? new Date().toISOString()) : null }), ...(list && { id: `made${this.nextTask++}`, list }) }
      this.tasks = this.tasks.map((t) => (t.id === id ? after : t.parent === id ? { ...t, parent: after.id, list: after.list } : t))
      if (done && !before.done && before.repeat) {
        const next: TaskFields = { ...before, id: `made${this.nextTask++}`, done: null, created: new Date().toISOString() }
        after.repeat = null
        this.tasks.push(next)
        return { ...after, next: next.id }
      }
      return after
    },
    'POST tasks/:id/files': ({ path, body }) => {
      const task = this.taskAt(path)
      task.attachments = [...task.attachments, { id: `file${this.nextTask++}`, name: body.filename, type: body.contentType, size: Math.floor((body.content.length * 3) / 4) }]
      return task
    },
    'DELETE tasks/:id/files/:file': ({ path }) => {
      const task = this.taskAt(path)
      const file = decodeURIComponent(path.split('/')[3])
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
    'POST tasks/lists': ({ body }) => {
      const made: TaskListFields = { ...this.taskLists.find((l) => l.source === 'local')!, id: `local:${this.nextTask++}`, name: body.name, color: body.color ?? null, hidden: false }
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
    'POST tasks/order': ({ body }) => {
      let last = Math.max(0, ...this.tasks.map((t) => t.position ?? 0))
      for (const t of this.tasks.filter((t) => t.position == null).sort((a, b) => a.created.localeCompare(b.created))) t.position = ++last
      const places = (body.ids as string[]).map((id) => this.tasks.find((t) => t.id === id)!.position!).sort((a, b) => a - b)
      ;(body.ids as string[]).forEach((id, i) => (this.tasks.find((t) => t.id === id)!.position = places[i]))
      return {}
    },
    'POST accounts/:id/tasks': ({ path }) => {
      const id = path.split('/')[1]
      const account = this.accounts.find((a) => a.id === id)!
      if (!this.taskAccess.includes(id)) throw Object.assign(new Refusal('Sign in again to let Dispatch see this account’s tasks.', 403), { access: account.kind, permission: 'tasks' })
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
    'POST event': ({ body }) => {
      this.changed.push({ made: body })
      const made = occurrence(body.summary, body.start, body.end, { calendar: body.calendar, location: body.location ?? '' })
      this.occurrences.push(made)
      return { id: made.id }
    },
    'PATCH event': ({ body }) => {
      this.changed.push({ changed: body })
      this.occurrences = this.occurrences.map((o) => (o.id === body.id ? { ...o, ...(body.summary != null && { summary: body.summary }), ...(body.start && { start: body.start, end: body.end }), ...(body.calendar && { calendar: body.calendar }), ...('color' in body && { color: body.color?.color ?? null }) } : o))
      return { id: body.id }
    },
    'DELETE event': ({ body }) => {
      this.changed.push({ deleted: body.id, which: body.which ?? null })
      const [gone] = this.occurrences.filter((o) => o.id === body.id)
      this.occurrences = this.occurrences.filter((o) => o !== gone)
      if (!gone) return { gone: null }
      this.goneEvents.set(gone.id, gone)
      return { gone: { calendar: gone.calendar, ics: gone.id, reminders: null } }
    },
    'POST event/restore': ({ body }) => {
      this.changed.push({ restored: body.ics })
      this.occurrences.push(this.goneEvents.get(body.ics)!)
      return {}
    },
    'POST event/answer': ({ body }) => {
      this.changed.push({ answered: body.id, answer: body.answer, ...(body.which === 'one' && { which: 'one' }) })
      this.occurrences = this.occurrences.map((o) => (o.id === body.id ? o.with({ answer: body.answer }) : o))
      return { answer: body.answer }
    },
    'GET messages': ({ params }) => {
      const messages = this.listed(params)
      if (this.pageSize === Infinity) return { messages, cursor: null, errors: this.errors }
      const after = Object.values(JSON.parse(params.get('cursor') ?? '{}'))[0]
      const from = after ? messages.findIndex((m) => m.id === after) + 1 : 0
      const page = messages.slice(from, from + this.pageSize)
      const left = messages.length - from - page.length
      return { messages: page, cursor: left ? { [params.get('account') ?? 'all']: page.at(-1)!.id } : null, errors: this.errors, left }
    },
    'GET where': ({ params }) => {
      const copies = this.mail.filter((m) => m.messageId === params.get('messageId') && (!params.get('account') || m.accountId === params.get('account')))
      const inInbox = (m: Summary) => this.foldersOf(m.accountId).some((f) => f.role === 'inbox' && f.path === m.folder)
      const m = copies.find(inInbox) ?? copies[0]
      const place = m && this.foldersOf(m.accountId).find((f) => f.path === m.folder)
      return m ? { ...m, ...(place && { place }) } : null
    },
    'GET every': ({ params }) => ({ messages: this.listed(params), errors: this.errors }),
    'GET message': ({ params }) => this.messageOf(this.found(params)),
    'GET attachments': ({ params }) =>
      this.messageOf(this.found(params)).attachments.map(({ filename, contentType, size }) => ({ filename, contentType, size, content: btoa(`Content of ${filename}`) })),
    'POST conversation': ({ body }) => {
      const { accountId, folder, threadId, ids } = body as { accountId: string; folder: string; threadId: string | null; ids: string[] }
      if (accountId === FEEDS) return []
      return this.mail
        .filter((m) => m.accountId === accountId && [folder, 'INBOX', 'Sent', 'Archive', 'Drafts'].includes(m.folder) && inThread(m, threadId, ids))
        .sort(oldestFirst)
    },
    'POST conversation/trashed': ({ body }) => {
      const { accountId, folder, threadId, ids } = body as { accountId: string; folder: string; threadId: string | null; ids: string[] }
      return folder === 'Trash' ? [] : this.mail.filter((m) => m.accountId === accountId && m.folder === 'Trash' && !m.draft && inThread(m, threadId, ids))
    },
    'POST sizes': ({ body }) => {
      const sizes: Record<string, number> = {}
      for (const { key, accountId, folder, threadId, ids } of body.conversations as { key: string; accountId: string; folder: string; threadId: string | null; ids: string[] }[]) {
        sizes[key] = this.mail.filter((m) => m.accountId === accountId && !m.draft && [folder, 'INBOX', 'Sent', 'Archive'].includes(m.folder) && inThread(m, threadId, ids)).length
      }
      return { sizes }
    },
    'GET draft': ({ params }) => {
      const m = this.found(params)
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
    'POST drafts/delete': ({ body }) => {
      const gone = (body.items as Item[]).flatMap((i) => this.mail.filter((m) => m.accountId === i.accountId && m.folder === i.folder && m.uid === i.uid))
      this.mail = this.mail.filter((m) => !gone.includes(m))
      const undo = `u${this.nextUid++}`
      this.discarded.set(undo, gone)
      return { undo }
    },
    'POST drafts/undelete': ({ body }) => {
      const back = (this.discarded.get(body.undo) ?? []).map((m) => {
        const uid = this.nextUid++
        return { ...m, uid, id: listedId({ ...m, uid }) }
      })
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
      const flagged = (m: Summary) => body.items.some((i: Item) => i.accountId === m.accountId && (i.folder === m.folder || m.accountId === FEEDS) && i.uid === m.uid)
      this.mail = this.mail.map((m) => (flagged(m) ? { ...m, [name]: body.value } : m))
    },
    'POST read-all': ({ body }) => {
      const folder = body.folder ?? 'INBOX'
      const marked = this.listed(new URLSearchParams({ account: body.accountId, folder })).filter((m) => !m.seen)
      this.mail = this.mail.map((m) => (marked.includes(m) ? { ...m, seen: true } : m))
      return { items: marked.map((m) => ({ accountId: m.accountId, folder, uid: m.uid })) }
    },
    'POST refresh': () => ({}),
    'POST labels': ({ body }) => {
      const inIt = (m: Summary) =>
        m.accountId === body.accountId &&
        body.conversations.some((c: { threadId: string | null; ids: string[] }) => (c.threadId ? m.threadId === c.threadId : c.ids.includes(m.messageId ?? '')))
      this.mail = this.mail
        .filter((m) => !(inIt(m) && body.remove.includes(m.folder)))
        .map((m) => (inIt(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...body.add])].filter((l) => !body.remove.includes(l)).sort() } : m))
    },
    'POST copy': ({ body }) => ({ undo: this.copy(body.items, body.to) }),
    'POST move': ({ body }) => {
      const to = typeof body.to === 'string' ? { role: body.to } : body.to
      const { stay = [], leave = [] } = Object.groupBy(body.items as Item[], (i) => (to.accountId && i.accountId !== to.accountId ? 'leave' : 'stay'))
      const across = this.moveAcross(leave, to)
      const items = stay.flatMap((i) => {
        const gmail = this.accounts.find((a) => a.id === i.accountId)?.kind === 'google'
        const role = this.foldersOf(i.accountId).find((f) => f.path === i.folder)?.role
        if (!gmail || to.role !== 'archive' || to.path || role === 'inbox' || role === 'snoozed') return [i]
        const copy = this.mail.find((m) => m.accountId === i.accountId && m.folder === 'INBOX' && m.messageId === i.messageId)
        return copy ? [{ ...i, folder: 'INBOX', uid: copy.uid }] : []
      })
      return { undo: [...across, ...this.move(items, (accountId) => to.path ?? this.pathOf(accountId, to.role) ?? (to.role === 'archive' ? this.pathOf(accountId, 'all') : undefined))] }
    },
    'POST restore': ({ body }) => {
      const back = (move: Omit<Moved, 'copy'>) => move.messages.map((m) => ({ accountId: move.accountId, folder: move.to, was: m.was, uid: this.relocate(move.accountId, move.from, m.uid!, move.to) }))
      const moves = body.moves as Moved[]
      for (const { copy } of moves) if (copy) back(copy)
      return { restored: moves.flatMap(back) }
    },
    'POST files/delete': ({ body }) => {
      const { item, files } = body as { item: Item; files: number[] }
      const whole = this.mail.find((m) => m.accountId === item.accountId && m.folder === item.folder && m.uid === item.uid)!
      const uid = this.nextUid++
      const [original] = this.move([item], (accountId) => this.pathOf(accountId, 'trash'))
      this.mail.push({ ...whole, uid, id: listedId({ ...item, uid }), files: whole.files!.map((file, i) => (files.includes(i) ? { name: `${file.name} (deleted).txt`, size: 40, type: 'text/plain' } : file)) })
      return { original, copy: { ...item, uid } }
    },
    'POST files/undelete': ({ body }) => {
      const { original, copy } = body as Resaved
      for (const m of original.messages) this.relocate(original.accountId, original.from, m.uid!, original.to)
      this.move([copy], (accountId) => this.pathOf(accountId, 'trash'))
      return {}
    },
    'POST snooze': ({ body }) => {
      const undo: Moved[] = []
      for (const { items } of body.threads as { items: Item[] }[]) {
        const snoozed = this.pathOf(items[0].accountId, 'snoozed') ?? 'Snoozed'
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
    'GET encryption': () => ({ method: null, missing: [], problem: null }),
    'GET outbox': () => this.outbox,
    'POST outbox/cancel': ({ body }) => {
      if (!this.outbox.waiting.some((w) => w.id === body.id)) throw new Refusal('That is done already.', 404)
      this.outbox.waiting = this.outbox.waiting.filter((w) => w.id !== body.id)
      return {}
    },
    'POST outbox/retry': () => ({ offline: this.outbox.offline, cutOff: this.outbox.cutOff }),
    'POST unsubscribe': ({ body }) => this.unsubscribe(body),
    'GET reminders': () => this.reminders,
    'POST unremind': ({ body }) => {
      if (!this.reminders.some((r) => r.id === body.id)) throw new Refusal('That reminder has gone already.', 404)
      this.reminders = this.reminders.filter((r) => r.id !== body.id)
    },
    'GET downloading': () => this.downloading,
    'GET muted': () => this.muted,
    'POST mute': ({ body }) => {
      const threads = body.threads as { items: Item[]; ids: string[]; threadId: string | null; subject?: string }[]
      this.muted = [...this.muted, ...threads.map((t) => ({ id: `mute-${this.nextUid++}`, accountId: t.items[0].accountId, threadId: t.threadId, ids: [...t.ids], subject: t.subject ?? '' }))]
      return { undo: this.markDone(threads) }
    },
    'POST mute-list': ({ body }) => {
      const list = body.list as MutedList
      this.muted = [...this.muted, { id: `mute-${this.nextUid++}`, accountId: list.accountId, threadId: null, ids: [], list: list.id, subject: list.name ?? list.id }]
      return { undo: this.markDone(body.threads as { items: Item[] }[]) }
    },
    'POST unmute': ({ body }) => {
      const ids = (body.threads as { ids: string[] }[]).flatMap((t) => t.ids)
      this.muted = this.muted.filter((e) => !e.ids.some((id) => ids.includes(id)))
    },
    'POST unmute-list': ({ body }) => {
      const list = body.list as MutedList
      this.muted = this.muted.filter((e) => e.accountId !== list.accountId || e.list !== list.id)
    },
    'GET source': ({ params }) => {
      const { subject } = this.found(params)
      return { source: `Subject: ${subject}\r\n\r\nText of ${subject}` }
    },
  }
}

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

export function emit(event: object) {
  act(() => FakeEvents.current?.onmessage?.({ data: JSON.stringify(event) }))
}

export function dropEvents() {
  act(() => FakeEvents.current?.onerror?.())
  return { reconnect: () => act(() => FakeEvents.current?.onopen?.()) }
}
