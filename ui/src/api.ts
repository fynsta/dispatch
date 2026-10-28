import { phrase } from './i18n'

import type { Account } from '../../server/api/accounts.js'
import type { StreamPart } from '../../server/api/ai.js'
import type { Person, Summary } from '../../server/api/mail.js'
import type { All, Answer, Args, Body, Lines, Params, Streams } from '../../server/api/routes.js'

// What the routes are given and answer, as server/api/ has them, for the window's code to name.
export type { Updates } from '../../server/events.js'
export type { Answer } from '../../server/api/routes.js'
export type { Account, Certificate, Discovery, Identity, KeychainIdentity, NewAccount, Permission, PgpKey, Server } from '../../server/api/accounts.js'
export type {
  AiCatalog,
  AiChanges,
  AiProvider,
  AiState,
  AskRequest,
  Found,
  StreamPart,
  SummaryRequest,
  TaskSuggestion,
  TranslateRequest,
  WriteRequest,
} from '../../server/api/ai.js'
export type { CalendarEvent, CalendarInfo, EventDraft, Invite, Occurrence, Rsvp, Which } from '../../server/api/calendar.js'
export type { Attachment, ClosedLink, Draft, KeptDraft, Outbox, Saved, Sent, Template, TemplateInfo } from '../../server/api/compose.js'
export type { Desktop, ShortcutsMessage, Unread } from '../../server/api/desktop.js'
export type { Feed, Imported } from '../../server/api/feeds.js'
export type { Reminder, Scheduled } from '../../server/api/later.js'
export type { BookingChanges, BookingLink, BookingSettings, BookingState, FreeTimes, ServerState } from '../../server/api/link.js'
export type {
  Audience,
  AutoReply,
  AutoReplyState,
  Bounce,
  Cursor,
  DraftReply,
  Filter,
  Filters,
  Flight,
  FilterThen,
  FilterWhen,
  Folder,
  FolderSize,
  Hotel,
  Keeper,
  ListOrder,
  MailingList,
  Message,
  Moved,
  Muted,
  Page,
  Person,
  Receipt,
  Summary,
} from '../../server/api/mail.js'
export type { AccountContacts, AddressBook, Contact, ContactGroup, Correspondent, DirectoryPerson, GroupAddress, GroupPlace, NewAddressBook, PersonFile, PersonInfo } from '../../server/api/people.js'
export type { Appearance, FeedClick, Notifications, SavedSearch, Settings, SettingsImported, Sizes, Snippet } from '../../server/api/settings.js'
export type { GoneTask, ListFields, Task, TaskFields, TaskFile, TaskList, TaskMail } from '../../server/api/tasks.js'
export type { LinkSafety, Security } from '../../server/api/trust.js'
export type {
  DownloadLine,
  Heard,
  ListenLine,
  ListenRequest,
  ModelStatus,
  SpeechProvider,
  VoiceChanges,
  VoiceDownload,
  VoiceEngine,
  VoiceLanguage,
  VoiceSession,
  VoiceState,
} from '../../server/api/voice.js'

/** The ID the feeds go by where an account's would: in views, summaries and the folders and unread counts by account. */
export const FEEDS = 'feeds'
/** Contacts, which the sidebar shows as a view of its own, beside the accounts and feeds. */
export const CONTACTS = 'contacts'

// The window that opens the UI passes the server's token once in the URL; it is kept for the session and dropped from the address.
const token = new URLSearchParams(location.search).get('token') ?? sessionStorage.getItem('token') ?? ''
sessionStorage.setItem('token', token)
/** In a draft's window of its own, the ID the server knows the window by; it stays in the address. See ComposeWindow. */
export const draftWindow = new URLSearchParams(location.search).get('window')
/** In the app's main windows, the ID the server knows each by, to tell one alone what to do; it stays in the address too. */
export const mainWindow = new URLSearchParams(location.search).get('main')
/**
 * A window opened at one thing, a conversation, the calendar, Tasks, People or a folder: it shows that alone, without the
 * sidebar; kept in the address too.
 */
export const focusedWindow = Boolean(mainWindow) && new URLSearchParams(location.search).get('focus') === '1'
history.replaceState(
  null,
  '',
  draftWindow
    ? `${location.pathname}?window=${encodeURIComponent(draftWindow)}`
    : mainWindow
      ? `${location.pathname}?main=${encodeURIComponent(mainWindow)}${focusedWindow ? '&focus=1' : ''}`
      : location.pathname,
)

