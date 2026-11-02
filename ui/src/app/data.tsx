import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import {
  accountName,
  call,
  type Account,
  type DraftReply,
  type Folder,
  type Identity,
  type KeptDraft,
  type Muted,
  type Outbox,
  type Person,
  type Reminder,
  type Scheduled,
  type Settings,
} from '../api'
import { applyAppearance } from '../mail/appearance'
import { bodyStore, type Bodies } from '../mail/bodies'
import { folderName, inOrder } from '../mail/folders'
import { setLanguage, t, useLanguage } from '../i18n'
import type { Keymap } from '../../../server/keys.ts'
import { keymapOf } from '../keys'
import { hideSplash } from '../splash'
import type { Desktop } from './shared'

/*
 * What the server keeps, as the window shows it: the accounts, their folders and counts, the settings, what waits to be
 * sent, and the toast that says what went wrong. Every part of the screen reads it here (`useData`) instead of being
 * handed it, and asks for it again with the `refresh…` that belongs to it.
 */

/** The unread counts the sidebar shows, as GET /api/unread answers. */
export type Counts = {
  /** Unread mail in each account. */
  unread: Record<string, number>
  /** Unread feed items, in all feeds (INBOX) and in each, by its ID. */
  feedUnread: Record<string, number>
  draftCounts: Record<string, number>
  /** The conversations each account's drafts answer, by the Message-IDs they answer and the host's thread ID: the list marks them. */
  draftReplies: Record<string, DraftReply[]>
  /** Unread mail in each split of each account's inbox, by account and split, '' the inbox's own list. */
  splitUnread: Record<string, Record<string, number>>
  /** Unread mail in each folder others share, by account and folder path. */
  sharedUnread: Record<string, Record<string, number>>
}

