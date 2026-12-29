import { call } from '../api'
import { accountBeside, accountName } from '../../../server/accounts/names.ts'
import { holdsFolders, mayIn, refusal } from '../../../server/mail/foldernames.ts'
import { labelsAreFolders } from '../../../server/mail/providers.ts'
import { folderName, NO_FOLDERS, roleName, viewedFolder } from '../mail/folders'
import type { Trash } from '../mail/FolderDialogs'
import { t, tn } from '../i18n'
import { keyOrDash } from '../keys'
import { named, type Command } from '../components/Palette'
import type { View } from '../mail/view'
import type { Data } from './data'
import { askColorFor, askName, askRename } from './asking'
import type { Shared } from './screen'
import { failed } from '../toast'
import { markAllRead, markReadCommand, type Place } from './markAllRead'
import type { useMailFiles } from './useMailFiles'
import type { SectionId } from '../../../server/sections.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { Folder } from '../../../server/api/mail.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

type Marked = { places: Place[]; name: string }

const delimiterIn = (list: Folder[]) => {
  const nested = list.find((f) => f.parent && f.path.startsWith(f.parent))
  return nested?.path.charAt(nested.parent!.length)
}

const changeable = (f: Folder) => !f.role && mayIn(f, 'change')
const colorable = (f: Folder) => !f.role

export function folderRefuses(account: Account, list: Folder[], name: string, parent: string | null, itself?: string) {
  const delimiter = delimiterIn(list) ?? (labelsAreFolders(account) ? '/' : null)
  const refused = refusal({ account, list, delimiter, name, parent, itself })
  return refused && t(refused.text, refused.values)
}

export function trashesOfView(view: View, accounts: Account[], folders: Data['folders'], folderOfView: Folder | undefined): Trash[] {
  if (view.role === 'trash') return accounts.flatMap((account) => (folders[account.id] ?? NO_FOLDERS).withRole('trash').map((folder) => ({ account, folder })))
  const account = accounts.find((a) => a.id === view.account)
  return account && folderOfView?.role === 'trash' ? [{ account, folder: folderOfView }] : []
}

