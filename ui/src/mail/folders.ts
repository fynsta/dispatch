import type { Account, Folder } from '../api'
import { phrase, t } from '../i18n'
import { roleSearch } from '../../../server/mail/foldernames.ts'

// In English; `roleName` gives them in the language shown.
export const ROLE_NAMES: Record<string, string> = {
  inbox: phrase('Inbox'),
  starred: phrase('Starred'),
  sent: phrase('Sent'),
  drafts: phrase('Drafts'),
  snoozed: phrase('Snoozed'),
  // Gmail's, what it sorts as important by itself.
  important: phrase('Important'),
  archive: phrase('Done'),
  all: phrase('All mail'),
  spam: phrase('Spam'),
  trash: phrase('Trash'),
  // Outlook's, where Teams keeps its chats; it goes among the user's own folders, as in Outlook, but no one can change it.
  history: phrase('Conversation History'),
}

/** The folders Exchange makes in every mailbox under names in the mailbox's language, by Graph's names for them (the server's `builtIn`). */
const BUILT_IN_NAMES: Record<string, string> = {
  outbox: phrase('Outbox'),
  conversationhistory: phrase('Conversation History'),
  syncissues: phrase('Sync Issues'),
  conflicts: phrase('Conflicts'),
  localfailures: phrase('Local Failures'),
  serverfailures: phrase('Server Failures'),
  rssfeeds: phrase('RSS Feeds'),
  calendar: phrase('Calendar'),
  contacts: phrase('Contacts'),
  tasks: phrase('Tasks'),
  notes: phrase('Notes'),
  journal: phrase('Journal'),
}

/** A role's name in the language shown, such as Sent for every account's sent mail. */
export const roleName = (role: string) => t(ROLE_NAMES[role] ?? role)
// The order the sidebar lists them in, as Gmail and Outlook do.
const ROLE_ORDER = ['inbox', 'starred', 'snoozed', 'important', 'drafts', 'sent', 'archive', 'all', 'spam', 'trash']

export { deletesForGood, GMAIL_OWN } from '../../../server/mail/foldernames.ts'

/** Whether an account lists `role`: in its folder with the role, or by the search that stands for it, as Gmail's Done. */
export const hasRole = (account: Account | undefined, list: Folder[] | undefined, role: string) =>
  roleSearch(account?.kind, role) !== null || Boolean(list?.some((f) => f.role === role))

/**
 * A folder's name as Dispatch shows it: by its role, or for Exchange's own folders in the language shown, another user's
 * inbox by whose it is, else its own.
 */
export const folderName = (f: Folder) =>
  f.role && ROLE_NAMES[f.role]
    ? roleName(f.role)
    : f.builtIn && BUILT_IN_NAMES[f.builtIn]
      ? t(BUILT_IN_NAMES[f.builtIn])
      : f.shared?.inbox && f.shared.owner
        ? f.shared.owner
        : f.name

/**
 * Whether the user may do `what` in a folder another user shares, as its rights (RFC 4314) say: `seen` keep what was read,
 * `flag` star, `move` take mail out (Done, Move, Delete, Snooze, Spam), `insert` put mail in, `create` make folders in it,
 * `change` rename, move or delete it. Anything in the user's own folders, and where the server doesn't say.
 */
export function mayIn(f: Folder | undefined, what: 'seen' | 'flag' | 'move' | 'insert' | 'create' | 'change') {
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
    // RFC 2086's d stood for both t and e.
    case 'move':
      return (has('t') || has('d')) && (has('e') || has('d'))
  }
}

/** The items in the order saved, those not in it after them in the order they came in. */
export function inOrder<T>(items: T[], key: (item: T) => string, order: string[] = []): T[] {
  const at = (item: T) => {
    const i = order.indexOf(key(item))
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => at(a) - at(b))
}

/** The keys with one moved to just before, or after, another. */
export function moved(keys: string[], from: string, to: string, after: boolean): string[] {
  const rest = keys.filter((k) => k !== from)
  const at = rest.indexOf(to)
  if (at < 0) return keys
  return [...rest.slice(0, at + (after ? 1 : 0)), from, ...rest.slice(at + (after ? 1 : 0))]
}

/**
 * An account's folders as the sidebar lists them: those with a role first, in their order, then the user's own by name,
 * each under the folder it is in, with how deep it is. A folder in one that isn't listed, or that has a role, starts a tree of its own.
 * Folders the user has dragged into an order keep it among the folders beside them.
 */
export function sidebarFolders(list: Folder[], order?: string[]): { folder: Folder; depth: number; parent: string | null }[] {
  const hasRole = (f: Folder) => !!f.role && ROLE_ORDER.includes(f.role)
  const roles = ROLE_ORDER.flatMap((role) => list.filter((f) => f.role === role))
  const byName = (a: Folder, b: Folder) => folderName(a).localeCompare(folderName(b), undefined, { numeric: true, sensitivity: 'base' })
  const treeOf = (folders: Folder[], first: Folder[]) => {
    const paths = new Set(folders.map((f) => f.path))
    const children = (parent: string | null) => folders.filter((f) => (parent === null ? !f.parent || !paths.has(f.parent) : f.parent === parent)).sort(byName)
    const tree = (siblings: Folder[], depth: number, parent: string | null): { folder: Folder; depth: number; parent: string | null }[] =>
      inOrder(siblings, (f) => f.path, order).flatMap((folder) => [
        { folder, depth, parent },
        ...(hasRole(folder) ? [] : tree(children(folder.path), depth + 1, folder.path)),
      ])
    return tree([...first, ...children(null)], 0, null)
  }
  // Folders others share come last, each owner's under their inbox where it is shared too.
  return [...treeOf(list.filter((f) => !hasRole(f) && !f.shared), roles), ...treeOf(list.filter((f) => f.shared), [])]
}
