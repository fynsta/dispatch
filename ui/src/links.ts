import { CONTACTS, FEEDS } from './api'
import { addDays, startOfDay, type Mode } from './calendar/calendar'
import { roleName } from './mail/folders'
import { t } from './i18n'
import { parseMailto, type MailLink } from './compose/mailto'
import { TOGETHER, type View } from './mail/Sidebar'
import { TASK_MODES, type TaskMode } from './tasks/tasks'
import type { Account, Identity } from '../../server/api/accounts.js'
import type { EventDraft } from '../../server/api/calendar.js'
import type { Folder } from '../../server/api/mail.js'
import { dayKey } from '../../server/text/dates.ts'
import { ROLE_NAMES } from '../../server/mail/foldernames.ts'

/**
 * The dispatch: links Dispatch handles (used by Shortcuts, Raycast and scripts):
 *   dispatch://compose?to=…&cc=…&bcc=…&subject=…&body=…&from=…   the composer, prefilled like a mailto: link
 *   dispatch://search?q=…&account=…                              the list, searched
 *   dispatch://open?account=…&folder=…                           an inbox or folder; without either, every inbox
 *   dispatch://message?id=…&account=…                            the conversation of the message with that Message-ID
 *   dispatch://people                                            People
 *   dispatch://feeds                                             Feeds
 *   dispatch://calendar?date=…&view=…                            the calendar at a day (default today): day, week, month or agenda
 *   dispatch://event?title=…&start=…&end=…&location=…&notes=…    the event editor with a new event prefilled
 *   dispatch://tasks?view=…                                      Tasks: today (default), upcoming, anytime, lists, starred or done
 *   dispatch://task?title=…&due=…&notes=…&list=…                 the new-task line, prefilled
 * Links can come from anywhere, so they only open things: nothing is sent, moved, deleted or created.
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
  // `due` is a day (YYYY-MM-DD) or an instant; `list` is a list's name as shown in Tasks.
  | { action: 'task'; title: string; due: string | null; notes: string; list: string }

/** Where a link takes the window, or why it cannot. */
export type LinkTarget =
  | { compose: { accountId: string; from?: string; mail: MailLink } }
  | { view: View; search?: string }
  // A conversation by Message-ID, in its account when that is known.
  | { message: { messageId: string; accountId?: string } }
  // A folder that several accounts have: the palette, filtered to it, lets the user pick one.
  | { pick: string }
  | { error: string }
  // Calendar and Tasks links are handled by the calendar and Tasks themselves.
  | { calendar: Extract<AppLink, { action: 'calendar' | 'event' }> }
  | { tasks: Extract<AppLink, { action: 'tasks' | 'task' }> }

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

/** Parses a dispatch: link; returns null if it isn't one or asks for something unsupported. */
export function parseLink(url: string): AppLink | null {
  const match = /^dispatch:(?:\/\/)?\/?([a-z]+)\/?(?:\?(.*))?$/is.exec(url.trim())
  if (!match) return null
  const [, action, search = ''] = match
  // compose reads its fields like a mailto: link, where + stays a plus; the others read them like a form, where + is a space.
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
    const dueValue = /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : due && !Number.isNaN(Date.parse(due)) ? new Date(due).toISOString() : null
    return { action: 'task', title: params.get('title') ?? '', due: dueValue, notes: params.get('notes') ?? '', list: params.get('list') ?? '' }
  }
  return null
}

/** Parses a link's day (YYYY-MM-DD or an instant) to the start of that day; null if empty or invalid. */
function dayOf(text: string) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00`) : text ? new Date(text) : null
  return date && !Number.isNaN(date.getTime()) ? startOfDay(date) : null
}

/**
 * Builds a new event from a link's fields: start and end instants, or days (YYYY-MM-DD) for an all-day event whose
 * last day is the end. Without an end, an instant start lasts an hour and a day start lasts that day.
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

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Finds an account by address, display name or label. */
const accountNamed = (accounts: Account[], name: string) =>
  accounts.find((a) => sameText(a.email, name)) ?? accounts.find((a) => sameText(a.label ?? '', name) || sameText(a.name, name))

/** Finds the role a name stands for: the role itself or the name Dispatch shows for it (Done for archive), in English or the language shown. */
const roleNamed = (name: string) => Object.keys(ROLE_NAMES).find((r) => sameText(r, name) || sameText(ROLE_NAMES[r], name) || sameText(roleName(r), name))

/** Finds folders by role (or the name shown for it), else by path, else by name. */
function foldersNamed(folders: Folder[], name: string) {
  const role = roleNamed(name)
  if (role) {
    const found = folders.filter((f) => f.role === role)
    if (found.length) return found
  }
  const byPath = folders.filter((f) => sameText(f.path, name))
  return byPath.length ? byPath : folders.filter((f) => sameText(f.name, name))
}

/** Resolves `link` against these accounts, their folders and their send-as addresses. */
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
    const owner = accounts.find((a) => identities[a.id]?.some((i) => sameText(i.email, link.from)))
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
  // The inbox without an account means all inboxes together (what G I shows).
  if (!link.folder || (!account && sameText(link.folder, 'inbox'))) return { view: inAccount }
  // Without an account, a role that All accounts combines resolves to the combined view, as in the sidebar.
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