export function folderActions({
  accounts,
  accountOf,
  notify,
  remember,
  setOverlay,
  k,
  folders,
  refreshFolders,
  makeFolder,
  refreshSettings,
  section,
  view,
  search,
  setView,
  show,
  reload,
  refresh,
  folderShown,
  pickImport,
  exportFolder,
}: Shared & Pick<ReturnType<typeof useMailFiles>, 'folderShown' | 'pickImport' | 'exportFolder'> & {
  folders: Data['folders']
  refreshFolders: Data['refreshFolders']
  makeFolder: Data['makeFolder']
  refreshSettings: Data['refreshSettings']
  section: SectionId
  view: View
  search: string
  setView: (view: View) => void
  show: (view: View) => void
  reload: () => void
  refresh: () => Promise<void>
}) {
  const foldersChanged = () => Promise.all([refreshFolders(), refreshSettings()])

  const markMailRead = ({ places, name }: Marked) =>
    markAllRead(
      { notify, remember },
      { places, name, after: () => void refresh(), told: (n) => tn(n, 'Marked {n} message in {name} read', 'Marked {n} messages in {name} read', { name }) },
    )

  function inEveryAccount(role: string): Marked | undefined {
    const places = (accounts ?? []).flatMap((a) => {
      const folder = folders[a.id]?.byRole(role)
      return folder && mayIn(folder, 'seen') ? [{ accountId: a.id, folder: folder.path }] : []
    })
    return places.length ? { places, name: t('{folder}, all accounts', { folder: roleName(role) }) } : undefined
  }

  const inboxOf = (account: Account): Marked => ({ places: [{ accountId: account.id }], name: t('{account}’s Inbox', { account: accountName(account) }) })

  function placeShown(): Marked | undefined {
    if (section !== 'mail' || search || view.label || view.split) return undefined
    if (!view.account) return inEveryAccount(view.role ?? 'inbox')
    const account = accountOf(view.account)
    if (!account || view.role) return undefined
    if (!view.folder) return inboxOf(account)
    const folder = viewedFolder(folders, view)
    return folder && mayIn(folder, 'seen') ? { places: [{ accountId: account.id, folder: folder.path }], name: folderName(folder) } : undefined
  }

  const markInboxRead = (accountId: string) => {
    const account = accountOf(accountId)
    if (account) void markMailRead(inboxOf(account))
  }

  function colorFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Color for folder…'), colorable, colorFolder)
    askColorFor(setOverlay, folder.name, (c, done) =>
      call('POST /api/folders/color', { accountId: account.id, path: folder.path, color: c && c.color })
        .then(refreshFolders)
        .then(() => notify(done))
        .catch(failed(notify)),
    )
  }

  function chooseOwnFolder(placeholder: string, fits: (folder: Folder) => boolean, onPick: (account: Account, folder: Folder) => void) {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? NO_FOLDERS).all.filter(fits).map((f) => ({ id: `own:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => onPick(a, f) })),
    )
    if (!commands.length) return notify(t('No folders of your own yet. Make one with {palette} → New folder.', { palette: keyOrDash(k('palette')) }))
    setOverlay({ name: 'palette', commands, placeholder })
  }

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
      refused: (name) => folderRefuses(account, (folders[account.id] ?? NO_FOLDERS).all, name, parent?.path ?? null),
    })
  }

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

  function renameFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Rename folder…'), changeable, (a, f) => renameFolder(a, f))
    askRename(
      setOverlay,
      folder.name,
      t('Folder'),
      (name, done) => changeFolder(account, folder, { name }, done),
      (name) => folderRefuses(account, (folders[account.id] ?? NO_FOLDERS).all, name, folder.parent ?? null, folder.path),
    )
  }

  function moveFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Move folder…'), changeable, (a, f) => moveFolder(a, f))
    const list = (folders[account.id] ?? NO_FOLDERS).all
    const delimiter = delimiterIn(list)
    const inIt = (f: Folder) => f.path === folder.path || Boolean(delimiter && f.path.startsWith(folder.path + delimiter))
    const places = list.filter((f) => holdsFolders(account, f) && !inIt(f) && f.path !== folder.parent)
    const parent = folder.parent ? folders[account.id]?.at(folder.parent) : undefined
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
    notify(t('Clearing Trash…'), false, 15 * SECOND_MS)
    let deleted = 0
    const failed: string[] = []
    for (const { account, folder } of trashes) {
      try {
        deleted += (await call('POST /api/folders/empty', { accountId: account.id, path: folder.path })).deleted
      } catch (e) {
        failed.push(`${accountName(account)}: ${(e as Error).message}`)
      }
    }
    if (view.role === 'trash' || trashes.some(({ account, folder }) => view.account === account.id && view.folder === folder.path)) reload()
    if (failed.length) notify(failed.join(' · '))
    else notify(deleted ? tn(deleted, 'Deleted {n} message in Trash for good', 'Deleted {n} messages in Trash for good') : t('Trash was already empty'))
  }

  function folderMenu(accountId: string | undefined, path?: string, role = 'inbox'): Command[] {
    const read = (marked: Marked | undefined): Command[] => (marked ? [{ id: 'menu:read', label: t('Mark all read'), group: '', run: () => void markMailRead(marked) }] : [])
    if (accountId === undefined) return [...read(inEveryAccount(role)), { id: 'menu:new', label: t('New folder…'), group: '', run: () => newFolder() }]
    const account = accountOf(accountId)
    if (!account) return []
    const folder = path ? folders[accountId]?.at(path) : undefined
    const canHold = (!folder || holdsFolders(account, folder)) && mayIn(folder, 'create')
    const changes = folder && changeable(folder)
    return [
      ...read(folder && mayIn(folder, 'seen') ? { places: [{ accountId, folder: folder.path }], name: folderName(folder) } : undefined),
      ...(canHold ? [{ id: 'menu:new', label: folder ? t('New folder inside…') : t('New folder…'), group: '', run: () => newFolder(account, folder ?? null) }] : []),
      ...(changes ? [{ id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFolder(account, folder) }, { id: 'menu:move', label: t('Move to…'), group: '', run: () => moveFolder(account, folder) }] : []),
      ...(folder && colorable(folder) ? [{ id: 'menu:color', label: t('Color…'), group: '', run: () => colorFolder(account, folder) }] : []),
      ...(changes ? [{ id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => deleteFolder(account, folder) }] : []),
      ...(folder ? folderFileCommands(account, folder) : []),
    ]
  }

  function folderFileCommands(account: Account, folder: Folder): Command[] {
    const group = 'file'
    const shownHere = folderShown()
    return [
      ...(shownHere?.account === account.id && shownHere.folder.path === folder.path && mayIn(folder, 'insert')
        ? [{ id: 'menu:import', label: t('Import mail…'), group, keys: k('import-mail'), run: pickImport }]
        : []),
      { id: 'menu:export', label: t('Export as mbox…'), group, keys: shownHere?.account === account.id && shownHere.folder.path === folder.path ? k('export-folder') : undefined, run: () => exportFolder(account.id, folder) },
      ...(folder.role === 'trash' ? [{ id: 'menu:clear', label: t('Clear Trash…'), group, danger: true, run: () => clearTrash([{ account, folder }]) }] : []),
    ]
  }

  function chooseAccounts(placeholder: string, onPick: (list: Account[]) => void, { all = false } = {}) {
    const among = accounts ?? []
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

  function readCommand(): Command[] {
    const shown = placeShown()
    return shown ? [markReadCommand(shown.name, t('Folders'), () => void markMailRead(shown))] : []
  }

  const folderCommands = (): Command[] => [
    ...readCommand(),
    { id: 'folder-color', label: t('Folder color…'), group: t('Folders'), run: () => colorFolder() },
    { id: 'rename-folder', label: t('Rename folder…'), group: t('Folders'), run: () => renameFolder() },
    { id: 'move-folder', label: t('Move folder…'), group: t('Folders'), run: () => moveFolder() },
    { id: 'delete-folder', label: t('Delete folder…'), group: t('Folders'), run: () => deleteFolder() },
  ]

  return { newFolder, confirmDeleteFolder, clearTrash, confirmClearTrash, folderMenu, markInboxRead, chooseAccounts, commands: folderCommands }
}
