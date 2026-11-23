import { call } from '../api'
import { accountBeside, accountName } from '../../../server/accounts/names.ts'
import { holdsFolders, mayIn, refusal } from '../../../server/mail/foldernames.ts'
import { providerOf } from '../../../server/mail/providers.ts'
import { folderAt, folderName } from '../mail/folders'
import type { Trash } from '../mail/FolderDialogs'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { named, type Command } from '../components/Palette'
import type { View } from './view'
import type { Data } from './data'
import { askColor, askName, type Shared } from './shared'
import type { useMailFiles } from './useMailFiles'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder } from '../../../server/api/mail.js'

/** What separates a folder's name from its parent's in an account's folders, as their nested ones show; undefined while none is nested. */
const delimiterIn = (list: Folder[]) => {
  const nested = list.find((f) => f.parent && f.path.startsWith(f.parent))
  return nested?.path.charAt(nested.parent!.length)
}

/** Whether a folder can be renamed, moved or deleted: one without a role, and a shared one only as far as its sharer's rights allow. */
const changeable = (f: Folder) => !f.role && mayIn(f, 'change')
/** Whether a folder can have a color of its own: any without a role. */
const colorable = (f: Folder) => !f.role

/**
 * Why the server would refuse a folder called `name` in `parent` (a path, null for top level) among the account's
 * folders `list`; null when it would accept. The delimiter comes from existing nested folders, is '/' for Gmail, and
 * otherwise unknown (the server decides).
 */
export function folderRefuses(account: Account, list: Folder[], name: string, parent: string | null, itself?: string) {
  const delimiter = delimiterIn(list) ?? (providerOf(account).labels ? '/' : null)
  const refused = refusal({ account, list, delimiter, name, parent, itself })
  return refused && t(refused.text, refused.values)
}

/**
 * The user's own folders (create, rename, move, color, delete) from ⌘K and the sidebar menu, Clear Trash, and the
 * account picker for commands that act on accounts.
 */
