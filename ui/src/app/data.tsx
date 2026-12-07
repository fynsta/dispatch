import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { call } from '../api'
import { accountName } from '../../../server/accounts/names.ts'
import { useWindowLooks } from '../appearance'
import { bodyStore, type Bodies } from '../mail/bodies'
import { conversationStore, type Conversations } from '../mail/conversations'
import { folderAt, folderName, inNameOrder, labelsIn } from '../mail/folders'
import { inOrder } from '../order'
import { t } from '../i18n'
import { setWeekStart } from '../weekStart'
import type { Keymap } from '../../../server/keys.ts'
import { keymapOf } from '../keys'
import { hideSplash } from '../splash'
import { useToasting, type Toasting } from './toast'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { DraftReply, Folder, Label, Muted, Person, Summary } from '../../../server/api/mail.js'
import { labelsAreFolders } from '../../../server/mail/providers.ts'
import { ownBy } from '../../../server/text/addresses.ts'
import type { KeptDraft, Outbox } from '../../../server/api/compose.js'
import type { Reminder, Scheduled } from '../../../server/api/later.js'
import type { Settings } from '../../../server/api/settings.js'
import type { Language } from '../../../server/text/i18n.ts'
import { defaultSendingAccountOf } from '../../../server/accounts/sending.ts'
import type { Desktop } from '../../../server/api/desktop.js'

export type Counts = {
  unread: Record<string, number>
  feedUnread: Record<string, number>
  draftCounts: Record<string, number>
  draftReplies: Record<string, DraftReply[]>
  splitUnread: Record<string, Record<string, number>>
  sharedUnread: Record<string, Record<string, number>>
}

