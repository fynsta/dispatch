import { CONTACTS, FEEDS, type Account, type EventDraft, type Folder, type Identity } from './api'
import { addDays, dayKey, startOfDay, type Mode } from './calendar/calendar'
import { ROLE_NAMES, roleName } from './mail/folders'
import { t } from './i18n'
import { parseMailto, type MailLink } from './compose/mailto'
import { TOGETHER, type View } from './mail/Sidebar'
import { TASK_MODES, type TaskMode } from './tasks/tasks'

/**
 * What a dispatch: link asks for, as Shortcuts, Raycast or a script opens it:
 *   dispatch://compose?to=…&cc=…&bcc=…&subject=…&body=…&from=…   the composer, filled in as a mail link fills it
 *   dispatch://search?q=…&account=…                              the list, searched
 *   dispatch://open?account=…&folder=…                           an inbox or folder; without either, every inbox
 *   dispatch://message?id=…&account=…                            the conversation of the message with that Message-ID
 *   dispatch://people                                            People
 *   dispatch://feeds                                             Feeds
 *   dispatch://calendar?date=…&view=…                            the calendar, at a day (today without one): day, week, month or agenda
 *   dispatch://event?title=…&start=…&end=…&location=…&notes=…    the editor, with a new event filled in
 *   dispatch://tasks?view=…                                      Tasks: today, upcoming, anytime, lists, starred or done (today without one)
 *   dispatch://task?title=…&due=…&notes=…&list=…                 the line that makes a task, filled in
 * A link comes from anywhere, so it only ever opens: nothing is sent, moved, deleted or made for one.
 */
export type AppLink =
  | { action: 'compose'; mail: MailLink; from: string }
  | { action: 'search'; query: string; account: string }
  | { action: 'open'; account: string; folder: string }
  | { action: 'message'; id: string; account: string }
  | { action: 'people' }
  | { action: 'feeds' }
  | { action: 'calendar'; date: Date | null; view: Mode | null }
  | { action: 'event'; draft: Partial<EventDraft> }
  | { action: 'tasks'; view: TaskMode | null }
  // `due`: a day (YYYY-MM-DD) or an instant; `list`: a list's name, as Tasks shows it, or its own.
  | { action: 'task'; title: string; due: string | null; notes: string; list: string }

/** Where a link takes the window, or why it cannot. */
export type LinkTarget =
  | { compose: { accountId: string; from?: string; mail: MailLink } }
  | { view: View; search?: string }
  // A conversation, by a message's Message-ID, in the account it is in if that is known.
  | { message: { messageId: string; accountId?: string } }
  // A folder several accounts have: the palette, filtered to it, picks one.
  | { pick: string }
  | { error: string }
  // The calendar's, which the calendar opens, and Tasks', which Tasks does.
  | { calendar: Extract<AppLink, { action: 'calendar' | 'event' }> }
  | { tasks: Extract<AppLink, { action: 'tasks' | 'task' }> }

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

/** The link's action and what it names; null for a link that is not Dispatch's or asks for something it does not do. */
export function parseLink(url: string): AppLink | null {
  const match = /^dispatch:(?:\/\/)?\/?([a-z]+)\/?(?:\?(.*))?$/is.exec(url.trim())
  if (!match) return null
  const [, action, search = ''] = match
  // compose's fields are a mail link's, which keeps a + a plus; the others read as a form does, where + is a space.
  if (action.toLowerCase() === 'compose') {
    const params = search.split('&').filter((p) => !/^from=/i.test(p))
    const from = search.split('&').find((p) => /^from=/i.test(p))
    let address = from ? from.slice(5) : ''
    try {
      address = decodeURIComponent(address)
    } catch {}
    return { action: 'compose', mail: parseMailto(`mailto:?${params.join('&')}`), from: address.trim() }
  }
  const params = new Map<string, string>()
  for (const pair of search.split('&')) {
    const [name, value = ''] = pair.split(/=(.*)/s)
    if (name) params.set(decode(name).toLowerCase(), decode(value).trim())
  }
  const account = params.get('account') ?? ''
  if (action.toLowerCase() === 'search') return { action: 'search', query: params.get('q') ?? params.get('query') ?? '', account }
  if (action.toLowerCase() === 'open') return { action: 'open', account, folder: params.get('folder') ?? '' }
  if (action.toLowerCase() === 'message') {
    const id = (params.get('id') ?? '').replace(/^<|>$/g, '')
    return id ? { action: 'message', id: `<${id}>`, account } : null
  }
  if (action.toLowerCase() === 'people') return { action: 'people' }
  if (action.toLowerCase() === 'feeds') return { action: 'feeds' }
  if (action.toLowerCase() === 'calendar') {
    const view = params.get('view')?.toLowerCase()
    return { action: 'calendar', date: dayOf(params.get('date') ?? ''), view: view === 'day' || view === 'week' || view === 'month' || view === 'agenda' ? view : null }
  }
  if (action.toLowerCase() === 'event') return { action: 'event', draft: eventDraft(params) }
  if (action.toLowerCase() === 'tasks') {
    const view = params.get('view')?.toLowerCase()
    return { action: 'tasks', view: TASK_MODES.find((m) => m.mode === view)?.mode ?? null }
  }
  if (action.toLowerCase() === 'task') {
    const due = params.get('due') ?? ''
    const at = /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : due && !Number.isNaN(Date.parse(due)) ? new Date(due).toISOString() : null
    return { action: 'task', title: params.get('title') ?? '', due: at, notes: params.get('notes') ?? '', list: params.get('list') ?? '' }
  }
  return null
}

