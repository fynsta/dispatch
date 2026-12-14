import { t } from '../i18n'
import { inOrder } from '../order'
import { EXCHANGE_NAMES, GMAIL_OWN, ROLE_NAMES, roleSearch } from '../../../server/mail/foldernames.ts'
import { spansAll } from '../../../server/feeds/spanning.ts'
import type { Account } from '../../../server/api/accounts.ts'
import { Folders, type Folder, type Label, type View } from '../../../server/api/mail.ts'
import { labelsAreFolders } from '../../../server/mail/providers.ts'
import { inNameOrder } from '../../../server/text/fold.ts'

export const roleName = (role: string) => t(ROLE_NAMES[role] ?? role)
const ROLE_ORDER = ['inbox', 'starred', 'snoozed', 'important', 'drafts', 'sent', 'archive', 'all', 'spam', 'trash']
export const TOGETHER = ['inbox', 'drafts', 'sent', 'snoozed', 'archive', 'spam', 'trash']

export const NO_FOLDERS = new Folders([])

export const hasRole = (account: Account | undefined, list: Folders | undefined, role: string) => roleSearch(account, role) !== null || Boolean(list?.byRole(role))

export const folderName = (f: Folder) =>
  f.role && ROLE_NAMES[f.role]
    ? roleName(f.role)
    : f.builtIn && EXCHANGE_NAMES[f.builtIn]
      ? t(EXCHANGE_NAMES[f.builtIn][0])
      : f.shared?.inbox && f.shared.owner
        ? f.shared.owner
        : f.name

export const feedName = (f: Folder) => (spansAll(f.path) ? t(f.name) : f.name)

// Gmail's labels are folders whose paths are their names.
export const namedInReader = (message: { folder: string; role: string | null }, shown: { folder?: string; role: string | null; labels: string[] }) =>
  message.folder !== shown.folder &&
  !shown.labels.includes(message.folder) &&
  (message.role ? ['trash', 'spam'].includes(message.role) && message.role !== shown.role : true)

export const isLabelFolder = (f: Folder) => !f.role && !f.shared && !GMAIL_OWN.test(f.path)

export const isGmailLabel = (account: Account, f: Folder) => labelsAreFolders(account) && isLabelFolder(f)

export const labelView =(account: Account, name: string): View => (labelsAreFolders(account) ? { account: account.id, folder: name } : { account: account.id, label: name })

export const labelsIn = (list: Folders): Label[] => list.all.filter(isLabelFolder).map((f) => ({ name: f.path, color: f.color ?? null }))

export const viewedFolder = (folders: Record<string, Folders>, { account, folder }: { account?: string; folder?: string }) =>
  folder ? folders[account ?? '']?.at(folder) : folders[account ?? '']?.byRole('inbox')

export const viewOf = (account: string, folder: Folder): View => (folder.role === 'inbox' ? { account } : { account, folder: folder.path })

export function sidebarFolders(folders: Folders, order?: string[]): { folder: Folder; depth: number; parent: string | null }[] {
  const pinned = (f: Folder) => !!f.role && ROLE_ORDER.includes(f.role)
  const roles = ROLE_ORDER.flatMap((role) => folders.withRole(role))
  const byName = (a: Folder, b: Folder) => inNameOrder(folderName(a), folderName(b))
  const treeOf = (members: Folder[], first: Folder[]) => {
    const paths = new Set(members.map((f) => f.path))
    const children = (parent: string | null) => members.filter((f) => (parent === null ? !f.parent || !paths.has(f.parent) : f.parent === parent)).sort(byName)
    const tree = (siblings: Folder[], depth: number, parent: string | null): { folder: Folder; depth: number; parent: string | null }[] =>
      inOrder(siblings, (f) => f.path, order).flatMap((folder) => [
        { folder, depth, parent },
        ...(pinned(folder) ? [] : tree(children(folder.path), depth + 1, folder.path)),
      ])
    return tree([...first, ...children(null)], 0, null)
  }
  return [...treeOf(folders.all.filter((f) => !pinned(f) && !f.shared), roles), ...treeOf(folders.all.filter((f) => f.shared), [])]
}

export function unfoldedFolders(rows: ReturnType<typeof sidebarFolders>, folded: (path: string) => boolean) {
  const parentOf = new Map(rows.map((r) => [r.folder.path, r.parent]))
  const hidden = (parent: string | null): boolean => parent !== null && (folded(parent) || hidden(parentOf.get(parent) ?? null))
  return rows.filter((r) => !hidden(r.parent)).map((r) => ({ ...r, holds: rows.some((other) => other.parent === r.folder.path) }))
}