export type Data = Counts & {
  accounts: Account[] | null
  accountIds: string | null
  accountOf: (id?: string | null) => Account | undefined
  defaultSendingAccount: string | undefined
  setAccounts: Dispatch<SetStateAction<Account[] | null>>
  refreshAccounts: () => Promise<void>
  folders: Record<string, Folder[]>
  labels: Record<string, Label[]>
  foldersLoaded: boolean
  refreshFolders: () => Promise<Record<string, Folder[]>>
  makeFolder: (accountId: string, name: string, parent?: string | null) => Promise<{ path: string; folders: Record<string, Folder[]> }>
  nameOf: (id?: string) => string
  roleOf: (accountId: string, path: string) => string | null
  folderLabelOf: (accountId: string, path: string) => string
  isOwn: (p: Person) => boolean
  ownAddresses: string[]
  bodies: Bodies
  conversations: Conversations
  settings: Settings
  settingsLoaded: boolean
  language: Language
  setSettings: Dispatch<SetStateAction<Settings>>
  saveSettings: (changes: Partial<Settings>, saved?: () => void) => void
  refreshSettings: (...keys: (keyof Settings)[]) => Promise<void>
  keymap: Keymap
  k: (id: string) => string | undefined
  desktop: Desktop
  setDesktop: Dispatch<SetStateAction<Desktop>>
  identities: Record<string, Identity[]>
  refreshIdentities: () => void
  refreshUnread: () => void
  countUnread: (accountId: string, by: number) => void
  uncountDrafts: (gone: Summary[]) => void
  scheduled: Scheduled
  keptDrafts: KeptDraft[]
  reminders: Reminder[]
  refreshScheduled: () => void
  outbox: Outbox
  refreshOutbox: () => void
  muted: Muted[]
  refreshMuted: () => void
  addToSetting: (key: ListSetting, value: string, saved?: () => void) => void
  notifyEach: (errors: { email: string; error: string }[]) => void
} & Toasting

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
  const [categories, setCategories] = useState<Record<string, Label[]>>({})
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
  const [outbox, setOutbox] = useState<Outbox>({ offline: [], cutOff: false, waiting: [] })
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [muted, setMuted] = useState<Muted[]>([])
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const [bodies] = useState(bodyStore)
  const [conversations] = useState(conversationStore)
  const { notify, notifySent, notifyAfter, clearToast } = useToasting()

  const keymap = useMemo(() => keymapOf(settings.keys), [settings.keys])
  const k = useCallback((id: string) => keymap[id]?.[0], [keymap])
  const accountOrder = settings.sidebar?.accounts
  const accounts = useMemo(() => unordered && inOrder(unordered, (a) => a.id, accountOrder), [unordered, accountOrder])
  const defaultSendingAccount = defaultSendingAccountOf(unordered ?? [], settings.defaultSendingAccount)?.id
  const language = useWindowLooks(settings)
  useEffect(() => void setWeekStart(settings.weekStart), [settings.weekStart])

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

  const labels = useMemo(
    () => Object.fromEntries((accounts ?? []).map((a) => [a.id, labelsAreFolders(a) ? labelsIn(folders[a.id] ?? []) : (categories[a.id] ?? []).toSorted((x, y) => inNameOrder(x.name, y.name))])),
    [accounts, folders, categories],
  )

  const refreshFolders = useCallback(async () => {
    const result = await call('GET /api/folders')
    const listed = Object.fromEntries(result.flatMap((r) => ('folders' in r ? [[r.accountId, r.folders] as const] : [])))
    setFolders(listed)
    setCategories(Object.fromEntries(result.flatMap((r) => ('labels' in r && r.labels ? [[r.accountId, r.labels] as const] : []))))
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

  const sendingOnBehalf = useRef<Map<string, string | undefined> | null>(null)
  useEffect(() => {
    if (!accounts) return
    const was = sendingOnBehalf.current
    sendingOnBehalf.current = new Map(accounts.map((a) => [a.id, a.sendsOnBehalf]))
    for (const a of accounts)
      if (was?.has(a.id) && a.sendsOnBehalf && !was.get(a.id))
        notify(t('Sent on behalf of {mailbox}; its copy is in your own Sent.', { mailbox: a.email }), false, 9000)
  }, [accounts])

  const refreshingAccounts = useRef<Promise<void> | null>(null)
  const refreshAccounts = useCallback(() => {
    refreshingAccounts.current ??= (async () => {
      try {
        setAccounts(await call('GET /api/accounts'))
        await refreshFolders()
      } catch (e) {
        hideSplash()
        notify((e as Error).message)
      }
    })().finally(() => (refreshingAccounts.current = null))
    return refreshingAccounts.current
  }, [notify, refreshFolders])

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

  const unreadAsked = useRef(0)
  const refreshUnread = useCallback(() => {
    const asked = ++unreadAsked.current
    call('GET /api/unread')
      .then((r) => asked === unreadAsked.current && (setUnread(r.accounts), setSplitUnread(r.splits), setSharedUnread(r.shared), setDraftCounts(r.drafts), setDraftReplies(r.replies), setFeedUnread(r.feeds)))
      .catch(() => {})
  }, [])

  const countUnread = useCallback((accountId: string, by: number) => setUnread((u) => ({ ...u, [accountId]: Math.max(0, (u[accountId] ?? 0) + by) })), [])

  const uncountDrafts = useCallback(
    (gone: Summary[]) => {
      const inDrafts = gone.filter((m) => roleOf(m.accountId, m.folder) === 'drafts')
      const answers = (d: DraftReply, m: Summary) => d.threadId === m.threadId && d.ids.join() === m.parents.join()
      setDraftCounts((counts) => inDrafts.reduce((c, m) => ({ ...c, [m.accountId]: Math.max(0, (c[m.accountId] ?? 0) - 1) }), counts))
      setDraftReplies((replies) =>
        inDrafts.reduce((r, m) => {
          const list = r[m.accountId] ?? []
          const at = list.findIndex((d) => answers(d, m))
          return at < 0 ? r : { ...r, [m.accountId]: list.filter((_, i) => i !== at) }
        }, replies),
      )
    },
    [roleOf],
  )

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
  const sharingIds = Object.values(folders).flatMap((list) => list.flatMap((f) => (f.shared?.owner ? [f.shared.owner] : []))).sort().join(' ')
  useEffect(() => {
    if (accountIds) refreshIdentities()
  }, [accountIds, sharingIds, refreshIdentities])

  const data: Data = useMemo(
    () => ({
      accounts, accountIds, accountOf, defaultSendingAccount, setAccounts, refreshAccounts, folders, labels, foldersLoaded, refreshFolders, makeFolder, nameOf, roleOf, folderLabelOf, isOwn, ownAddresses,
      bodies, conversations, settings, settingsLoaded, language, setSettings, saveSettings, refreshSettings, keymap, k, desktop, setDesktop, identities, refreshIdentities,
      unread, feedUnread, draftCounts, draftReplies, splitUnread, sharedUnread, refreshUnread, countUnread, uncountDrafts,
      scheduled, keptDrafts, reminders, refreshScheduled, outbox, refreshOutbox, muted, refreshMuted, addToSetting, notifyEach, notify, notifySent, notifyAfter, clearToast,
    }),
    [
      accounts, accountIds, accountOf, defaultSendingAccount, refreshAccounts, folders, labels, foldersLoaded, refreshFolders, makeFolder, nameOf, roleOf, folderLabelOf, isOwn, ownAddresses, bodies, conversations, settings,
      settingsLoaded, language, saveSettings, refreshSettings, keymap, k, desktop, identities, refreshIdentities, unread, feedUnread, draftCounts,
      draftReplies, splitUnread, sharedUnread, refreshUnread, countUnread, uncountDrafts, scheduled, keptDrafts, reminders, refreshScheduled, outbox,
      refreshOutbox, muted, refreshMuted, addToSetting, notifyEach, notify, clearToast,
    ],
  )
  return <DataContext.Provider value={data}>{children}</DataContext.Provider>
}
