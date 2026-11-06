import { phrase } from './i18n'

import type { Account } from '../../server/api/accounts.js'
import type { StreamPart } from '../../server/api/ai.js'
import type { Person, Summary } from '../../server/api/mail.js'
import type { All, Answer, Args, At, Body, Lines, Params, Streams } from '../../server/api/routes.js'

// Re-exports the route types from server/api/ for the window's code.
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
export type { Booking, CalendarEvent, CalendarInfo, EventDraft, EventFile, EventKind, FreeBusy, Invite, Occurrence, Rsvp, Span, Which } from '../../server/api/calendar.js'
export type { Attachment, ClosedLink, Draft, KeptDraft, Outbox, Saved, Sent, Template, TemplateInfo } from '../../server/api/compose.js'
export type { Desktop, ShortcutsMessage, Unread } from '../../server/api/desktop.js'
export type { Feed, Imported, Offered } from '../../server/api/feeds.js'
export type { Reminder, Scheduled } from '../../server/api/later.js'
export type { BookingChanges, BookingLink, BookingSettings, BookingState, FreeTimes, ServerState } from '../../server/api/link.js'
export type {
  Appointment,
  Audience,
  AutoReply,
  AutoReplyState,
  Booked,
  BookedEvent,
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
  Restaurant,
  Summary,
  Ticket,
  Train,
} from '../../server/api/mail.js'
export type { AccountContacts, AddressBook, Contact, ContactGroup, Correspondent, DirectoryPerson, DuplicateGroup, GroupAddress, GroupPlace, NewAddressBook, PersonFile, PersonInfo, Whereabouts } from '../../server/api/people.js'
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

/** The account ID that feeds use in views, summaries, and the per-account folder and unread counts. */
export const FEEDS = 'feeds'
/** Contacts, shown in the sidebar as a view of its own beside the accounts and feeds. */
export const CONTACTS = 'contacts'

// The window that opens the UI passes the server's token once in the URL; it is kept for the session and removed from the address.
const token = new URLSearchParams(location.search).get('token') ?? sessionStorage.getItem('token') ?? ''
sessionStorage.setItem('token', token)
/** Set in a draft's own window: the ID the server knows the window by (kept in the address). See ComposeWindow. */
export const draftWindow = new URLSearchParams(location.search).get('window')
/** True in the menu bar icon's popover, which lists the newest unread mail (kept in the address). See MenuBar. */
export const menubarWindow = new URLSearchParams(location.search).get('menubar') === '1'
/** Set in the main windows: the ID the server knows each by, to address one window (kept in the address). */
export const mainWindow = new URLSearchParams(location.search).get('main')
/**
 * True in a window opened at one thing (a conversation, the calendar, Tasks, People or a folder): it shows only that,
 * without the sidebar (kept in the address).
 */
export const focusedWindow = Boolean(mainWindow) && new URLSearchParams(location.search).get('focus') === '1'
history.replaceState(
  null,
  '',
  draftWindow
    ? `${location.pathname}?window=${encodeURIComponent(draftWindow)}`
    : menubarWindow
      ? `${location.pathname}?menubar=1`
    : mainWindow
      ? `${location.pathname}?main=${encodeURIComponent(mainWindow)}${focusedWindow ? '&focus=1' : ''}`
      : location.pathname,
)

/** Sends the request for `route` to `url` with the token, posting `json` or `bytes`; an error response throws with the server's message and extra fields. */
async function request(route: keyof All, url: string, { json, bytes, signal }: { json?: unknown; bytes?: BodyInit; signal?: AbortSignal } = {}): Promise<Response> {
  const response = await fetch(url, {
    method: route.split(' ')[0],
    headers: { 'x-dispatch-token': token, 'content-type': bytes === undefined ? 'application/json' : 'application/octet-stream' },
    body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
    signal,
  })
  if (response.ok) return response
  const data = await response.json().catch(() => ({}))
  // Extra error fields: `access` means Google or Microsoft hasn't granted the permission yet (signing in again for
  // `permission` may fix it, for `accountId` when several accounts could be asked). `servers` means the server being
  // added is missing or doesn't answer, so its settings need checking. `privacy` means macOS refused and only System
  // Settings → Privacy & Security can allow it now. `needs` is what must happen before dictation can start.
  throw Object.assign(new Error(data.error ?? `${response.status} ${response.statusText}`), {
    access: data.access as Account['kind'] | undefined,
    permission: data.permission as string | undefined,
    accountId: data.accountId as string | undefined,
    servers: data.servers as boolean | undefined,
    privacy: data.privacy as boolean | undefined,
    needs: data.needs as string | undefined,
  })
}

