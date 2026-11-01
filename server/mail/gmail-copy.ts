import { randomInt } from 'node:crypto'
import * as cache from './cache.ts'
import * as mail from './mail.ts'

/*
 * On Gmail a message is one message, in every folder at once: the folders are views of its labels. Inbox is \Inbox, a
 * label's folder its label, Starred its star, Trash and Spam have it alone, and All Mail has everything not in them.
 * What the outbox does to the copy of a Gmail account goes through here, as what it leaves of the message's labels and
 * flags, from which every folder the copy keeps gets the message or loses it, as Gmail was measured doing
 * (docs/COPY-FIRST.md, "Gmail, measured").
 *
 * A message, as worked out from its copies by Gmail's ID (`email_id`):
 *   { emailId, inbox, trash, spam, draft, sent, gone, labels: [paths], flags: { seen, starred, answered, forwarded }, at: { [path]: uid } }
 * `at` says where the copy had it, so that a message put back takes its own UIDs again.
 */

export type Account = import('../accounts/accounts.ts').Account

export type FlagName = 'seen' | 'starred' | 'answered' | 'forwarded'

export type State = { emailId: string; inbox: boolean; trash: boolean; spam: boolean; draft: boolean; sent: boolean; gone: boolean; labels: string[]; flags: Partial<Record<FlagName, boolean>>; at: Record<string, number> }

export type Roles = Record<string, string | null> & { inbox: string }

export type Taken = { roles: Roles; states: State[] }

const FLAG_NAMES: Record<string, FlagName> = { '\\Seen': 'seen', '\\Flagged': 'starred', '\\Answered': 'answered', $Forwarded: 'forwarded' }
const ROLES = ['inbox', 'all', 'trash', 'spam', 'drafts', 'sent', 'starred', 'snoozed']

// Negative, so it never names a message the server has, as the outbox's stand-ins; the folder's next sync brings the real one.
const standIn = () => -randomInt(1, 2 ** 31)

/**
 * The account's folders of Gmail's own, by role.
 */
export async function rolesOf(account: Account): Promise<Roles> {
  const paths: (string | null | undefined)[] = await Promise.all(ROLES.map((role) => mail.folderFor(account, role)))
  const roles = Object.fromEntries(ROLES.map((role, i) => [role, paths[i] ?? null]))
  roles.inbox ??= 'INBOX'
  return (roles as Roles)
}

/**
 * What a folder is to Gmail: one of its own, or a label (Dispatch's Snoozed among them).
 */
const roleIn: (roles: Roles, path: string) => string | null = (roles, path): string | null => Object.keys(roles).find((role) => role !== 'snoozed' && roles[role] === path) ?? null

/**
 * The messages Gmail's IDs name, as their copies have them; one the copy has no copy of is left out.
 */
export function statesOf(account: Account, roles: Roles, emailIds: string[]) {
  const states: Map<string, State> = new Map()
  for (const row of cache.gmailCopies(account.id, emailIds)) {
    const state = states.get(row.emailId) ?? { emailId: row.emailId, inbox: false, trash: false, spam: false, draft: false, sent: false, gone: false, labels: [], flags: {}, at: {} }
    const role = roleIn(roles, row.folder)
    state.at[row.folder] = row.uid
    if (role === 'inbox') state.inbox = true
    if (role === 'trash') state.trash = true
    if (role === 'spam') state.spam = true
    if (role === 'drafts' || row.draft) state.draft = true
    if (role === 'sent') state.sent = true
    // A copy leaves its own folder's label out, as Gmail gives them.
    state.labels = [...new Set([...state.labels, ...row.labels, ...(role ? [] : [row.folder])])].sort()
    for (const name of Object.values(FLAG_NAMES)) state.flags[name] ??= row[name]
    states.set(row.emailId, state)
  }
  return states
}

/**
 * A flag set or cleared, which is the message's in every folder.
 */
