import type { RefObject } from 'react'
import { accountName, api, FEEDS, FOLDER_COLORS, mboxUrl, query, type Account, type Folder, type Settings } from '../api'
import { refusal } from '../../../server/mail/foldernames.js'
import { Confirm } from '../components/Confirm'
import { folderName, mayIn } from '../mail/folders'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { named, type Command } from '../components/Palette'
import type { View } from '../mail/Sidebar'
import { KIND_NAMES, type FolderSize, type Shared, type Trash } from './shared'

/** What happens to the messages of a folder deleted: on Gmail, where it is a label, they stay in All Mail. */
const whatGoes = (account: Account, { messages }: FolderSize) =>
  !messages
    ? t('It holds no messages.')
    : account.kind === 'google'
      ? tn(messages, 'Its {n} message stays in All mail.', 'Its {n} messages stay in All mail.')
      : tn(messages, '{n} message will be deleted.', '{n} messages will be deleted.')

/**
 * Folders of the user's own: made, renamed, moved into another, colored and deleted, from ⌘K and the sidebar's menu;
 * Clear Trash; and the step after a command that acts on accounts, which picks them.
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
  /** A view picked, which ends a search. */
  show: (view: View) => void
  load: () => void
  feedMenu: (path?: string) => Command[]
  importFolder: () => { account: string; folder: Folder; name: string } | undefined
  importInput: RefObject<HTMLInputElement | null>
  download: (url: string) => void
}) {
  /** ⌘K → Folder color: the palette, listing the folders of every account, then the colors one can have. */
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
      api('folders/color', { accountId: account.id, path: folder.path, color })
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

  /** The step after a folder command: which folder of the user's own, in any account. */
  function chooseOwnFolder(placeholder: string, onPick: (account: Account, folder: Folder) => void) {
    const commands = (accounts ?? []).flatMap((a) =>
      (folders[a.id] ?? []).filter((f) => !f.role).map((f) => ({ id: `own:${a.id}:${f.path}`, label: f.path, group: accountName(a), run: () => onPick(a, f) })),
    )
    if (!commands.length) return notify(shown(t('There are no folders of your own yet; ⌘K → New folder makes one.')))
    setOverlay({ name: 'palette', commands, placeholder })
  }

  /**
   * Asks for a folder's name in the palette: what is typed is the name, ↵ takes it; one `refused` says why not (folderRefuses)
   * takes nothing.
   */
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
   * Why the server would refuse a folder named `name` in `parent` (a path, or null for the top), said while it is typed, by
   * the server's own rules (server/mail/foldernames.js); null if it wouldn't. The delimiter is the one the folders show,
   * Gmail's `/`, or else not known, and left to the server.
   */
  function folderRefuses(account: Account, name: string, parent: string | null, itself?: string) {
    const list = folders[account.id] ?? []
    const nested = list.find((f) => f.parent && f.path.startsWith(f.parent))
    const delimiter = nested ? nested.path.charAt(nested.parent!.length) : account.kind === 'google' ? '/' : null
    const refused = refusal({ kind: account.kind, list, delimiter, name, parent, itself })
    return refused && t(refused.text, refused.values)
  }

  /**
   * ⌘K → New folder: in which account, then its name; it goes among the account's own folders. From the sidebar the account
   * is known, and the folder it goes in.
   */
  function newFolder(account?: Account, parent: Folder | null = null) {
    if (!account) return chooseAccounts(t('New folder in…'), ([a]) => newFolder(a))
    const place = parent ? folderName(parent) : accountName(account)
    askFolderName(t('Name of the new folder in {place}…', { place }), '', (name) => named('New folder {name} in {place}', { name, place }), async (name) => {
      try {
        const { path } = await api<{ path: string }>('folders', { accountId: account.id, name, parent: parent?.path ?? null })
        await refreshFolders()
        notify(t('Made the folder {name}', { name }))
        show({ account: account.id, folder: path })
      } catch (e) {
        notify((e as Error).message)
      }
    }, (name) => folderRefuses(account, name, parent?.path ?? null))
  }

  /** Renames a folder, or with `parent` moves it there (null: out of any); the view follows it, and the sidebar keeps its place. */
  async function changeFolder(account: Account, folder: Folder, change: { name?: string; parent?: string | null }, done: string) {
    try {
      const { moved } = await api<{ path: string; moved: { from: string; to: string }[] }>('folders/rename', { accountId: account.id, path: folder.path, ...change })
      await Promise.all([refreshFolders(), api<Settings>('settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      const shown = view.account === account.id && moved.find((m) => m.from === view.folder)
      if (shown) setView({ account: account.id, folder: shown.to })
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
   * ⌘K → Move folder: into the inbox (not on Gmail, whose labels can't be in it) or another folder of the same account, or
   * out of the one it is in. Not into itself, nor into a folder in it.
   */
  function moveFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Move folder…'), (a, f) => moveFolder(a, f))
    const list = folders[account.id] ?? []
    // A folder's path goes on from its parent's with the server's delimiter.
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

  /** ⌘K → Delete folder: asks first, in the palette, saying how many folders and messages go with it. */
  function deleteFolder(account?: Account, folder?: Folder) {
    if (!account || !folder) return chooseOwnFolder(t('Delete folder…'), (a, f) => deleteFolder(a, f))
    setOverlay({ name: 'delete-folder', account, folder })
    api<FolderSize>(`folders/size?${query({ account: account.id, path: folder.path })}`)
      .then((size) => setOverlay((o) => (o?.name === 'delete-folder' && o.folder === folder ? { ...o, size } : o)))
      .catch((e) => (setOverlay(null), notify(e.message)))
  }

  async function confirmDeleteFolder(account: Account, folder: Folder) {
    try {
      const { deleted } = await api<{ deleted: string[] }>('folders/delete', { accountId: account.id, path: folder.path })
      if (view.account === account.id && view.folder && deleted.includes(view.folder)) setView({ account: account.id })
      await Promise.all([refreshFolders(), api<Settings>('settings').then((s) => setSettings((before) => ({ ...before, sidebar: s.sidebar })))])
      notify(t('Deleted {folder}', { folder: folder.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Asks before a folder is deleted, saying how many folders and messages go with it, once they are counted. */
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

  /**
   * Clear Trash, over an account's Trash or, in All accounts, every account's: asks first, saying how many messages go for
   * good, from each.
   */
  function clearTrash(trashes: Trash[]) {
    setOverlay({ name: 'clear-trash', trashes })
    trashes.forEach(({ account, folder }) =>
      api<FolderSize>(`folders/size?${query({ account: account.id, path: folder.path })}`)
        .then((size) =>
          setOverlay((o) => (o?.name === 'clear-trash' ? { ...o, trashes: o.trashes.map((t) => (t.folder === folder && t.account === account ? { ...t, size } : t)) } : o)),
        )
        .catch((e) => (setOverlay(null), notify(e.message))),
    )
  }

  async function confirmClearTrash(trashes: Trash[]) {
    notify(t('Clearing Trash…'), false, 15_000)
    let deleted = 0
    const failed: string[] = []
    // One account at a time, so one that fails leaves the others' done.
    for (const { account, folder } of trashes) {
      try {
        deleted += (await api<{ deleted: number }>('folders/empty', { accountId: account.id, path: folder.path })).deleted
      } catch (e) {
        failed.push(`${accountName(account)}: ${(e as Error).message}`)
      }
    }
    if (view.role === 'trash' || trashes.some(({ account, folder }) => view.account === account.id && view.folder === folder.path)) load()
    if (failed.length) notify(failed.join(' · '))
    else notify(deleted ? tn(deleted, 'Deleted {n} message in Trash for good', 'Deleted {n} messages in Trash for good') : t('Trash was already empty'))
  }

  /** A folder's right-click menu in the sidebar, or the account's: what can be done with it there. */
  function folderMenu(accountId: string, path?: string): Command[] {
    if (accountId === FEEDS) return feedMenu(path)
    const account = accounts?.find((a) => a.id === accountId)
    if (!account) return []
    const folder = path ? folders[accountId]?.find((f) => f.path === path) : undefined
    const canHold = (!folder || !folder.role || (folder.role === 'inbox' && account.kind !== 'google')) && mayIn(folder, 'create')
    // A folder another user shares changes only as far as they let the user.
    const changes = folder && !folder.role && mayIn(folder, 'change')
    return [
      ...(canHold ? [{ id: 'menu:new', label: folder ? t('New folder inside…') : t('New folder…'), group: '', run: () => newFolder(account, folder ?? null) }] : []),
      ...(changes ? [{ id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameFolder(account, folder) }, { id: 'menu:move', label: t('Move to…'), group: '', run: () => moveFolder(account, folder) }] : []),
      ...(folder && !folder.role ? [{ id: 'menu:color', label: t('Color…'), group: '', run: () => chooseColorOf(account, folder) }] : []),
      ...(changes ? [{ id: 'menu:delete', label: t('Delete…'), group: '', run: () => deleteFolder(account, folder) }] : []),
      ...(folder ? folderFileCommands(account, folder) : []),
    ]
  }

  /** What a folder's menu offers besides making and changing folders: mail in and out of it, and Trash's Clear Trash. */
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

  /**
   * The step after a command that acts on accounts: which one, or with `all` all of them too. With one account to pick
   * from there is no step.
   */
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

  /** ⌘K's folder commands. */
  const folderCommands = (): Command[] => [
    { id: 'folder-color', label: t('Folder color'), group: t('Settings'), run: chooseFolderColor },
    { id: 'new-folder', label: t('New folder'), group: t('Folders'), run: () => newFolder() },
    { id: 'rename-folder', label: t('Rename folder'), group: t('Folders'), run: () => renameFolder() },
    { id: 'move-folder', label: t('Move folder'), group: t('Folders'), run: () => moveFolder() },
    { id: 'delete-folder', label: t('Delete folder'), group: t('Folders'), run: () => deleteFolder() },
  ]

  return { askFolderName, newFolder, deleteFolderDialog, clearTrash, confirmClearTrash, folderMenu, chooseAccounts, commands: folderCommands }
}

/**
 * Asks before Clear Trash: of one account, how many messages go for good; of all of them, how many from each, with a
 * warning in red.
 */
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
