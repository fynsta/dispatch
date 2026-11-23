// Folder names: what folders with a role and Exchange's own are called, as the sidebar and the server's errors name
// them, and the rules for folder names, checked by the server before creating or renaming a folder (folders.ts) and by
// the window while typing (ui/src/app/folders.tsx), so the window never accepts a name the server refuses. The words are
// English, marked with `phrase` for the translation tests; each side translates them from its own table
// (server/text/words.ts, ui/src/locales).

import { phrase } from '../text/i18n.ts'
import { providerOf } from './providers.ts'

type Account = Parameters<typeof providerOf>[0]

/** A folder's key in the sidebar's `collapsed` settings while it is folded; the server carries it along when the folder is renamed. */
export const foldKey = (accountId: string, path: string): string => `${accountId}:${path}`

/** Whether Delete in the folder removes mail permanently instead of moving it to Trash: Trash and Spam, the user's own or another user's shared one. */
export const deletesForGood = (folder: Roled | undefined): boolean => ['trash', 'spam'].includes(roleIn(folder) ?? '')

type Roled = { role?: string | null; shared?: { role?: string | null } }

/** A folder's role: the user's own, or for a folder another user shares, the role it has in their mailbox. */
export const roleIn = (folder: Roled | undefined): string | null => folder?.role ?? folder?.shared?.role ?? null

type Righted = { role?: string | null; shared?: object; rights?: string | null }

/**
 * Whether the user may do `what` in a folder shared by another user, per its IMAP rights (RFC 4314): `seen` keep read
 * state, `flag` star, `move` take mail out (Done, Move, Delete, Snooze, Spam), `insert` put mail in, `create` make
 * subfolders, `change` rename, move or delete the folder. Always true for the user's own folders and when the server
 * reports no rights.
 */
export function mayIn(f: Righted | undefined, what: 'seen' | 'flag' | 'move' | 'insert' | 'create' | 'change') {
  const rights = f?.shared ? f.rights : null
  if (rights == null) return true
  const has = (letter: string) => rights.includes(letter)
  switch (what) {
    case 'seen':
      return has('s')
    case 'flag':
      return has('w')
    case 'insert':
      return has('i')
    case 'create':
      return has('k') || has('c')
    case 'change':
      return has('x') || has('c')
    // In RFC 2086, `d` covered both `t` and `e`.
    case 'move':
      return (has('t') || has('d')) && (has('e') || has('d'))
  }
}

/** Whether mail can be moved into the folder: not Drafts, Starred or Snoozed (which only snoozing fills), and allowed to take mail. */
export const takesMail = (f: Righted) => !['drafts', 'starred', 'snoozed'].includes(f.role ?? '') && mayIn(f, 'insert')

/** Whether folders can be made in `folder`: one without a role, or the inbox where folders aren't labels. */
export const holdsFolders = (account: Account, folder: { role?: string | null }): boolean => !folder.role || (folder.role === 'inbox' && !providerOf(account).labels)

/**
 * The search that stands in for a role folder the account lacks: under labels, Done is mail outside the inbox
 * (`in:done`). Used by sources.roleView on the server and by the window to show Done.
 */
export const roleSearch = (account: Account | undefined, role: string): string | null => (account && providerOf(account).labels && role === 'archive' ? 'in:done' : null)

/** English names of the roles of folders that mail is moved to automatically, as the sidebar lists them; each side translates them. */
export const ROLE_NAMES: Record<string, string> = {
  inbox: phrase('Inbox'),
  starred: phrase('Starred'),
  sent: phrase('Sent'),
  drafts: phrase('Drafts'),
  snoozed: phrase('Snoozed'),
  // Gmail's automatic importance sorting.
  important: phrase('Important'),
  archive: phrase('Done'),
  all: phrase('All Mail'),
  spam: phrase('Spam'),
  trash: phrase('Trash'),
  // Outlook's folder where Teams keeps chats; listed among the user's own folders but not changeable.
  history: phrase('Conversation History'),
}

/**
 * Outlook's built-in folders, which Exchange won't delete or rename, keyed by Graph's names: the role each has where
 * IMAP may not mark one, and null for folders Outlook shows only in its all-folders list, which Dispatch hides too.
 * Exchange's Outbox holds only what Outlook itself has yet to send.
 */
export const OUTLOOK_ROLES: Record<string, string | null> = {
  inbox: 'inbox',
  drafts: 'drafts',
  sentitems: 'sent',
  deleteditems: 'trash',
  junkemail: 'spam',
  archive: 'archive',
  conversationhistory: 'history',
  scheduled: 'snoozed',
  outbox: null,
  syncissues: null,
  conflicts: null,
  localfailures: null,
  serverfailures: null,
}

/**
 * Folders Exchange creates in every mailbox: Graph's names mapped to the names IMAP lists them under in English and
 * German mailboxes, so they show in Dispatch's language rather than the mailbox's. The first, English name is the one
 * the window shows, marked for translation where no role names the folder. Some are nested in another of them
 * (Conflicts in Sync Issues).
 */