export function folderActions({
  accounts,
  accountOf,
  notify,
  setOverlay,
  k,
  folders,
  refreshFolders,
  makeFolder,
  refreshSettings,
  view,
  setView,
  show,
  load,
  importFolder,
  pickImport,
  exportFolder,
}: Shared & Pick<ReturnType<typeof useMailFiles>, 'importFolder' | 'pickImport' | 'exportFolder'> & {
  folders: Record<string, Folder[]>
  refreshFolders: () => Promise<Record<string, Folder[]>>
  makeFolder: Data['makeFolder']
  refreshSettings: Data['refreshSettings']
  view: View
  setView: (view: View) => void
  /** Shows a view; picking a view ends any search. */
  show: (view: View) => void
  load: () => void
}) {
  /** The folders after one was renamed, moved or deleted, and the sidebar's order, which the server changed with them. */
  const foldersChanged = () => Promise.all([refreshFolders(), refreshSettings('sidebar')])

  /** ⌘K → Folder color: picks one of the user's own folders, then one of the colors. */
  function colorFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Color for folder…'), colorable, colorFolder)
    const set = (color: string | null) =>
      call('POST /api/folders/color', { accountId: account.id, path: folder.path, color })
        .then(refreshFolders)
        .catch((e) => notify(e.message))
    askColor(setOverlay, t('Color for {folder}…', { folder: folder.name }), providerOf(account).labels ? t('In Gmail too') : t('In Dispatch'), (c) => set(c && c.color))
  }

  /** Picks one of the user's own folders (any account) that `fits` a folder command, as its menu offers it. */
  function chooseOwnFolder(placeholder: string, fits: (folder: Folder) => boolean, onPick: (account: Account, folder: Folder) => void) {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? []).filter(fits).map((f) => ({ id: `own:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => onPick(a, f) })),
    )
    if (!commands.length) return notify(shown(t('There are no folders of your own yet; ⌘K → New folder makes one.')))
    setOverlay({ name: 'palette', commands, placeholder })
  }

  /** ⌘K → New folder: asks for the account, then the name. From the sidebar the account and parent folder are already known. */
  function newFolder(account?: Account, parent: Folder | null = null) {
    if (!account) return chooseAccounts(t('New folder in…'), ([a]) => newFolder(a))
    const place = parent ? folderName(parent) : accountName(account)
    askName(setOverlay, {
      placeholder: t('Name of the new folder in {place}…', { place }),
      group: t('Folder'),
      label: (name) => named('New folder {name} in {place}', { name, place }),
      onName: async (name) => {
        try {
          const { path } = await makeFolder(account.id, name, parent?.path)
          notify(t('Made the folder {name}', { name }))
          show({ account: account.id, folder: path })
        } catch (e) {
          notify((e as Error).message)
        }
      },
      refused: (name) => folderRefuses(account, folders[account.id] ?? [], name, parent?.path ?? null),
    })
  }

  /** Renames a folder, or with `parent` moves it there (null: out of any parent). The view follows it and the sidebar order is kept. */
  async function changeFolder(account: Account, folder: Folder, change: { name?: string; parent?: string | null }, done: string) {
    try {
      const { moved } = await call('POST /api/folders/rename', { accountId: account.id, path: folder.path, ...change })
      await foldersChanged()
      const movedView = view.account === account.id && moved.find((m) => m.from === view.folder)
      if (movedView) setView({ account: account.id, folder: movedView.to })
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → Rename folder. */
  function renameFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Rename folder…'), changeable, (a, f) => renameFolder(a, f))
    askName(setOverlay, {
      placeholder: t('New name for {folder}…', { folder: folder.name }),
      group: t('Folder'),
      initial: folder.name,
      label: (name) => named('Rename {folder} to {name}', { folder: folder.name, name }),
      onName: (name) => changeFolder(account, folder, { name }, t('Renamed {folder} to {name}', { folder: folder.name, name })),
      refused: (name) => folderRefuses(account, folders[account.id] ?? [], name, folder.parent ?? null, folder.path),
    })
  }

  /**
   * ⌘K → Move folder: into the inbox (not on Gmail, whose labels can't be inside it) or another folder of the same
   * account, or out of its parent. Not into itself or its own subfolders.
   */
  function moveFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Move folder…'), changeable, (a, f) => moveFolder(a, f))
    const list = folders[account.id] ?? []
    const delimiter = delimiterIn(list)
    const inIt = (f: Folder) => f.path === folder.path || Boolean(delimiter && f.path.startsWith(folder.path + delimiter))
    const places = list.filter((f) => holdsFolders(account, f) && !inIt(f) && f.path !== folder.parent)
    const parent = folder.parent ? folderAt(folders, { account: account.id, folder: folder.parent }) : undefined
    const from = parent ? folderName(parent) : (folder.parent ?? '')
    const move = (to: Folder | null) =>
      changeFolder(
        account,
        folder,
        { parent: to?.path ?? null },
        to ? t('Moved {folder} into {to}', { folder: folder.name, to: folderName(to) }) : t('Moved {folder} out of {from}', { folder: folder.name, from }),
      )
    setOverlay({
      name: 'palette',
      commands: [
        ...(folder.parent ? [{ id: 'parent:none', ...named('Out of {from}', { from }), group: accountName(account), run: () => move(null) }] : []),
        ...places.map((f) => ({ id: `parent:${f.path}`, label: f.role ? folderName(f) : f.path, group: accountName(account), run: () => move(f) })),
      ],
      placeholder: t('Move {folder} into…', { folder: folder.name }),
    })
  }

  /** ⌘K → Delete folder: opens a confirmation that shows how many folders and messages go with it, once counted. */
  function deleteFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Delete folder…'), changeable, (a, f) => deleteFolder(a, f))
    setOverlay({ name: 'delete-folder', account, folder })
    call('GET /api/folders/size', { account: account.id, path: folder.path })
      .then((size) => setOverlay((o) => (o?.name === 'delete-folder' && o.folder === folder ? { ...o, size } : o)))
      .catch((e) => (setOverlay(null), notify(e.message)))
  }

  async function confirmDeleteFolder(account: Account, folder: Folder) {
    try {
      const { deleted } = await call('POST /api/folders/delete', { accountId: account.id, path: folder.path })
      if (view.account === account.id && view.folder && deleted.includes(view.folder)) setView({ account: account.id })
      await foldersChanged()
      notify(t('Deleted {folder}', { folder: folder.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Clear Trash for one account, or for every account's Trash under All accounts; asks first, with the number of messages per account. */
  function clearTrash(trashes: Trash[]) {
    setOverlay({ name: 'clear-trash', trashes })
    trashes.forEach(({ account, folder }) =>
      call('GET /api/folders/size', { account: account.id, path: folder.path })
        .then((size) =>
          setOverlay((o) => (o?.name === 'clear-trash' ? { ...o, trashes: o.trashes.map((trash) => (trash.folder === folder && trash.account === account ? { ...trash, size } : trash)) } : o)),
        )
        .catch((e) => (setOverlay(null), notify(e.message))),
    )
  }

  async function confirmClearTrash(trashes: Trash[]) {
    notify(t('Clearing Trash…'), false, 15_000)
    let deleted = 0
    const failed: string[] = []
    // One account at a time, so a failure doesn't undo the others.
    for (const { account, folder } of trashes) {
      try {
        deleted += (await call('POST /api/folders/empty', { accountId: account.id, path: folder.path })).deleted
      } catch (e) {
        failed.push(`${accountName(account)}: ${(e as Error).message}`)
      }
    }
    if (view.role === 'trash' || trashes.some(({ account, folder }) => view.account === account.id && view.folder === folder.path)) load()
    if (failed.length) notify(failed.join(' · '))
    else notify(deleted ? tn(deleted, 'Deleted {n} message in Trash for good', 'Deleted {n} messages in Trash for good') : t('Trash was already empty'))
  }

  /** A folder's or an account's menu in the sidebar; with no account (All accounts), New folder… asks which. */
  function folderMenu(accountId: string | undefined, path?: string): Command[] {
    if (accountId === undefined) return [{ id: 'menu:new', label: t('New folder…'), group: '', run: () => newFolder() }]
    const account = accountOf(accountId)
    if (!account) return []
    const folder = path ? folderAt(folders, { account: accountId, folder: path }) : undefined
    const canHold = (!folder || holdsFolders(account, folder)) && mayIn(folder, 'create')
    const changes = folder && changeable(folder)
    return [
      ...(canHold ? [{ id: 'menu:new', label: folder ? t('New folder inside…') : t('New folder…'), group: '', run: () => newFolder(account, folder ?? null) }] : []),
      ...(changes ? [{ id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFolder(account, folder) }, { id: 'menu:move', label: t('Move to…'), group: '', run: () => moveFolder(account, folder) }] : []),
      ...(folder && colorable(folder) ? [{ id: 'menu:color', label: t('Color…'), group: '', run: () => colorFolder(account, folder) }] : []),
      ...(changes ? [{ id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => deleteFolder(account, folder) }] : []),
      ...(folder ? folderFileCommands(account, folder) : []),
    ]
  }

  /** The menu's file commands: import into and export from the folder, and Clear Trash. */
  function folderFileCommands(account: Account, folder: Folder): Command[] {
    const group = 'file'
    const shownHere = importFolder()
    return [
      ...(shownHere?.account === account.id && shownHere.folder.path === folder.path && mayIn(folder, 'insert')
        ? [{ id: 'menu:import', label: t('Import mail…'), group, keys: k('import-mail'), run: pickImport }]
        : []),
      { id: 'menu:export', label: t('Export as mbox'), group, keys: shownHere?.account === account.id && shownHere.folder.path === folder.path ? k('export-folder') : undefined, run: () => exportFolder(account.id, folder) },
      ...(folder.role === 'trash' ? [{ id: 'menu:clear', label: t('Clear Trash…'), group, danger: true, run: () => clearTrash([{ account, folder }]) }] : []),
    ]
  }

  /** Picks the accounts a command acts on (with `all`, also an "All accounts" choice); skipped when there is only one. */
  function chooseAccounts(placeholder: string, onPick: (list: Account[]) => void, { all = false, among = accounts ?? [] } = {}) {
    if (among.length === 1) return onPick(among)
    setOverlay({
      name: 'palette',
      commands: [
        ...(all ? [{ id: 'accounts:all', label: t('All accounts'), group: tn(among.length, '{n} account', '{n} accounts'), run: () => onPick(among) }] : []),
        ...among.map((a) => ({ id: `accounts:${a.id}`, label: accountName(a), group: accountBeside(a), run: () => onPick([a]) })),
      ],
      placeholder,
    })
  }

  const folderCommands = (): Command[] => [
    { id: 'folder-color', label: t('Folder color'), group: t('Folders'), run: () => colorFolder() },
    { id: 'rename-folder', label: t('Rename folder'), group: t('Folders'), run: () => renameFolder() },
    { id: 'move-folder', label: t('Move folder'), group: t('Folders'), run: () => moveFolder() },
    { id: 'delete-folder', label: t('Delete folder'), group: t('Folders'), run: () => deleteFolder() },
  ]

  return { newFolder, confirmDeleteFolder, clearTrash, confirmClearTrash, folderMenu, chooseAccounts, commands: folderCommands }
}