/** A day as a link gives it, YYYY-MM-DD or an instant; null for none, or what is not one. */
function dayOf(text: string) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00`) : text ? new Date(text) : null
  return at && !Number.isNaN(at.getTime()) ? startOfDay(at) : null
}

/**
 * A new event as a link fills it in: its start and end instants, or days (YYYY-MM-DD) for one all day, the last day as
 * the end; an hour, or the day, without an end.
 */
function eventDraft(params: Map<string, string>): Partial<EventDraft> {
  const draft: Partial<EventDraft> = { summary: params.get('title') ?? params.get('summary') ?? '', location: params.get('location') ?? '', description: params.get('notes') ?? params.get('description') ?? '' }
  const [start, end] = [params.get('start') ?? '', params.get('end') ?? '']
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    const last = /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= start ? end : start
    return { ...draft, allDay: true, start, end: dayKey(addDays(new Date(`${last}T00:00:00`), 1)) }
  }
  const from = start ? new Date(start) : null
  if (!from || Number.isNaN(from.getTime())) return draft
  const to = end ? new Date(end) : null
  const until = to && !Number.isNaN(to.getTime()) && to > from ? to : new Date(from.getTime() + 3600_000)
  return { ...draft, allDay: false, start: from.toISOString(), end: until.toISOString() }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** An account by its address, the name it is shown by, or its label. */
const accountNamed = (accounts: Account[], name: string) =>
  accounts.find((a) => same(a.email, name)) ?? accounts.find((a) => same(a.label ?? '', name) || same(a.name, name))

/** The role a name stands for: its own, the name Dispatch shows for it (Done for the archive), in English or the language shown. */
const roleNamed = (name: string) => Object.keys(ROLE_NAMES).find((r) => same(r, name) || same(ROLE_NAMES[r], name) || same(roleName(r), name))

/** A folder by its role, by the name Dispatch shows for that role, or by its path or name. */
function foldersNamed(folders: Folder[], name: string) {
  const role = roleNamed(name)
  if (role) {
    const found = folders.filter((f) => f.role === role)
    if (found.length) return found
  }
  const byPath = folders.filter((f) => same(f.path, name))
  return byPath.length ? byPath : folders.filter((f) => same(f.name, name))
}

/** Where `link` goes among these accounts, their folders and the addresses they send from. */
export function resolveLink(
  link: AppLink,
  { accounts, folders, identities, current }: { accounts: Account[]; folders: Record<string, Folder[]>; identities: Record<string, Identity[]>; current?: string },
): LinkTarget {
  if (link.action === 'calendar' || link.action === 'event') return { calendar: link }
  if (link.action === 'tasks' || link.action === 'task') return { tasks: link }
  if (link.action === 'compose') {
    if (!link.from) {
      const accountId = current ?? accounts[0]?.id
      return accountId ? { compose: { accountId, mail: link.mail } } : { error: t('Add an account to write from.') }
    }
    const account = accountNamed(accounts, link.from)
    if (account) return { compose: { accountId: account.id, mail: link.mail } }
    const owner = accounts.find((a) => identities[a.id]?.some((i) => same(i.email, link.from)))
    if (owner) return { compose: { accountId: owner.id, from: link.from.toLowerCase(), mail: link.mail } }
    return { error: t('There is no account or address {name} to write from.', { name: link.from }) }
  }
  if (link.action === 'people') return { view: { account: CONTACTS } }
  if (link.action === 'feeds') return { view: { account: FEEDS } }
  const account = link.account ? accountNamed(accounts, link.account) : undefined
  if (link.account && !account) return { error: t('There is no account {name}.', { name: link.account }) }
  if (link.action === 'message') return { message: { messageId: link.id, ...(account && { accountId: account.id }) } }
  const inAccount: View = account ? { account: account.id } : {}
  if (link.action === 'search') return { view: inAccount, search: link.query }
  // The inbox of no account in particular is all of them together, as G I shows it.
  if (!link.folder || (!account && same(link.folder, 'inbox'))) return { view: inAccount }
  // Without an account, a role All accounts has is its folders together, as the sidebar lists them.
  const together = account ? undefined : roleNamed(link.folder)
  if (together && TOGETHER.includes(together)) return { view: { role: together } }
  const found = (account ? [account] : accounts).flatMap((a) => foldersNamed(folders[a.id] ?? [], link.folder).map((f) => ({ account: a.id, folder: f })))
  if (!found.length) return {
      error: account
        ? t('There is no folder {folder} in {account}.', { folder: link.folder, account: account.email })
        : t('There is no folder {folder}.', { folder: link.folder }),
    }
  if (found.length > 1) return { pick: found[0].folder.role ? roleName(found[0].folder.role) : link.folder }
  const [{ account: id, folder }] = found
  return { view: folder.role === 'inbox' ? { account: id } : { account: id, folder: folder.path } }
}
