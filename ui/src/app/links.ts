import { PEOPLE, type View } from '../mail/view'
import { FEEDS } from '../../../server/mail/listed.ts'
import type { Mode } from '../calendar/calendar'
import { NO_FOLDERS, roleName, TOGETHER, viewOf } from '../mail/folders'
import { bareId, bracketed } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import { parseMailto, type MailLink } from '../../../server/mail/mailto.ts'
import { decodedUri } from '../../../server/net/hosts.ts'
import { sameName } from '../../../server/text/fold.ts'
import { isTaskMode, type TaskMode } from '../tasks/tasks'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { EventDraft } from '../../../server/api/calendar.ts'
import type { Folders } from '../../../server/api/mail.ts'
import { dayOf, HOUR_MS, isDay, nextDay, startOfDay } from '../../../server/text/dates.ts'
import { ROLE_NAMES } from '../../../server/mail/foldernames.ts'
import { accountNamed, senderNamed } from '../../../server/system/dispatchLinks.ts'
import { accountName } from '../../../server/accounts/names.ts'

export type AppLink =
  | { action: 'compose'; mail: MailLink; from: string }
  | { action: 'search'; query: string; account: string }
  | { action: 'open'; account: string; folder: string }
  | { action: 'message'; id: string; account: string }
  | { action: 'people' }
  | { action: 'feeds' }
  | { action: 'calendar'; date: Date | null; view: Mode | null }
  | { action: 'event'; draft: Partial<EventDraft> }
  | { action: 'subscribe'; url: string }
  | { action: 'tasks'; view: TaskMode | null }
  | { action: 'task'; title: string; due: string | null; notes: string; list: string }

type LinkTarget =
  | { compose: { accountId: string; from?: string; mail: MailLink } }
  | { view: View; search?: string }
  | { message: { messageId: string; accountId?: string } }
  | { pick: string }
  | { error: string }
  | { calendar: Extract<AppLink, { action: 'calendar' | 'event' | 'subscribe' }> }
  | { tasks: Extract<AppLink, { action: 'tasks' | 'task' }> }

// compose reads its fields like a mailto: link, where + stays a plus; the others read them like a form, where + is a space.
const decode = (text: string) => decodedUri(text.replace(/\+/g, ' '))

export function parseLink(url: string): AppLink | null {
  if (/^webcals?:/i.test(url.trim())) return { action: 'subscribe', url: url.trim() }
  const match = /^dispatch:(?:\/\/)?\/?([a-z]+)\/?(?:\?(.*))?$/is.exec(url.trim())
  if (!match) return null
  const [, action, search = ''] = match
  if (action.toLowerCase() === 'compose') {
    const params = search.split('&').filter((p) => !/^from=/i.test(p))
    const from = search.split('&').find((p) => /^from=/i.test(p))
    return { action: 'compose', mail: parseMailto(`mailto:?${params.join('&')}`), from: decodedUri(from?.slice(5) ?? '').trim() }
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
    const id = bareId(params.get('id') ?? '')
    return id ? { action: 'message', id: bracketed(id), account } : null
  }
  if (action.toLowerCase() === 'people') return { action: 'people' }
  if (action.toLowerCase() === 'feeds') return { action: 'feeds' }
  if (action.toLowerCase() === 'calendar') {
    const view = params.get('view')?.toLowerCase()
    return { action: 'calendar', date: linkDay(params.get('date') ?? ''), view: view === 'day' || view === 'week' || view === 'month' || view === 'agenda' ? view : null }
  }
  if (action.toLowerCase() === 'event') return { action: 'event', draft: eventDraft(params) }
  if (action.toLowerCase() === 'tasks') {
    const view = params.get('view')?.toLowerCase()
    return { action: 'tasks', view: isTaskMode(view) ? view : null }
  }
  if (action.toLowerCase() === 'task') {
    const due = params.get('due') ?? ''
    return { action: 'task', title: params.get('title') ?? '', due: isDay(due) ? due : (instantIn(due)?.toISOString() ?? null), notes: params.get('notes') ?? '', list: params.get('list') ?? '' }
  }
  return null
}