/** A route's path with its `:params` filled in, plus the query string when `asked` is given. */
function address(route: keyof All, params: Record<string, string> = {}, asked?: Record<string, string | number | undefined>) {
  const path = route.split(' ')[1].replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]))
  return asked ? `${path}?${query(asked)}` : path
}

/** Splits a route's arguments into path params (empty when the route has none) and the query or body that follows. */
const partsOf = (route: keyof All, args: unknown[]) => (/:\w/.test(route) ? args : [{}, ...args]) as [Record<string, string>, unknown?]

/**
 * The address of a route (named as in the server's routes), given its path params if it has any, then its query.
 * Addresses the page fetches itself (images, downloads) carry no token; the server's cookie replaces it.
 */
export function urlOf<K extends keyof All>(route: K, ...args: At<K>): string {
  const [params, asked] = partsOf(route, args)
  return address(route, params, asked as Record<string, string | undefined> | undefined)
}

/**
 * Calls a route by name, as in server/api/routes.d.ts ('PATCH /api/tasks/:id'), given its path params if it has any,
 * then the query for a GET or the body otherwise; resolves to the response body.
 */
export async function call<K extends keyof All>(route: K, ...args: Args<K>): Promise<Answer<K>> {
  const [params, given] = partsOf(route, args)
  const response = route.startsWith('GET ')
    ? await request(route, address(route, params, given as Record<string, string | undefined> | undefined))
    : await request(route, address(route, params), { json: given ?? {} })
  return response.json().catch(() => ({}))
}

/** Passes each JSON line of a streamed response to `onLine` until the stream ends or `signal` aborts. */
async function eachLine<L>(response: Response, signal: AbortSignal, onLine: (line: L) => void): Promise<void> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines.filter((l) => l.trim())) onLine(JSON.parse(line) as L)
    if (done) return
  }
}

/**
 * Reads a streamed AI route such as /api/ai/write, one JSON line at a time: `onText` receives each piece of text and
 * the whole line, which may carry more; a line with `error` throws. Aborting `signal` stops the stream, and the server
 * stops the model.
 */
export async function apiStream<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onText: (text: string, part: Lines<K>) => void): Promise<void> {
  await eachLine<StreamPart>(await request(route, address(route), { json: body, signal }), signal, (part) => {
    if (part.error) throw Object.assign(new Error(part.error), { part })
    onText(part.text ?? '', part as Lines<K>)
  })
}

/**
 * Reads a streamed route such as dictation's, one JSON line at a time, passing every line to `onLine` (error lines too,
 * since a session continues after a phrase that wasn't recognised). A refused request throws, with `needs` naming what
 * must happen first.
 */
export async function apiLines<K extends Streams>(route: K, body: Body<K>, signal: AbortSignal, onLine: (line: Lines<K>) => void): Promise<void> {
  await eachLine(await request(route, address(route), { json: body, signal }), signal, onLine)
}

/** Posts raw bytes (such as a chunk of dictation audio) to the route, given its path params. */
export async function apiBytes<K extends keyof All>(route: K, params: Params<K>, bytes: ArrayBuffer): Promise<void> {
  await request(route, address(route, params), { bytes })
}

/** Posts `body` and returns the file the server generates from it, such as a PDF. */
export async function apiFile<K extends keyof All>(route: K, body: Body<K>): Promise<Blob> {
  return (await request(route, address(route), { json: body })).blob()
}

/** The folder colors, taken from Gmail's label colors: `color` is Gmail's value, `shown` is the stronger one Dispatch draws so it reads on white. */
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

/** The color to draw for a folder color: the stronger variant for a known one, else the color itself. */
export const shownColor = (color?: string) => (color ? (FOLDER_COLORS.find((c) => c.color === color)?.shown ?? color) : undefined)

export const query = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString()

/** Has the server set the cookie that replaces the token in addresses the page fetches itself; call before the first such fetch. */
export const openSession = () => call('POST /api/session').catch(() => {})

