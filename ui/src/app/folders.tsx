import type { RefObject } from 'react'
import { accountName, call, FEEDS, FOLDER_COLORS, mboxUrl, type Account, type Folder, type FolderSize } from '../api'
import { refusal } from '../../../server/mail/foldernames.ts'
import { Confirm } from '../components/Confirm'
import { folderName, mayIn } from '../mail/folders'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { named, type Command } from '../components/Palette'
import type { View } from '../mail/Sidebar'
import { KIND_NAMES, type Shared, type Trash } from './shared'

/** What happens to a deleted folder's messages: on Gmail the folder is a label, so they stay in All Mail. */
const whatGoes = (account: Account, { messages }: FolderSize) =>
  !messages
    ? t('It holds no messages.')
    : account.kind === 'google'
      ? tn(messages, 'Its {n} message stays in All mail.', 'Its {n} messages stay in All mail.')
      : tn(messages, '{n} message will be deleted.', '{n} messages will be deleted.')

/**
 * The user's own folders (create, rename, move, color, delete) from ⌘K and the sidebar menu, Clear Trash, and the
 * account picker for commands that act on accounts.
 */
export function folderActions({
  accounts,
  setSettings,
  notify,
  setOverlay,
  k,
  folders,
  refreshFolders,
  view,
  setView,
  show,
  load,
  feedMenu,
  importFolder,
  importInput,
  download,
}: Shared & {
  folders: Record<string, Folder[]>
  refreshFolders: () => Promise<Record<string, Folder[]>>
  view: View
  setView: (view: View) => void
  /** Shows a view; picking a view ends any search. */
  show: (view: View) => void
  load: () => void
  feedMenu: (path?: string) => Command[]
  importFolder: () => { account: string; folder: Folder; name: string } | undefined
  importInput: RefObject<HTMLInputElement | null>
  download: (url: string) => void
}) {
  /** ⌘K → Folder color: palette of every account's own folders, then of the available colors. */
  function chooseFolderColor() {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? [])
        .filter((f) => !f.role)
        .map((f) => ({ id: `color:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => chooseColorOf(a, f) })),
    )
    setOverlay({ name: 'palette', commands, placeholder: t('Color for folder…') })
  }

  function chooseColorOf(account: Account, folder: Folder) {
    const set = (color: string | null) =>
      call('POST /api/folders/color', { accountId: account.id, path: folder.path, color })
        .then(refreshFolders)
        .catch((e) => notify(e.message))
    const where = account.kind === 'google' ? t('In Gmail too') : t('In Dispatch')
    setOverlay({
      name: 'palette',
      commands: [
        ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: where, swatch: c.shown, run: () => set(c.color) })),
        { id: 'color:none', label: t('No color'), group: where, swatch: null, run: () => set(null) },
      ],
      placeholder: t('Color for {folder}…', { folder: folder.name }),
    })
  }

  /** Picks one of the user's own folders (any account) for a folder command. */
  function chooseOwnFolder(placeholder: string, onPick: (account: Account, folder: Folder) => void) {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? []).filter((f) => !f.role).map((f) => ({ id: `own:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => onPick(a, f) })),
    )
    if (!commands.length) return notify(shown(t('There are no folders of your own yet; ⌘K → New folder makes one.')))
    setOverlay({ name: 'palette', commands, placeholder })
  }

  /** Asks for a folder name in the palette; ↵ takes the typed text. When `refused` returns a reason (see folderRefuses) it is shown instead and ↵ does nothing. */
  function askFolderName(
    placeholder: string,
    initial: string,
    label: (name: string) => Pick<Command, 'label' | 'shown'>,
    onName: (name: string) => void,
    refused: (name: string) => string | null = () => null,
  ) {
    setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed: (name) => refused(name) ?? { id: 'name', ...label(name), group: t('Folder'), run: () => onName(name) } })
  }

  /**
   * Why the server would refuse a folder called `name` in `parent` (a path, null for top level), using the server's own
   * rules (server/mail/foldernames.ts); null when it would accept. The delimiter comes from existing nested folders,
   * is '/' for Gmail, and otherwise unknown (the server decides).
   */
  function folderRefuses(account: Account, name: string, parent: string | null, itself?: string) {
    const list = folders[account.id] ?? []
    const nested = list.find((f) => f.parent && f.path.startsWith(f.parent))
    const delimiter = nested ? nested.path.charAt(nested.parent!.length) : account.kind === 'google' ? '/' : null
    const refused = refusal({ kind: account.kind, list, delimiter, name, parent, itself })
    return refused && t(refused.text, refused.values)
  }

  /** ⌘K → New folder: asks for the account, then the name. From the sidebar the account and parent folder are already known. */
  function newFolder(account?: Account, parent: Folder | null = null) {
    if (!account) return chooseAccounts(t('New folder in…'), ([a]) => newFolder(a))
    const place = parent ? folderName(parent) : accountName(account)
    askFolderName(t('Name of the new folder in {place}…', { place }), '', (name) => named('New folder {name} in {place}', { name, place }), async (name) => {
      try {
        const { path } = await call('POST /api/folders', { accountId: account.id, name, parent: parent?.path ?? null })
        await refreshFolders()
        notify(t('Made the folder {name}', { name }))
        show({ account: account.id, folder: path })
      } catch (e) {
        notify((e as Error).message)
      }
    }, (name) => folderRefuses(account, name, parent?.path ?? null))
  }

  /** Renames a folder, or with `parent` moves it there (null: out of any parent). The view follows it and the sidebar order is kept. */
  async function changeFolder(account: Account, folder: Folder, change: { name?: string; parent?: string | null }, done: string) {
    try {
      const { moved } = await call('POST /api/folders/rename', { accountId: account.id, path: folder.path, ...change })
      await Promise.all([refreshFolders(), call('GET /api/settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      const movedView = view.account === account.id && moved.find((m) => m.from === view.folder)
      if (movedView) setView({ account: account.id, folder: movedView.to })
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** ⌘K → Rename folder. */
  function renameFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Rename folder…'), (a, f) => renameFolder(a, f))
    askFolderName(
      t('New name for {folder}…', { folder: folder.name }),
      folder.name,
      (name) => named('Rename {folder} to {name}', { folder: folder.name, name }),
      (name) => changeFolder(account, folder, { name }, t('Renamed {folder} to {name}', { folder: folder.name, name })),
      (name) => folderRefuses(account, name, folder.parent ?? null, folder.path),
    )
  }

  /**
   * ⌘K → Move folder: into the inbox (not on Gmail, whose labels can't be inside it) or another folder of the same
   * account, or out of its parent. Not into itself or its own subfolders.
   */
  function moveFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Move folder…'), (a, f) => moveFolder(a, f))
    const list = folders[account.id] ?? []
    // A child's path is its parent's path plus the server's delimiter.
    const inIt = (f: Folder) => f.path === folder.path || (f.parent && f.path.startsWith(folder.path + f.path.charAt(f.parent.length)))
    const places = list.filter((f) => (!f.role || (f.role === 'inbox' && account.kind !== 'google')) && !inIt(f) && f.path !== folder.parent)
    const parent = list.find((f) => f.path === folder.parent)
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
    if (!account || !folder) return chooseOwnFolder(t('Delete folder…'), (a, f) => deleteFolder(a, f))
    setOverlay({ name: 'delete-folder', account, folder })
    call('GET /api/folders/size', { account: account.id, path: folder.path })
      .then((size) => setOverlay((o) => (o?.name === 'delete-folder' && o.folder === folder ? { ...o, size } : o)))
      .catch((e) => (setOverlay(null), notify(e.message)))
  }

  async function confirmDeleteFolder(account: Account, folder: Folder) {
    try {
      const { deleted } = await call('POST /api/folders/delete', { accountId: account.id, path: folder.path })
      if (view.account === account.id && view.folder && deleted.includes(view.folder)) setView({ account: account.id })
      await Promise.all([refreshFolders(), call('GET /api/settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      notify(t('Deleted {folder}', { folder: folder.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Confirmation dialog before deleting a folder; shows the counts once known. */
  function deleteFolderDialog({ account, folder, size }: { account: Account; folder: Folder; size?: FolderSize }, onClose: () => void) {
    return (
      <Confirm
        title={t('Delete {folder}?', { folder: folder.name })}
        detail={[size && size.folders > 1 ? tn(size.folders - 1, 'The {n} folder in it goes too.', 'The {n} folders in it go too.') : '', size ? whatGoes(account, size) : t('Counting…')]
          .filter(Boolean)
          .join(' ')}
        confirm={t('Delete {folder}', { folder: folder.name })}
        cancel={t('Keep')}
        danger
        waiting={!size}
        onConfirm={() => confirmDeleteFolder(account, folder)}
        onClose={onClose}
      />
    )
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

  /** Sidebar context menu for a folder, or for the account when `path` is omitted. */
  function folderMenu(accountId: string, path?: string): Command[] {
    if (accountId === FEEDS) return feedMenu(path)
    const account = accounts?.find((a) => a.id === accountId)
    if (!account) return []
    const folder = path ? folders[accountId]?.find((f) => f.path === path) : undefined
    const canHold = (!folder || !folder.role || (folder.role === 'inbox' && account.kind !== 'google')) && mayIn(folder, 'create')
    // A folder shared by another user can only be changed as far as their rights allow.
    const changes = folder && !folder.role && mayIn(folder, 'change')
    return [
      ...(canHold ? [{ id: 'menu:new', label: folder ? t('New folder inside…') : t('New folder…'), group: '', run: () => newFolder(account, folder ?? null) }] : []),
      ...(changes ? [{ id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFolder(account, folder) }, { id: 'menu:move', label: t('Move to…'), group: '', run: () => moveFolder(account, folder) }] : []),
      ...(folder && !folder.role ? [{ id: 'menu:color', label: t('Color…'), group: '', run: () => chooseColorOf(account, folder) }] : []),
      ...(changes ? [{ id: 'menu:delete', label: t('Delete…'), group: '', run: () => deleteFolder(account, folder) }] : []),
      ...(folder ? folderFileCommands(account, folder) : []),
    ]
  }

  /** The menu's file commands: import into and export from the folder, and Clear Trash. */
  function folderFileCommands(account: Account, folder: Folder): Command[] {
    const group = 'file'
    const shownHere = importFolder()
    return [
      ...(shownHere?.account === account.id && shownHere.folder.path === folder.path && mayIn(folder, 'insert')
        ? [{ id: 'menu:import', label: t('Import mail…'), group, keys: k('import-mail'), run: () => importInput.current?.click() }]
        : []),
      { id: 'menu:export', label: t('Export as mbox'), group, keys: shownHere?.account === account.id && shownHere.folder.path === folder.path ? k('export-folder') : undefined, run: () => download(mboxUrl({ account: account.id, folder: folder.path, name: folderName(folder) })) },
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
        ...among.map((a) => ({ id: `accounts:${a.id}`, label: accountName(a), group: a.label ? a.email : KIND_NAMES[a.kind], run: () => onPick([a]) })),
      ],
      placeholder,
    })
  }

  const folderCommands = (): Command[] => [
    { id: 'folder-color', label: t('Folder color'), group: t('Settings'), run: chooseFolderColor },
    { id: 'new-folder', label: t('New folder'), group: t('Folders'), run: () => newFolder() },
    { id: 'rename-folder', label: t('Rename folder'), group: t('Folders'), run: () => renameFolder() },
    { id: 'move-folder', label: t('Move folder'), group: t('Folders'), run: () => moveFolder() },
    { id: 'delete-folder', label: t('Delete folder'), group: t('Folders'), run: () => deleteFolder() },
  ]

  return { askFolderName, newFolder, deleteFolderDialog, clearTrash, confirmClearTrash, folderMenu, chooseAccounts, commands: folderCommands }
}

/** Confirmation before Clear Trash: for one account the message count; for several, the count per account plus a red warning. */
export function ClearTrash({ trashes, onConfirm, onClose }: { trashes: Trash[]; onConfirm: () => void; onClose: () => void }) {
  const counted = trashes.every((trash) => trash.size)
  const total = trashes.reduce((sum, trash) => sum + (trash.size?.messages ?? 0), 0)
  if (trashes.length === 1) {
    const [{ account, size }] = trashes
    return (
      <Confirm
        title={t('Clear Trash of {account}?', { account: accountName(account) })}
        detail={
          size
            ? size.messages
              ? tn(size.messages, 'Its {n} message is deleted for good. This can’t be undone.', 'Its {n} messages are deleted for good. This can’t be undone.')
              : t('It holds no messages, so nothing is deleted for good. This can’t be undone.')
            : t('Everything in it is deleted for good. This can’t be undone.')
        }
        confirm={t('Delete for good')}
        cancel={t('Keep')}
        danger
        waiting={!size}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    )
  }
  const each = trashes.map((trash) => t('{n} in {account}', { n: trash.size ? trash.size.messages : '…', account: accountName(trash.account) })).join(', ')
  return (
    <Confirm
      title={t('Clear Trash of all {n} accounts?', { n: trashes.length })}
      detail={t('Everything in each account’s Trash is deleted for good: {each}.', { each })}
      careful={
        counted
          ? tn(total, 'The {n} message goes at once, from every account, and can’t be brought back.', 'All {n} messages go at once, from every account, and can’t be brought back.')
          : t('All of it goes at once, from every account, and can’t be brought back.')
      }
      confirm={counted ? tn(total, 'Delete {n} message for good', 'Delete {n} messages for good') : t('Delete all for good')}
      cancel={t('Keep')}
      danger
      waiting={!counted}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
