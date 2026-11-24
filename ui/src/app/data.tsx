import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { call } from '../api'
import { accountName } from '../../../server/accounts/names.ts'
import { useWindowLooks } from '../appearance'
import { bodyStore, type Bodies } from '../mail/bodies'
import { conversationStore, type Conversations } from '../mail/conversations'
import { folderAt, folderName } from '../mail/folders'
import { inOrder } from '../order'
import { t } from '../i18n'
import { setWeekStart } from '../weekStart'
import type { Keymap } from '../../../server/keys.ts'
import { keymapOf } from '../keys'
import { hideSplash } from '../splash'
import { useToasting, type Toasting } from './toast'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { DraftReply, Folder, Muted, Person } from '../../../server/api/mail.js'
import { ownBy } from '../../../server/text/addresses.ts'
import type { KeptDraft, Outbox } from '../../../server/api/compose.js'
import type { Reminder, Scheduled } from '../../../server/api/later.js'
import type { Settings } from '../../../server/api/settings.js'
import type { Desktop } from '../../../server/api/desktop.js'

/*
 * Server data as the window shows it: accounts, folders, counts, settings and queued sends, with the toast's notify. Read through
 * `useData`; each kind has its own `refresh…` to refetch it.
 */

/** Unread counts for the sidebar, from GET /api/unread. */
export type Counts = {
  /** Unread mail per account. */
  unread: Record<string, number>
  /** Unread feed items: all feeds under INBOX, and each feed by ID. */
  feedUnread: Record<string, number>
  draftCounts: Record<string, number>
  /** Conversations each account's drafts reply to, by Message-IDs and the host's thread ID, so the list can mark them. */
  draftReplies: Record<string, DraftReply[]>
  /** Unread mail per account and split; '' is the inbox's own list. */
  splitUnread: Record<string, Record<string, number>>
  /** Unread mail per account and folder path in folders others share. */
  sharedUnread: Record<string, Record<string, number>>
}

export type Data = Counts & {
  /** Accounts in sidebar order; null until loaded. */
  accounts: Account[] | null
  /** Which accounts exist, as one string: a changed label or color leaves it, and what depends on it, unchanged. Null until loaded. */
  accountIds: string | null
  accountOf: (id?: string | null) => Account | undefined
  setAccounts: Dispatch<SetStateAction<Account[] | null>>
  /** Refetches accounts and their folders. */
  refreshAccounts: () => Promise<void>
  folders: Record<string, Folder[]>
  foldersLoaded: boolean
  /** Refetches every account's folders; resolves to them by account. */
  refreshFolders: () => Promise<Record<string, Folder[]>>
  /** Makes a folder (on Gmail a label) in `parent`, or at the top; resolves to its path and the folders refetched. */
  makeFolder: (accountId: string, name: string, parent?: string | null) => Promise<{ path: string; folders: Record<string, Folder[]> }>
  /** An account's sidebar name; '' when unknown. */
  nameOf: (id?: string) => string
  roleOf: (accountId: string, path: string) => string | null
  folderLabelOf: (accountId: string, path: string) => string
  /** Whether the person is the user: at one of their accounts' or send-as addresses. */
  isOwn: (p: Person) => boolean
  /** Every address the user has: the accounts' and those they send as, lowercased. */
  ownAddresses: string[]
  /** Message bodies, prefetched ahead of the reader and cached. */
  bodies: Bodies
  /** Whole conversations, fetched ahead of the reader and cached. */
  conversations: Conversations
  settings: Settings
  settingsLoaded: boolean
  setSettings: Dispatch<SetStateAction<Settings>>
  /** Changes settings at once and saves them; `saved` runs once the server has them. */
  saveSettings: (changes: Partial<Settings>, saved?: () => void) => void
  /** Takes the server's `keys` of the settings, which it changes itself (blocking, renaming a folder, Gmail's signatures). */
  refreshSettings: (...keys: (keyof Settings)[]) => Promise<void>
  keymap: Keymap
  /** A shortcut's first key, for hints. */
  k: (id: string) => string | undefined
  desktop: Desktop
  setDesktop: Dispatch<SetStateAction<Desktop>>
  /** Addresses each account can send from. */
  identities: Record<string, Identity[]>
  refreshIdentities: () => void
  refreshUnread: () => void
  /** Adjusts an account's unread count by `by` immediately, until the server's count arrives. */
  countUnread: (accountId: string, by: number) => void
  setDraftCounts: Dispatch<SetStateAction<Record<string, number>>>
  setDraftReplies: Dispatch<SetStateAction<Record<string, DraftReply[]>>>
  scheduled: Scheduled
  keptDrafts: KeptDraft[]
  reminders: Reminder[]
  refreshScheduled: () => void
  outbox: Outbox
  refreshOutbox: () => void
  muted: Muted[]
  refreshMuted: () => void
  /** Adds `value` to the settings' list `key` unless it is there, and saves them as `saveSettings` does. */
  addToSetting: (key: ListSetting, value: string, saved?: () => void) => void
  /** Says each account's error, by its address. */
  notifyEach: (errors: { email: string; error: string }[]) => void
} & Toasting

