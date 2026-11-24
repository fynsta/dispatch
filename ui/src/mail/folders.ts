
import { t } from '../i18n'
import { inOrder } from '../order'
import { EXCHANGE_NAMES, ROLE_NAMES, roleSearch } from '../../../server/mail/foldernames.ts'
import { spansAll } from '../../../server/feeds/spanning.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder } from '../../../server/api/mail.js'

/** A role's display name, translated; for example "Sent" for every account's sent folder. */
export const roleName = (role: string) => t(ROLE_NAMES[role] ?? role)
// Sidebar order of the role folders.
const ROLE_ORDER = ['inbox', 'starred', 'snoozed', 'important', 'drafts', 'sent', 'archive', 'all', 'spam', 'trash']
/** The roles All accounts shows together, in order, for roles any account has a folder for; the inbox is always shown. */
export const TOGETHER = ['inbox', 'drafts', 'sent', 'snoozed', 'archive', 'spam', 'trash']

/** Whether the account has `role`: a folder with that role, or a search standing in for it (Gmail's Done). */
export const hasRole = (account: Account | undefined, list: Folder[] | undefined, role: string) =>
  roleSearch(account, role) !== null || Boolean(list?.some((f) => f.role === role))

/** A folder's display name: its role's name, Exchange's built-in folder name (translated), the owner for another user's shared inbox, else its own name. */
export const folderName = (f: Folder) =>
  f.role && ROLE_NAMES[f.role]
    ? roleName(f.role)
    : f.builtIn && EXCHANGE_NAMES[f.builtIn]
      ? t(EXCHANGE_NAMES[f.builtIn][0])
      : f.shared?.inbox && f.shared.owner
        ? f.shared.owner
        : f.name

/** A feeds folder's name as shown: one that spans every feed in the language shown, the user's own as they named it. */
export const feedName = (f: Folder) => (spansAll(f.path) ? t(f.name) : f.name)

/** The folder a view of an account shows: its `folder`, else the account's inbox. */
export const folderAt = (folders: Record<string, Folder[]>, { account, folder }: { account?: string; folder?: string }) =>
  (folders[account ?? ''] ?? []).find((f) => (folder ? f.path === folder : f.role === 'inbox'))

/**
 * An account's folders in sidebar order, each with its depth and parent: role folders first, then the user's own by
 * name, nested under their parent folders. A folder whose parent is unlisted or has a role starts its own tree.
 * A user-defined `order` is kept among siblings.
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
  // Shared folders come last, each owner's under their inbox when that is shared too.
  return [...treeOf(list.filter((f) => !hasRole(f) && !f.shared), roles), ...treeOf(list.filter((f) => f.shared), [])]
}

/** The rows of `sidebarFolders` that show while the folders `folded` names are folded, each with whether it holds others. */
export function unfoldedFolders(rows: ReturnType<typeof sidebarFolders>, folded: (path: string) => boolean) {
  const parentOf = new Map(rows.map((r) => [r.folder.path, r.parent]))
  const hidden = (parent: string | null): boolean => parent !== null && (folded(parent) || hidden(parentOf.get(parent) ?? null))
  return rows.filter((r) => !hidden(r.parent)).map((r) => ({ ...r, holds: rows.some((other) => other.parent === r.folder.path) }))
}