export function flagged(state: State, flag: string, value: boolean): State {
  const name = FLAG_NAMES[flag]
  return name ? { ...state, flags: { ...state.flags, [name]: value } } : state
}

/**
 * Labels added and taken off, by their folders' paths; the inbox's is \Inbox.
 */
export function labelled(state: State, roles: Roles, { add = [], remove = [] }: { add?: string[]; remove?: string[] }): State {
  const own = (list: string[]) => list.filter((path) => path !== roles.inbox)
  return {
    ...state,
    inbox: remove.includes(roles.inbox) ? false : add.includes(roles.inbox) || state.inbox,
    labels: [...new Set([...state.labels, ...own(add)])].filter((l) => !own(remove).includes(l)).sort(),
  }
}

/**
 * Moved from the folder `from` to `to`, as Gmail does it: the label of the folder it leaves comes off (\Inbox, a label,
 * the star of Starred, Trash or Spam), and the one it goes to goes on; to Trash from Trash, it goes for good. Leaving All
 * Mail takes nothing off, and going to it puts nothing on, which is Done.
 */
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

/**
 * Gone for good, as a draft deleted is.
 */
export const gone: (state: State) => State = (state): State => ({ ...state, gone: true })

/**
 * The folders Gmail shows a message in.
 */
function foldersOf(state: State, roles: Roles): string[] {
  if (state.gone) return []
  const shown = state.trash ? [roles.trash] : state.spam ? [roles.spam] : [roles.all, state.inbox && roles.inbox, state.draft && roles.drafts, state.sent && roles.sent, state.flags.starred && roles.starred, ...state.labels]
  return shown.filter((path) => typeof path === 'string')
}

/**
 * Brings every copy of a message in step with `state`: in each folder the copy keeps that Gmail shows it in, and in no
 * other; with its labels there, less the folder's own, and its flags. A copy put in takes the UID `state.at` had for it
 * there, or else a stand-in.
 */
export function reconcile(account: Account, roles: Roles, state: State) {
  const copies = cache.gmailCopies(account.id, [state.emailId])
  if (!copies.length) return
  const wanted = new Set(foldersOf(state, roles).filter((path) => cache.folder(account.id, path)))
  const source = copies[0]
  for (const path of wanted) {
    if (!copies.some((c) => c.folder === path)) cache.copy(account.id, source.folder, path, [{ from: source.uid, to: state.at?.[path] ?? standIn() }], { keep: true })
  }
  for (const c of copies) if (!wanted.has(c.folder)) cache.remove(account.id, c.folder, [c.uid])
  for (const c of cache.gmailCopies(account.id, [state.emailId])) {
    cache.putLabels(account.id, c.folder, new Map([[c.uid, state.labels.filter((l) => l !== c.folder)]]))
    for (const [flag, name] of Object.entries(FLAG_NAMES)) if (state.flags[name] !== undefined) cache.setFlag(account.id, c.folder, [c.uid], flag, state.flags[name])
  }
}

/**
 * The messages Gmail's IDs name as they are, taken before an action changes the copy: { roles, states }, the states for
 * the action to keep, so that calling it off puts them back (`putBack`). Null on an account that isn't Gmail.
 */
export async function taken(account: Account, emailIds: string[]): Promise<Taken | null> {
  if (account.kind !== 'google' || !emailIds.length) return null
  const roles = await rolesOf(account)
  return { roles, states: [...statesOf(account, roles, emailIds).values()] }
}

/**
 * Brings every copy of the messages `taken` before an action in step with what `change` makes of each.
 */
export function changed(account: Account, taken: Taken | null | undefined, change: (state: State, roles: Roles) => State) {
  if (!taken) return
  for (const state of taken.states) reconcile(account, taken.roles, change(state, taken.roles))
}

/**
 * Puts messages back in the copy as they were `taken`, once an action that waited is called off.
 */
export function putBack(account: Account, taken: Taken | null | undefined) {
  if (!taken) return
  for (const state of taken.states) reconcile(account, taken.roles, state)
}