/** Asks the server at `path`, under /api/, as `call` names it. */
async function api<T = unknown>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  // `access`: Google or Microsoft has not allowed what was asked yet; signing in again for `permission` may. `servers`: a
  // server being added isn't there or doesn't answer, so its settings are what to check. `privacy`: macOS refused what
  // was asked, which only System Settings → Privacy & Security allows now.
  if (!response.ok) throw Object.assign(new Error(data.error ?? `${response.status} ${response.statusText}`), {
      access: data.access as Account['kind'] | undefined,
      permission: data.permission as string | undefined,
      servers: data.servers as boolean | undefined,
      privacy: data.privacy as boolean | undefined,
    })
  return data as T
}

/**
 * Calls a route by its name as the server has it, 'PATCH /api/tasks/:id' (server/api/routes.d.ts), with what its path's
 * parts are, if it has some, then for a GET its query, else its body; resolves to what it answers.
 */
export function call<K extends keyof All>(route: K, ...args: Args<K>): Promise<Answer<K>> {
  const [method] = route.split(' ')
  const given: unknown[] = [...args]
  const at = where(route, (/:\w/.test(route) ? given.shift() : {}) as Record<string, string>)
  if (method !== 'GET') return api(at, given[0] ?? {}, method)
  const asked = given[0] as Record<string, string | number | undefined> | undefined
  return api(asked ? `${at}?${query(asked)}` : at, undefined, method)
}

/** A route's address under /api/, its path's parts filled in. */
const where = (route: keyof All, params: Record<string, string> = {}) =>
  route
    .split(' ')[1]
    .replace(/^\/api\//, '')
    .replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))

/**
 * What the server writes as it comes, a line of JSON each, as /api/ai/write and the other AI routes answer: `onText` gets
 * each piece of text, and with it the whole line, which may say more; { error } throws. Aborting `signal` stops it, and the
 * server stops the model.
 */
export async function apiStream<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onText: (text: string, part: Lines<K>) => void): Promise<void> {
  const response = await fetch(`/api/${where(route)}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines.filter((l) => l.trim())) {
      const part = JSON.parse(line) as StreamPart
      if (part.error) throw new Error(part.error)
      onText(part.text ?? '', part as Lines<K>)
    }
    if (done) return
  }
}

/**
 * Each line of JSON the server writes as it comes, as dictation's routes answer, to `onLine`, errors among them: a session
 * goes on after a phrase that wasn't heard. A refusal throws, with what must happen first as `needs`.
 */
export async function apiLines<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onLine: (line: Lines<K>) => void): Promise<void> {
  const response = await fetch(`/api/${where(route)}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!response.ok) {
    const refused = await response.json().catch(() => ({}))
    throw Object.assign(new Error(refused.error ?? `${response.status} ${response.statusText}`), { needs: refused.needs })
  }
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines.filter((l) => l.trim())) onLine(JSON.parse(line) as Lines<K>)
    if (done) return
  }
}

/** Posts bytes as they are, such as a piece of dictation's audio, to the route with those parts of its path. */
export async function apiBytes<K extends keyof All>(route: K, params: Params<K>, bytes: ArrayBuffer): Promise<void> {
  const response = await fetch(`/api/${where(route, params)}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' }, body: bytes })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
}

/** A file the server makes, such as a PDF, from what is posted. */
export async function apiFile<K extends keyof All>(route: K, body: Body<K>): Promise<Blob> {
  const response = await fetch(`/api/${where(route)}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  return response.blob()
}

/** The colors a folder can have, as Gmail has them for labels: `color` is Gmail's, `shown` what Dispatch draws, stronger so it reads on white. */
export const FOLDER_COLORS = [
  { color: '#fb4c2f', shown: '#e03a22', name: phrase('Red') },
  { color: '#ffad47', shown: '#f08a00', name: phrase('Orange') },
  { color: '#fad165', shown: '#e5a800', name: phrase('Yellow') },
  { color: '#16a766', shown: '#0f9d58', name: phrase('Green') },
  { color: '#2da2bb', shown: '#1a8fa6', name: phrase('Teal') },
  { color: '#4a86e8', shown: '#2f6fe0', name: phrase('Blue') },
  { color: '#a479e2', shown: '#8a4fd6', name: phrase('Purple') },
  { color: '#f691b3', shown: '#e8548a', name: phrase('Pink') },
  { color: '#999999', shown: '#7a7a7a', name: phrase('Gray') },
]

/** A folder's color as drawn: the stronger one for a color it can have, else the color itself. */
export const shownColor = (color?: string) => (color ? (FOLDER_COLORS.find((c) => c.color === color)?.shown ?? color) : undefined)

export const query = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString()

/** Has the server set the cookie that stands in for the token in addresses the page fetches by itself; before the first. */
export const openSession = () => fetch('/api/session', { method: 'POST', headers: { 'x-dispatch-token': token } }).catch(() => {})

// Addresses the page fetches by itself go without the token: the server's cookie stands in for it.
export const taskFileUrl = (id: string) => `/api/tasks/files/${encodeURIComponent(id)}`

export const attachmentUrl = (m: Summary, index: number) =>
  `/api/attachment?${query({ account: m.accountId, folder: m.folder, uid: m.uid, index })}`

/**
 * A message as an .eml file to save, named after its subject. With `key`, the server's key for mail dragged out to the
 * Finder, it is a whole address the browser fetches without the cookie.
 */
export const emlUrl = (m: Summary, key?: string) =>
  `${key ? location.origin : ''}/api/eml?${query({ account: m.accountId, folder: m.folder, uid: m.uid, key })}`
/**
 * A message as an .eml file, fetched before it is saved, so that an error says why rather than being saved as a file;
 * named as the server names it, after its subject.
 */
export async function emlFile(m: Summary): Promise<{ blob: Blob; name: string }> {
  const response = await fetch(emlUrl(m))
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  const name = encoded ? decodeURIComponent(encoded) : (/filename="([^"]*)"/i.exec(disposition)?.[1] ?? 'Message.eml')
  return { blob: await response.blob(), name }
}
/** A folder as an mbox file to save, named `name`; `key` as for emlUrl. */
export const mboxUrl = (of: { account: string; folder: string; name: string }, key?: string) =>
  `${key ? location.origin : ''}/api/mbox?${query({ ...of, key })}`

