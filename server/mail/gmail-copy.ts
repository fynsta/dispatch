import * as cache from './cache.ts'
import * as cachedLabels from './cacheLabels.ts'
import { standIn } from './outboxActions.ts'
import * as cached from './cacheReading.ts'
import type { Account } from '../accounts/accounts.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as folders from './folders.ts'
import { labelsAreFolders } from './providers.ts'

type FlagName = Exclude<cache.FlagField, 'draft'>

export type State = { emailId: string; inbox: boolean; trash: boolean; spam: boolean; draft: boolean; sent: boolean; gone: boolean; labels: string[]; flags: Partial<Record<FlagName, boolean>>; at: Record<string, number> }

export type Roles = Record<string, string | null> & { inbox: string }

export type Taken = { roles: Roles; states: State[] }

const FLAG_NAMES = Object.fromEntries(Object.entries(cache.FLAG_FIELDS).filter(([, name]) => name !== 'draft')) as Record<string, FlagName>
const ROLES = ['inbox', 'all', 'trash', 'spam', 'drafts', 'sent', 'starred', 'snoozed']


async function rolesOf(account: Account): Promise<Roles> {
  const paths: (string | null | undefined)[] = await Promise.all(ROLES.map((role) => folders.folderFor(account, role)))
  const roles = Object.fromEntries(ROLES.map((role, i) => [role, paths[i] ?? null]))
  roles.inbox ??= 'INBOX'
  return (roles as Roles)
}

const roleIn: (roles: Roles, path: string) => string | null = (roles, path): string | null => Object.keys(roles).find((role) => role !== 'snoozed' && roles[role] === path) ?? null

function statesOf(account: Account, roles: Roles, emailIds: string[]) {
  const states: Map<string, State> = new Map()
  for (const row of cacheGmail.gmailCopies(account.id, emailIds)) {
    const state = states.get(row.emailId) ?? { emailId: row.emailId, inbox: false, trash: false, spam: false, draft: false, sent: false, gone: false, labels: [], flags: {}, at: {} }
    const role = roleIn(roles, row.folder)
    state.at[row.folder] = row.uid
    if (role === 'inbox') state.inbox = true
    if (role === 'trash') state.trash = true
    if (role === 'spam') state.spam = true
    if (role === 'drafts' || row.draft) state.draft = true
    if (role === 'sent') state.sent = true
    state.labels = [...new Set([...state.labels, ...row.labels, ...(role ? [] : [row.folder])])].sort()
    for (const name of Object.values(FLAG_NAMES)) state.flags[name] ??= row[name]
    states.set(row.emailId, state)
  }
  return states
}

export function flagged(state: State, flag: string, value: boolean): State {
  const name = FLAG_NAMES[flag]
  return name ? { ...state, flags: { ...state.flags, [name]: value } } : state
}

export function labelled(state: State, roles: Roles, { add = [], remove = [] }: { add?: string[]; remove?: string[] }): State {
  const own = (list: string[]) => list.filter((path) => path !== roles.inbox)
  return {
    ...state,
    inbox: remove.includes(roles.inbox) ? false : add.includes(roles.inbox) || state.inbox,
    labels: [...new Set([...state.labels, ...own(add)])].filter((l) => !own(remove).includes(l)).sort(),
  }
}

export function moved(state: State, roles: Roles, from: string, to: string): State {
  if (from === to) return roles.trash === to ? { ...state, gone: true } : state
  const next = { ...state, labels: [...state.labels], flags: { ...state.flags } }
  const left = roleIn(roles, from)
  if (left === 'inbox') next.inbox = false
  else if (left === 'trash') next.trash = false
  else if (left === 'spam') next.spam = false
  else if (left === 'starred') next.flags.starred = false
  else if (!left) next.labels = next.labels.filter((l) => l !== from)
  const entered = roleIn(roles, to)
  if (entered === 'inbox') next.inbox = true
  else if (entered === 'trash') next.trash = true
  else if (entered === 'spam') next.spam = true
  else if (entered === 'starred') next.flags.starred = true
  else if (!entered) next.labels = [...new Set([...next.labels, to])].sort()
  return next
}

export const gone: (state: State) => State = (state): State => ({ ...state, gone: true })

function foldersOf(state: State, roles: Roles): string[] {
  if (state.gone) return []
  const shown = state.trash ? [roles.trash] : state.spam ? [roles.spam] : [roles.all, state.inbox && roles.inbox, state.draft && roles.drafts, state.sent && roles.sent, state.flags.starred && roles.starred, ...state.labels]
  return shown.filter((path) => typeof path === 'string')
}

function reconcile(account: Account, roles: Roles, state: State) {
  const copies = cacheGmail.gmailCopies(account.id, [state.emailId])
  if (!copies.length) return
  const wanted = new Set(foldersOf(state, roles).filter((path) => cached.folder(account.id, path)))
  const source = copies[0]
  for (const path of wanted) {
    if (!copies.some((c) => c.folder === path)) cache.copy(account.id, source.folder, path, [{ from: source.uid, to: state.at?.[path] ?? standIn() }], { keep: true })
  }
  for (const c of copies) if (!wanted.has(c.folder)) cache.remove(account.id, c.folder, [c.uid])
  for (const c of cacheGmail.gmailCopies(account.id, [state.emailId])) {
    cachedLabels.putLabels(account.id, c.folder, new Map([[c.uid, state.labels.filter((l) => l !== c.folder)]]))
    for (const [flag, name] of Object.entries(FLAG_NAMES)) if (state.flags[name] !== undefined) cache.setFlag(account.id, c.folder, [c.uid], flag, state.flags[name])
  }
}

export async function taken(account: Account, emailIds: string[]): Promise<Taken | null> {
  if (!labelsAreFolders(account) || !emailIds.length) return null
  const roles = await rolesOf(account)
  return { roles, states: [...statesOf(account, roles, emailIds).values()] }
}

export function changed(account: Account, taken: Taken | null | undefined, change: (state: State, roles: Roles) => State) {
  if (!taken) return
  for (const state of taken.states) reconcile(account, taken.roles, change(state, taken.roles))
}

export function putBack(account: Account, taken: Taken | null | undefined) {
  if (!taken) return
  for (const state of taken.states) reconcile(account, taken.roles, state)
}