function instantIn(text: string) {
  const at = new Date(text)
  return isDay(text.slice(0, 10)) && !Number.isNaN(at.getTime()) ? at : null
}

function linkDay(text: string) {
  const date = isDay(text) ? dayOf(text) : instantIn(text)
  return date && startOfDay(date)
}

function eventDraft(params: Map<string, string>): Partial<EventDraft> {
  const draft: Partial<EventDraft> = { summary: params.get('title') ?? params.get('summary') ?? '', location: params.get('location') ?? '', description: params.get('notes') ?? params.get('description') ?? '' }
  const [start, end] = [params.get('start') ?? '', params.get('end') ?? '']
  if (isDay(start)) {
    const last = isDay(end) && end >= start ? end : start
    return { ...draft, allDay: true, start, end: nextDay(last) }
  }
  const from = instantIn(start)
  if (!from) return draft
  const to = instantIn(end)
  const until = to && to > from ? to : new Date(from.getTime() + HOUR_MS)
  return { ...draft, allDay: false, start: from.toISOString(), end: until.toISOString() }
}

const roleNamed = (name: string) => Object.keys(ROLE_NAMES).find((r) => sameName(r, name) || sameName(ROLE_NAMES[r], name) || sameName(roleName(r), name))

function foldersNamed(folders: Folders, name: string) {
  const role = roleNamed(name)
  if (role) {
    const found = folders.withRole(role)
    if (found.length) return found
  }
  const byPath = folders.all.filter((f) => sameName(f.path, name))
  return byPath.length ? byPath : folders.all.filter((f) => sameName(f.name, name))
}

export function resolveLink(
  link: AppLink,
  { accounts, folders, identities, writingAccount }: { accounts: Account[]; folders: Record<string, Folders>; identities: Record<string, Identity[]>; writingAccount?: string },
): LinkTarget {
  if (link.action === 'calendar' || link.action === 'event' || link.action === 'subscribe') return { calendar: link }
  if (link.action === 'tasks' || link.action === 'task') return { tasks: link }
  if (link.action === 'compose') {
    if (!link.from) return writingAccount ? { compose: { accountId: writingAccount, mail: link.mail } } : { error: t('Add an account to write from.') }
    const sender = senderNamed(accounts, identities, link.from)
    if (sender) return { compose: { accountId: sender.account.id, ...(sender.from && { from: sender.from }), mail: link.mail } }
    return { error: t('There is no account or address {name} to write from.', { name: link.from }) }
  }
  if (link.action === 'people') return { view: PEOPLE }
  if (link.action === 'feeds') return { view: { account: FEEDS } }
  const account = link.account ? accountNamed(accounts, link.account) : undefined
  if (link.account && !account) return { error: t('There is no account {name}.', { name: link.account }) }
  if (link.action === 'message') return { message: { messageId: link.id, ...(account && { accountId: account.id }) } }
  const inAccount: View = account ? { account: account.id } : {}
  if (link.action === 'search') return { view: inAccount, search: link.query }
  if (!link.folder || (!account && sameName(link.folder, 'inbox'))) return { view: inAccount }
  const together = account ? undefined : roleNamed(link.folder)
  if (together && TOGETHER.includes(together)) return { view: { role: together } }
  const found = (account ? [account] : accounts).flatMap((a) => foldersNamed(folders[a.id] ?? NO_FOLDERS, link.folder).map((f) => ({ account: a.id, folder: f })))
  if (!found.length) return {
      error: account
        ? t('There is no folder {folder} in {account}.', { folder: link.folder, account: accountName(account) })
        : t('There is no folder {folder}.', { folder: link.folder }),
    }
  if (found.length > 1) return { pick: found[0].folder.role ? roleName(found[0].folder.role) : link.folder }
  const [{ account: id, folder }] = found
  return { view: viewOf(id, folder) }
}
