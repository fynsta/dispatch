// Folder names: what folders with a role and Exchange's own are called, as the sidebar and the server's errors name
// them, and the rules for folder names, checked by the server before creating or renaming a folder (folders.ts) and by
// the window while typing (ui/src/app/folders.tsx), so the window never accepts a name the server refuses. The words are
// English, marked with `phrase` for the translation tests; each side translates them from its own table
// (server/text/words.ts, ui/src/locales).

import { phrase } from '../text/i18n.ts'
import { providerOf } from './providers.ts'

/** A folder's key in the sidebar's `collapsed` settings while it is folded; the server carries it along when the folder is renamed. */
export const foldKey = (accountId: string, path: string): string => `${accountId}:${path}`

/** Whether Delete in the folder with this role removes mail permanently instead of moving it to Trash (Trash and Spam). */
export const deletesForGood = (role: string | null | undefined): boolean => role === 'trash' || role === 'spam'

/** Whether folders can be made in `folder`: one without a role, or the inbox where folders aren't labels. */
export const holdsFolders = (account: { kind: string; via?: string }, folder: { role?: string | null }): boolean => !folder.role || (folder.role === 'inbox' && !providerOf(account).labels)

/**
 * The search that stands in for a role folder the account kind lacks: on Gmail, Done is mail outside the inbox
 * (`in:done`). Used by sources.roleView on the server and by the window to show Done.
 */
export const roleSearch = (kind: string | undefined, role: string): string | null => (kind === 'google' && role === 'archive' ? 'in:done' : null)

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

/** Gmail's maximum label length in characters, counting parent labels. */
export const GMAIL_LONGEST = 225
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
  kind,
  list,
  delimiter,
  name,
  parent = null,
  itself = null,
}: {
  kind: string
  list: { path: string }[]
  delimiter: string | null | undefined
  name: string
  parent?: string | null
  itself?: string | null
}): { text: string; values?: Record<string, string | number> } | null {
  const clean = cleaned(name)
  if (!clean) return { text: phrase('A folder needs a name.') }
  if (delimiter && clean.includes(delimiter)) return { text: phrase('A folder’s name can’t have “{delimiter}” in it.'), values: { delimiter } }
  if (kind === 'google' && clean.includes('  ')) return { text: phrase('Gmail takes no two spaces in a row in a label’s name.') }
  const path = [parent, clean].filter(Boolean).join(delimiter ?? '/')
  if (kind === 'google' && tooLongForGmail(path)) return { text: phrase('Gmail takes labels of up to {n} characters.'), values: { n: GMAIL_LONGEST } }
  if (list.some((f) => f.path.toLowerCase() === path.toLowerCase() && f.path !== itself)) return { text: phrase('There is a folder “{folder}” already.'), values: { folder: path } }
  return null
}