export type Data = Counts & {
  /** The accounts in the sidebar's order; null until they are listed. */
  accounts: Account[] | null
  setAccounts: Dispatch<SetStateAction<Account[] | null>>
  /** Lists the accounts, and their folders, again. */
  refreshAccounts: () => Promise<void>
  folders: Record<string, Folder[]>
  foldersLoaded: boolean
  /** Lists every account's folders again, and resolves to them, by account. */
  refreshFolders: () => Promise<Record<string, Folder[]>>
  /** An account's name as the sidebar says it; '' for none. */
  nameOf: (id?: string) => string
  roleOf: (accountId: string, path: string) => string | null
  folderLabelOf: (accountId: string, path: string) => string
  /** Whether a person is one of the accounts. */
  isOwn: (p: Person) => boolean
  /** The bodies of messages, fetched ahead of the reader and kept. */
  bodies: Bodies
  settings: Settings
  settingsLoaded: boolean
  setSettings: Dispatch<SetStateAction<Settings>>
  saveSettings: (changes: Partial<Settings>) => void
  keymap: Keymap
  /** A shortcut's first key, for the hints beside what it does. */
  k: (id: string) => string
  desktop: Desktop
  setDesktop: Dispatch<SetStateAction<Desktop>>
  /** What each account can send from. */
  identities: Record<string, Identity[]>
  refreshIdentities: () => void
  refreshUnread: () => void
  /** Changes an account's unread count in the sidebar at once, by `by`, until the server's count comes. */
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
  toast: { text: string; undo?: boolean } | null
  setToast: Dispatch<SetStateAction<{ text: string; undo?: boolean } | null>>
  notify: (text: string, undo?: boolean, duration?: number) => void
}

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
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const keymap = useMemo(() => keymapOf(settings.keys), [settings.keys])
  const k = (id: string) => keymap[id]?.[0]
  // The accounts in the order they were dragged into in the sidebar, which Tab and the palette go through too.
  const accountOrder = settings.sidebar?.accounts
  const accounts = useMemo(() => unordered && inOrder(unordered, (a) => a.id, accountOrder), [unordered, accountOrder])
  useEffect(() => applyAppearance(settings.appearance), [settings.appearance])
  // Every component below renders again in the language set.
  useLanguage()
  useEffect(() => setLanguage(settings.language), [settings.language])

  const notify = useCallback((text: string, undo = false, duration = 3500) => {
    setToast({ text, undo })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), duration)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const nameOf = (id?: string) => {
    const account = accounts?.find((a) => a.id === id)
    return account ? accountName(account) : ''
  }
  const roleOf = (accountId: string, path: string) => folders[accountId]?.find((f) => f.path === path)?.role ?? null
  const folderLabelOf = (accountId: string, path: string) => {
    const folder = folders[accountId]?.find((f) => f.path === path)
    return folder ? folderName(folder) : path
  }
  const isOwn = (p: Person) => Boolean(accounts?.some((a) => a.email === p.address?.toLowerCase()))

  const saveSettings = (changes: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes).catch((e) => notify(e.message))
  }

  const refreshFolders = useCallback(async () => {
    const result = await call('GET /api/folders')
    const listed = Object.fromEntries(result.flatMap((r) => ('folders' in r ? [[r.accountId, r.folders] as const] : [])))
    setFolders(listed)
    setFoldersLoaded(true)
    result.forEach((r) => 'error' in r && notify(`${r.email}: ${r.error}`))
    return listed
  }, [notify])

  // A shared mailbox whose mail Exchange sends only on its behalf, said once, as the first message goes that way.
  const sendingOnBehalf = useRef<Map<string, string | undefined> | null>(null)
  useEffect(() => {
    if (!accounts) return
    const was = sendingOnBehalf.current
    sendingOnBehalf.current = new Map(accounts.map((a) => [a.id, a.sendsOnBehalf]))
    for (const a of accounts)
      if (was?.has(a.id) && a.sendsOnBehalf && !was.get(a.id))
        notify(t('Sent on behalf of {mailbox}; its copy is in your own Sent.', { mailbox: a.email }), false, 9000)
  }, [accounts])

  const refreshAccounts = useCallback(async () => {
    try {
      setAccounts(await call('GET /api/accounts'))
      await refreshFolders()
    } catch (e) {
      // There will be nothing more to show, so the splash makes way for why.
      hideSplash()
      notify((e as Error).message)
    }
  }, [notify, refreshFolders])

  // What each account can send from; Gmail's addresses come from the server, and with them the signatures Gmail has,
  // which may have changed the ones kept here.
  const hasGoogle = useRef(false)
  hasGoogle.current = Boolean(accounts?.some((a) => a.kind === 'google'))
  const refreshIdentities = useCallback(() => {
    call('GET /api/identities')
      .then(async (found) => {
        setIdentities(found)
        if (!hasGoogle.current) return
        const { signatures } = await call('GET /api/settings')
        setSettings((before) => ({ ...before, signatures }))
      })
      .catch(() => {})
  }, [])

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

  // The count last asked for shows, though an older answer may come after it.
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

  // Which accounts there are: a label or color changed leaves the list as it is.
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  // And which mailboxes share folders with them, whose addresses are among those they send from.
  const sharingIds = Object.values(folders).flatMap((list) => list.flatMap((f) => (f.shared?.owner ? [f.shared.owner] : []))).sort().join(' ')
  useEffect(() => {
    if (accountIds) refreshIdentities()
  }, [accountIds, sharingIds, refreshIdentities])

  const data: Data = {
    accounts, setAccounts, refreshAccounts, folders, foldersLoaded, refreshFolders, nameOf, roleOf, folderLabelOf, isOwn,
    bodies, settings, settingsLoaded, setSettings, saveSettings, keymap, k, desktop, setDesktop, identities, refreshIdentities,
    unread, feedUnread, draftCounts, draftReplies, splitUnread, sharedUnread, refreshUnread, countUnread, setDraftCounts, setDraftReplies,
    scheduled, keptDrafts, reminders, refreshScheduled, outbox, refreshOutbox, muted, refreshMuted, toast, setToast, notify,
  }
  return <DataContext.Provider value={data}>{children}</DataContext.Provider>
}