/** The settings that are lists of words. */
type ListSetting = { [K in keyof Settings]-?: NonNullable<Settings[K]> extends string[] ? K : never }[keyof Settings]

const DataContext = createContext<Data | null>(null)

export function useData(): Data {
  const data = useContext(DataContext)
  if (!data) throw new Error('useData is used outside DataProvider')
  return data
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [unordered, setAccounts] = useState<Account[] | null>(null)
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  const [foldersLoaded, setFoldersLoaded] = useState(false)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [feedUnread, setFeedUnread] = useState<Record<string, number>>({})
  const [draftCounts, setDraftCounts] = useState<Record<string, number>>({})
  const [draftReplies, setDraftReplies] = useState<Record<string, DraftReply[]>>({})
  const [splitUnread, setSplitUnread] = useState<Record<string, Record<string, number>>>({})
  const [sharedUnread, setSharedUnread] = useState<Record<string, Record<string, number>>>({})
  const [settings, setSettings] = useState<Settings>({})
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [desktop, setDesktop] = useState<Desktop>({ quickLook: false, mailApp: null, login: null, print: false, pdf: false, windows: false, open: false, keyring: true })
  const [scheduled, setScheduled] = useState<Scheduled>({ snoozed: [], sends: [] })
  const [keptDrafts, setKeptDrafts] = useState<KeptDraft[]>([])
  const [outbox, setOutbox] = useState<Outbox>({ offline: [], waiting: [] })
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [muted, setMuted] = useState<Muted[]>([])
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const [bodies] = useState(bodyStore)
  const [conversations] = useState(conversationStore)
  const { notify, notifySent, notifyAfter, clearToast } = useToasting()

  const keymap = useMemo(() => keymapOf(settings.keys), [settings.keys])
  const k = useCallback((id: string) => keymap[id]?.[0], [keymap])
  // Accounts in the order the user dragged them into in the sidebar; Tab and the palette follow it too.
  const accountOrder = settings.sidebar?.accounts
  const accounts = useMemo(() => unordered && inOrder(unordered, (a) => a.id, accountOrder), [unordered, accountOrder])
  useWindowLooks(settings)
  useEffect(() => setWeekStart(settings.weekStart), [settings.weekStart])

  const accountOf = useCallback((id?: string | null) => accounts?.find((a) => a.id === id), [accounts])
  const nameOf = useCallback(
    (id?: string) => {
      const account = accountOf(id)
      return account ? accountName(account) : ''
    },
    [accountOf],
  )
  const roleOf = useCallback((accountId: string, path: string) => folderAt(folders, { account: accountId, folder: path })?.role ?? null, [folders])
  const folderLabelOf = useCallback(
    (accountId: string, path: string) => {
      const folder = folderAt(folders, { account: accountId, folder: path })
      return folder ? folderName(folder) : path
    },
    [folders],
  )
  const ownAddresses = useMemo(
    () => [...new Set([...(accounts ?? []).map((a) => a.email), ...Object.values(identities).flat().map((i) => i.email)].map((a) => a.toLowerCase()))],
    [accounts, identities],
  )
  const isOwn = useMemo(() => ownBy(ownAddresses), [ownAddresses])

  const saveSettings = useCallback(
    (changes: Partial<Settings>, saved?: () => void) => {
      setSettings((s) => ({ ...s, ...changes }))
      call('POST /api/settings', changes).then(saved, (e) => notify(e.message))
    },
    [notify],
  )
  const addToSetting = useCallback(
    (key: ListSetting, value: string, saved?: () => void) => saveSettings({ [key]: [...new Set([...(settings[key] ?? []), value])] }, saved),
    [settings, saveSettings],
  )
  const notifyEach = useCallback((errors: { email: string; error: string }[]) => errors.forEach((e) => notify(`${e.email}: ${e.error}`)), [notify])
  const refreshSettings = useCallback(async (...keys: (keyof Settings)[]) => {
    const fresh = await call('GET /api/settings')
    setSettings((before) => ({ ...before, ...Object.fromEntries(keys.map((key) => [key, fresh[key]])) }))
  }, [])

  const refreshFolders = useCallback(async () => {
    const result = await call('GET /api/folders')
    const listed = Object.fromEntries(result.flatMap((r) => ('folders' in r ? [[r.accountId, r.folders] as const] : [])))
    setFolders(listed)
    setFoldersLoaded(true)
    notifyEach(result.filter((r) => 'error' in r))
    return listed
  }, [notifyEach])
  const makeFolder = useCallback(
    async (accountId: string, name: string, parent: string | null = null) => {
      const { path } = await call('POST /api/folders', { accountId, name, parent })
      return { path, folders: await refreshFolders() }
    },
    [refreshFolders],
  )

  // Notifies once, when the first message goes out, that an Exchange shared mailbox sends only on its behalf.
  const sendingOnBehalf = useRef<Map<string, string | undefined> | null>(null)
  useEffect(() => {
    if (!accounts) return
    const was = sendingOnBehalf.current
    sendingOnBehalf.current = new Map(accounts.map((a) => [a.id, a.sendsOnBehalf]))
    for (const a of accounts)
      if (was?.has(a.id) && a.sendsOnBehalf && !was.get(a.id))
        notify(t('Sent on behalf of {mailbox}; its copy is in your own Sent.', { mailbox: a.email }), false, 9000)
  }, [accounts])

  // A request while one is under way shares it: the event for a change and the window's own refresh after it come together.
  const refreshingAccounts = useRef<Promise<void> | null>(null)
  const refreshAccounts = useCallback(() => {
    refreshingAccounts.current ??= (async () => {
      try {
        setAccounts(await call('GET /api/accounts'))
        await refreshFolders()
      } catch (e) {
        // Nothing else will show, so hide the splash to reveal the error.
        hideSplash()
        notify((e as Error).message)
      }
    })().finally(() => (refreshingAccounts.current = null))
    return refreshingAccounts.current
  }, [notify, refreshFolders])

  // Send-from addresses per account. For Gmail they come from the server along with Gmail's signatures, which
  // replace the ones kept here.
  const hasGoogle = useRef(false)
  hasGoogle.current = Boolean(accounts?.some((a) => a.kind === 'google'))
  const refreshIdentities = useCallback(() => {
    call('GET /api/identities')
      .then(async (found) => {
        setIdentities(found)
        if (hasGoogle.current) await refreshSettings('signatures')
      })
      .catch(() => {})
  }, [refreshSettings])

  const refreshScheduled = useCallback(() => {
    call('GET /api/scheduled')
      .then(setScheduled)
      .catch(() => {})
    call('GET /api/kept')
      .then(setKeptDrafts)
      .catch(() => {})
    call('GET /api/reminders')
      .then(setReminders)
      .catch(() => {})
  }, [])

  const refreshOutbox = useCallback(() => {
    call('GET /api/outbox')
      .then(setOutbox)
      .catch(() => {})
  }, [])

  const refreshMuted = useCallback(() => {
    call('GET /api/muted')
      .then(setMuted)
      .catch(() => {})
  }, [])

  // Only the latest request's answer is applied, even if an older one arrives later.
  const unreadAsked = useRef(0)
  const refreshUnread = useCallback(() => {
    const asked = ++unreadAsked.current
    call('GET /api/unread')
      .then((r) => asked === unreadAsked.current && (setUnread(r.accounts), setSplitUnread(r.splits), setSharedUnread(r.shared), setDraftCounts(r.drafts), setDraftReplies(r.replies), setFeedUnread(r.feeds)))
      .catch(() => {})
  }, [])

  const countUnread = useCallback((accountId: string, by: number) => setUnread((u) => ({ ...u, [accountId]: Math.max(0, (u[accountId] ?? 0) + by) })), [])

  useEffect(() => {
    refreshAccounts()
    refreshUnread()
    refreshScheduled()
    refreshMuted()
    refreshOutbox()
    call('GET /api/settings')
      .then(setSettings)
      .catch(() => {})
      .finally(() => setSettingsLoaded(true))
    call('GET /api/desktop')
      .then(setDesktop)
      .catch(() => {})
  }, [refreshAccounts, refreshUnread, refreshScheduled, refreshMuted, refreshOutbox])

  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  // And which mailboxes share folders with them; their addresses are among the send-from addresses.
  const sharingIds = Object.values(folders).flatMap((list) => list.flatMap((f) => (f.shared?.owner ? [f.shared.owner] : []))).sort().join(' ')
  useEffect(() => {
    if (accountIds) refreshIdentities()
  }, [accountIds, sharingIds, refreshIdentities])

  const data: Data = useMemo(
    () => ({
      accounts, accountIds, accountOf, setAccounts, refreshAccounts, folders, foldersLoaded, refreshFolders, makeFolder, nameOf, roleOf, folderLabelOf, isOwn, ownAddresses,
      bodies, conversations, settings, settingsLoaded, setSettings, saveSettings, refreshSettings, keymap, k, desktop, setDesktop, identities, refreshIdentities,
      unread, feedUnread, draftCounts, draftReplies, splitUnread, sharedUnread, refreshUnread, countUnread, setDraftCounts, setDraftReplies,
      scheduled, keptDrafts, reminders, refreshScheduled, outbox, refreshOutbox, muted, refreshMuted, addToSetting, notifyEach, notify, notifySent, notifyAfter, clearToast,
    }),
    [
      accounts, accountIds, accountOf, refreshAccounts, folders, foldersLoaded, refreshFolders, makeFolder, nameOf, roleOf, folderLabelOf, isOwn, ownAddresses, bodies, conversations, settings,
      settingsLoaded, saveSettings, refreshSettings, keymap, k, desktop, identities, refreshIdentities, unread, feedUnread, draftCounts,
      draftReplies, splitUnread, sharedUnread, refreshUnread, countUnread, scheduled, keptDrafts, reminders, refreshScheduled, outbox,
      refreshOutbox, muted, refreshMuted, addToSetting, notifyEach, notify, clearToast,
    ],
  )
  return <DataContext.Provider value={data}>{children}</DataContext.Provider>
}