export const taskFileUrl = (id: string) => urlOf('GET /api/tasks/files/:file', { file: id })

export const attachmentUrl = (m: Summary, index: number) =>
  urlOf('GET /api/attachment', { account: m.accountId, folder: m.folder, uid: String(m.uid), index: String(index) })

/** A picture of an attachment's first page, which only the app makes. */
export const thumbnailUrl = (m: Summary, index: number) =>
  urlOf('GET /api/thumbnail', { account: m.accountId, folder: m.folder, uid: String(m.uid), index: String(index) })

/** Fetches a message as an .eml file before saving, so a failure shows its error instead of being saved as a file; named by the server after the subject. */
export async function emlFile(m: Summary): Promise<{ blob: Blob; name: string }> {
  const response = await request('GET /api/eml', urlOf('GET /api/eml', { account: m.accountId, folder: m.folder, uid: String(m.uid) }))
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  const name = encoded ? decodeURIComponent(encoded) : (/filename="([^"]*)"/i.exec(disposition)?.[1] ?? 'Message.eml')
  return { blob: await response.blob(), name }
}
/** The address of a folder as an mbox file named `name`. */
export const mboxUrl = (folder: { account: string; folder: string; name: string }) => urlOf('GET /api/mbox', folder)

/**
 * Prepares these messages as a downloadable mbox named `name`, or with `eml` a single message as .eml. The messages
 * are posted to the server first, since there may be more than a URL can name; the returned url works once `ready`
 * resolves. It needs no token or cookie, so the Finder can fetch mail dragged out to it, and it can be read only once.
 */
export function handOver(messages: Summary[], name: string, { eml = false } = {}) {
  const selection = crypto.randomUUID()
  const ready = call('POST /api/mbox', { selection, items: messages.map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid })) })
  return { url: `${location.origin}${eml ? urlOf('GET /api/eml', { selection }) : urlOf('GET /api/mbox', { selection, name })}`, ready }
}

/**
 * Imports a mail file (.eml, .emlx, mbox, or Outlook's .pst or .olm) into a folder. Returns how many messages were
 * imported, already there or refused, and for Outlook files the folder created and the subfolder that got the most.
 */
export async function importMail(account: string, folder: string, file: File): Promise<Answer<'POST /api/import'>> {
  const response = await request('POST /api/import', urlOf('POST /api/import', { account, folder, name: file.name }), { bytes: file })
  return response.json().catch(() => ({}))
}

/** The picture of the person with `address` if one of the accounts knows it; otherwise the server answers 404. */
export const pictureUrl = (address: string) => urlOf('GET /api/picture', { address })
/** A feed's site icon; `version` (from the feed list) busts the cache when the icon changes. */
export const feedIconUrl = (id: string, version: string) => urlOf('GET /api/feeds/:id/icon', { id }, { v: version })
/** The icon of the page a feed item links to. */
export const feedPageIconUrl = (uid: number) => urlOf('GET /api/feeds/items/:uid/icon', { uid: String(uid) })
/** The subscriptions as an OPML file to save. */
export const opmlUrl = () => urlOf('GET /api/feeds/opml')
/** The settings as a file to import on another Mac; see server/settings-file.ts. */
export const settingsFileUrl = () => urlOf('GET /api/settings/file')

/** Server-sent events: new mail, a clicked notification, and so on. */
export const events = (window?: string) => new EventSource(urlOf('GET /api/events', window ? { window } : mainWindow ? { main: mainWindow } : {}))

export const itemOf = (m: Summary) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })

/** The account's full display name: its label, else its address. */
export const accountName = (a: Account) => a.label || a.email

/** The account's short display name: its label, else its domain, or its address when another account shares the domain. */
export function shortName(a: Account, accounts: Account[]) {
  if (a.label) return a.label
  const domain = a.email.split('@')[1]
  return accounts.filter((b) => b.email.endsWith(`@${domain}`)).length > 1 ? a.email : domain
}

export const displayName = (p: Person) => p.name || p.address || 'Unknown'
export const formatPerson = (p: Person) => (p.name ? `${/[,;:@<>"()[\]\\]/.test(p.name) ? `"${p.name.replace(/(["\\])/g, '\\$1')}"` : p.name} <${p.address}>` : (p.address ?? ''))