/**
 * These messages as an mbox file to save, named `name`; `key` as for emlUrl. They are handed to the server first, as
 * there may be more than an address can name: the address has them once `ready` has.
 */
export function mboxOf(messages: Summary[], name: string, key?: string) {
  const selection = crypto.randomUUID()
  const ready = call('POST /api/mbox', { selection, items: messages.map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid })) })
  return { url: `${key ? location.origin : ''}/api/mbox?${query({ selection, name, key })}`, ready }
}

/**
 * Imports a file of mail, .eml, .emlx, mbox, or Outlook's .pst or .olm, into a folder; says how many messages went in,
 * were there already or were refused, and for Outlook's, the folder made for it and the one in it that took the most.
 */
export async function importMail(account: string, folder: string, file: File): Promise<Answer<'POST /api/import'>> {
  const response = await fetch(`/api/import?${query({ account, folder, name: file.name })}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' }, body: file })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? `${response.status} ${response.statusText}`)
  return data
}

/** The picture of whoever has `address`, where one of the Google accounts knows it; else the server answers 404. */
export const pictureUrl = (address: string) => `/api/picture?${query({ address })}`
/** A feed's site's icon, by the version `list` gives, so that a new one is fetched anew. */
export const feedIconUrl = (id: string, version: string) =>
  `/api/feeds/${encodeURIComponent(id)}/icon?${query({ v: version })}`
/** The icon of the page a feed item links to. */
export const feedPageIconUrl = (uid: number) => `/api/feeds/items/${uid}/icon`
/** The feeds as an OPML file to save. */
export const opmlUrl = () => `/api/feeds/opml`
/** The settings as a file to take to another Mac; see server/settings-file.js. */
export const settingsFileUrl = () => `/api/settings/file`

/** The server's news as it happens: new mail, and a notification clicked. */
export const events = (window?: string) => new EventSource(`/api/events?${query(window ? { window } : mainWindow ? { main: mainWindow } : {})}`)

export const itemOf = (m: Summary) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })

/** The colors an account can have, as hues, which the avatars' saturation and lightness make fit either scheme. */
export const COLORS = [
  { hue: 215, name: phrase('Blue') },
  { hue: 185, name: phrase('Teal') },
  { hue: 145, name: phrase('Green') },
  { hue: 45, name: phrase('Yellow') },
  { hue: 25, name: phrase('Orange') },
  { hue: 355, name: phrase('Red') },
  { hue: 320, name: phrase('Pink') },
  { hue: 265, name: phrase('Purple') },
]

/** An account's hue: the one picked for it, else one of the colors chosen by its ID, so it stays the same. */
export const hueOf = (a: Account) => a.color ?? COLORS[[...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % COLORS.length, 0)].hue

/** What an account is called where there is room: its label, else its address. */
export const accountName = (a: Account) => a.label || a.email

/** What an account is called where there is little: its label, else its domain, or its address when another account shares the domain. */
export function shortName(a: Account, accounts: Account[]) {
  if (a.label) return a.label
  const domain = a.email.split('@')[1]
  return accounts.filter((b) => b.email.endsWith(`@${domain}`)).length > 1 ? a.email : domain
}

export const displayName = (p: Person) => p.name || p.address || 'Unknown'
export const formatPerson = (p: Person) => (p.name ? `${/[,;:@<>"()[\]\\]/.test(p.name) ? `"${p.name.replace(/(["\\])/g, '\\$1')}"` : p.name} <${p.address}>` : (p.address ?? ''))