export const EXCHANGE_NAMES: Record<string, string[]> = {
  drafts: ['Drafts', 'Entwürfe'],
  sentitems: ['Sent Items', 'Gesendete Elemente'],
  deleteditems: ['Deleted Items', 'Gelöschte Elemente'],
  junkemail: ['Junk Email', 'Junk E-mail', 'Junk-E-Mail'],
  archive: ['Archive', 'Archiv'],
  outbox: [phrase('Outbox'), 'Postausgang'],
  conversationhistory: ['Conversation History', 'Verlauf der Unterhaltung', 'Unterhaltungsverlauf'],
  scheduled: ['Scheduled', 'Erneut erinnern aktiviert'],
  syncissues: [phrase('Sync Issues'), 'Synchronisierungsprobleme'],
  conflicts: [phrase('Conflicts'), 'Konflikte'],
  localfailures: [phrase('Local Failures'), 'Lokale Fehler'],
  serverfailures: [phrase('Server Failures'), 'Serverfehler'],
  rssfeeds: [phrase('RSS Feeds'), 'RSS-Feeds', 'RSS-Abonnements'],
  calendar: [phrase('Calendar'), 'Kalender'],
  contacts: [phrase('Contacts'), 'Kontakte'],
  tasks: [phrase('Tasks'), 'Aufgaben'],
  notes: [phrase('Notes'), 'Notizen'],
  journal: [phrase('Journal')],
}

/** Names other hosts give the folders of these roles, besides Exchange's own. */
const OTHER_NAMES: Record<string, string[]> = {
  sent: ['Sent', 'Sent Messages', 'Gesendet', 'Gesendete Objekte'],
  archive: ['Archives'],
  spam: ['Junk', 'Spam'],
  trash: ['Trash', 'Deleted Messages', 'Papierkorb', 'Gelöschte Objekte'],
}

/**
 * The role a folder's name gives it, in English or German, for hosts that mark the role only for the folder's owner
 * (Dovecot gives another user's shared folder none); null for any other name.
 */
export function roleByName(name: string): string | null {
  const named = (names: string[]) => names.some((n) => n.toLowerCase() === name.toLowerCase())
  const exchange = Object.keys(EXCHANGE_NAMES).find((key) => OUTLOOK_ROLES[key] && named(EXCHANGE_NAMES[key]))
  return (exchange && OUTLOOK_ROLES[exchange]) || Object.keys(OTHER_NAMES).find((role) => named(OTHER_NAMES[role])) || null
}

/** Gmail's maximum label length in characters, counting parent labels. */
const GMAIL_LONGEST = 225
/** Gmail's maximum label length in UTF-8 bytes, which a name with umlauts or emoji reaches first. */
const GMAIL_BYTES = 255

const tooLongForGmail = (path: string) => path.length > GMAIL_LONGEST || new TextEncoder().encode(path).length > GMAIL_BYTES

/** Gmail's system folders: `[Gmail]` and its children such as [Gmail]/Important. */
export const GMAIL_OWN = /^\[(?:Gmail|Google Mail)\](?:\/|$)/

/** A typed name normalized the way Gmail does: tabs become spaces, outer whitespace is trimmed. */
export const cleaned = (name: string | null | undefined): string =>
  String(name ?? '')
    .replace(/\t/g, ' ')
    .trim()

/**
 * Why a folder called `name` under `parent` (a path, null for top level) would be refused, as { text, values }; null if
 * it is fine. Rules: the name is non-empty and doesn't contain the server's `delimiter` (when known); no other folder in
 * `list` has the same path, case-insensitively, except `itself` (the folder being renamed). On Gmail: no double spaces,
 * and the path is at most GMAIL_LONGEST characters and GMAIL_BYTES bytes.
 */
export function refusal({
  account,
  list,
  delimiter,
  name,
  parent = null,
  itself = null,
}: {
  account: Account
  list: { path: string }[]
  delimiter: string | null | undefined
  name: string
  parent?: string | null
  itself?: string | null
}): { text: string; values?: Record<string, string | number> } | null {
  const { labels } = providerOf(account)
  const clean = cleaned(name)
  if (!clean) return { text: phrase('A folder needs a name.') }
  if (delimiter && clean.includes(delimiter)) return { text: phrase('A folder’s name can’t have “{delimiter}” in it.'), values: { delimiter } }
  if (labels && clean.includes('  ')) return { text: phrase('Gmail takes no two spaces in a row in a label’s name.') }
  const path = [parent, clean].filter(Boolean).join(delimiter ?? '/')
  if (labels && tooLongForGmail(path)) return { text: phrase('Gmail takes labels of up to {n} characters.'), values: { n: GMAIL_LONGEST } }
  if (list.some((f) => f.path.toLowerCase() === path.toLowerCase() && f.path !== itself)) return { text: phrase('There is a folder “{folder}” already.'), values: { folder: path } }
  return null
}
