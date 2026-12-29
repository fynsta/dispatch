import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Abilities, NO_ABILITIES } from '../abilities'
import { call } from '../api'
import { useAnswer } from '../useCalled'
import { accountName } from '../../../server/accounts/names.ts'
import { useWindowLooks } from '../appearance'
import { bodyStore } from '../mail/bodies'
import { conversationStore } from '../mail/conversations'
import { folderName, labelsIn, NO_FOLDERS } from '../mail/folders'
import { inNameOrder } from '../../../server/text/fold.ts'
import { inOrder } from '../order'
import { t } from '../i18n'
import { setWeekStart } from '../weekStart'
import { setMorning } from '../morning'
import { keymapOf } from '../keys'
import { hideSplash } from '../splash'
import { useToasting, type Toasting } from '../toast'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Folders, Label, Summary } from '../../../server/api/mail.ts'
import { labelsAreFolders } from '../../../server/mail/providers.ts'
import { useOwnAddresses } from '../useOwnAddresses'
import { DEFAULT_SHOWN_SETTINGS, type Settings, type SettingsChange } from '../../../server/api/settings.ts'
import { defaultSendingAccountOf } from '../../../server/accounts/sending.ts'
import type { Unread } from '../../../server/api/desktop.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export type Data = ReturnType<typeof useAppData>

type ListSetting = { [K in keyof Settings]-?: Settings[K] extends string[] ? K : never }[keyof Settings]

const DataContext = createContext<Data | null>(null)

const NO_ACCOUNTS: Account[] = []
const NO_COUNTS: Unread = { total: 0, accounts: {}, loud: {}, splits: {}, shared: {}, drafts: {}, replies: {}, feeds: {} }

export function useData(): Data {
  const data = useContext(DataContext)
  if (!data) throw new Error('useData is used outside DataProvider')
  return data
}

export function DataProvider({ children }: { children: ReactNode }) {
  const data = useAppData()
  const value = useMemo(() => data, Object.values(data))
  return (
    <DataContext.Provider value={value}>
      <Abilities.Provider value={data.desktop}>{children}</Abilities.Provider>
    </DataContext.Provider>
  )
}

function useAppData() {
  const [unordered, setAccounts] = useState<Account[] | null>(null)
  const [folders, setFolders] = useState<Record<string, Folders>>({})
  const [categories, setCategories] = useState<Record<string, Label[]>>({})
  const [foldersLoaded, setFoldersLoaded] = useState(false)
  const [counts, refreshUnread, setCounts] = useAnswer(() => call('GET /api/unread'), NO_COUNTS)
  const [settings, setSettings] = useState(DEFAULT_SHOWN_SETTINGS)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [desktop, refreshDesktop, setDesktop] = useAnswer(() => call('GET /api/desktop'), NO_ABILITIES)
  const [scheduled, refreshSnoozedAndSends] = useAnswer(() => call('GET /api/scheduled'), { snoozed: [], sends: [] })
  const [keptDrafts, refreshKept] = useAnswer(() => call('GET /api/kept'), [])
  const [reminders, refreshReminders] = useAnswer(() => call('GET /api/reminders'), [])
  const [outbox, refreshOutbox] = useAnswer(() => call('GET /api/outbox'), { offline: [], cutOff: false, waiting: [] })
  const [downloading, refreshDownloading] = useAnswer(() => call('GET /api/downloading'), [])
  const [muted, refreshMuted] = useAnswer(() => call('GET /api/muted'), [])
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const [bodies] = useState(bodyStore)
  const [conversations] = useState(conversationStore)
  const toasting = useToasting()
  const { notify } = toasting

  const keymap = useMemo(() => keymapOf(settings.keys), [settings.keys])
  const k = useCallback((id: string) => keymap[id]?.[0], [keymap])
  const accountOrder = settings.sidebar.accounts
  const accounts = useMemo(() => unordered && inOrder(unordered, (a) => a.id, accountOrder), [unordered, accountOrder])
  const defaultSendingAccount = defaultSendingAccountOf(unordered ?? [], settings.defaultSendingAccount)?.id
  const language = useWindowLooks(settings)
  useEffect(() => void setWeekStart(settings.weekStart), [settings.weekStart])
  useEffect(() => void setMorning(settings.morning), [settings.morning])

  const accountOf = useCallback((id?: string | null) => accounts?.find((a) => a.id === id), [accounts])
  const nameOf = useCallback(
    (id?: string) => {
      const account = accountOf(id)
      return account ? accountName(account) : ''
    },
    [accountOf],
  )
  const folderLabelOf = useCallback(
    (accountId: string, path: string) => {
      const folder = folders[accountId]?.at(path)
      return folder ? folderName(folder) : path
    },
    [folders],
  )
  const { isOwn, inOwnOrganisation } = useOwnAddresses(accounts ?? NO_ACCOUNTS, identities)

  const settingsAsked = useRef(0)
  const settingsSaving = useRef(0)
  const refreshSettings = useCallback(async () => {
    const asked = ++settingsAsked.current
    const fresh = await call('GET /api/settings').catch(() => null)
    if (asked !== settingsAsked.current || settingsSaving.current) return
    if (fresh) setSettings(fresh)
    setSettingsLoaded(true)
  }, [])
  const saveSettings = useCallback(
    (changes: SettingsChange, saved?: () => void) => {
      settingsSaving.current++
      setSettings((s) => ({ ...s, ...changes }))
      const saving = call('POST /api/settings', changes)
      saving
        .then(saved, (e) => notify(e.message))
        .finally(() => {
          settingsSaving.current--
          refreshSettings()
        })
      return saving
    },
    [notify, refreshSettings],
  )
  const addToSetting = useCallback(
    (key: ListSetting, value: string, saved?: () => void) => saveSettings({ [key]: [...new Set([...settings[key], value])] }, saved),
    [settings, saveSettings],
  )
  const notifyEach = useCallback((errors: { email: string; error: string }[]) => errors.forEach((e) => notify(`${e.email}: ${e.error}`)), [notify])

  const labels = useMemo(
    () => Object.fromEntries((accounts ?? []).map((a) => [a.id, labelsAreFolders(a) ? labelsIn(folders[a.id] ?? NO_FOLDERS) : (categories[a.id] ?? []).toSorted((x, y) => inNameOrder(x.name, y.name))])),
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

  useOnBehalfNotice(accounts, notify)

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
        if (hasGoogle.current) await refreshSettings()
      })
      .catch(() => {})
  }, [refreshSettings])

  const refreshScheduled = useCallback(() => {
    refreshSnoozedAndSends()
    refreshKept()
    refreshReminders()
  }, [])

  const countUnread = useCallback((accountId: string, by: number) => setCounts((counts) => ({ ...counts, accounts: countedBy(counts.accounts, accountId, by) })), [])
  const uncountDrafts = useCallback((gone: Summary[]) => setCounts((counts) => gone.filter((m) => folders[m.accountId]?.roleOf(m.folder) === 'drafts').reduce(withoutDraft, counts)), [folders])

  useEffect(() => {
    refreshAccounts()
    refreshUnread()
    refreshScheduled()
    refreshMuted()
    refreshOutbox()
    refreshDownloading()
    refreshDesktop()
    refreshSettings()
  }, [refreshAccounts])

  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  const sharingIds = Object.values(folders).flatMap((list) => list.all.flatMap((f) => (f.shared?.owner ? [f.shared.owner] : []))).sort().join(' ')
  useEffect(() => {
    if (accountIds) refreshIdentities()
  }, [accountIds, sharingIds, refreshIdentities])

  return {
    accounts, accountIds, accountOf, defaultSendingAccount, setAccounts, refreshAccounts, folders, labels, foldersLoaded, refreshFolders, makeFolder, nameOf, folderLabelOf, isOwn, inOwnOrganisation,
    bodies, conversations, settings, settingsLoaded, language, setSettings, saveSettings, addToSetting, refreshSettings, keymap, k, desktop, setDesktop, identities, refreshIdentities,
    unread: counts.accounts, loudUnread: counts.total, feedUnread: counts.feeds, draftCounts: counts.drafts, draftReplies: counts.replies, splitUnread: counts.splits, sharedUnread: counts.shared, refreshUnread, countUnread, uncountDrafts,
    scheduled, keptDrafts, reminders, refreshScheduled, outbox, refreshOutbox, downloading, refreshDownloading, muted, refreshMuted, notifyEach, ...toasting,
  }
}

function useOnBehalfNotice(accounts: Account[] | null, notify: Toasting['notify']) {
  const mailboxes = useRef<Map<string, string | undefined> | null>(null)
  useEffect(() => {
    if (!accounts) return
    const was = mailboxes.current
    mailboxes.current = new Map(accounts.map((a) => [a.id, a.sendsOnBehalf]))
    for (const a of accounts)
      if (was?.has(a.id) && a.sendsOnBehalf && !was.get(a.id))
        notify(t('Sent on behalf of {mailbox}; its copy is in your own Sent.', { mailbox: a.email }), false, 9 * SECOND_MS)
  }, [accounts])
}

const countedBy = (counts: Record<string, number>, accountId: string, by: number) => ({ ...counts, [accountId]: Math.max(0, (counts[accountId] ?? 0) + by) })

function withoutDraft(counts: Unread, { accountId, threadId, parents }: Summary): Unread {
  const replies = counts.replies[accountId] ?? []
  const at = replies.findIndex((d) => d.threadId === threadId && d.ids.join() === parents.join())
  return {
    ...counts,
    drafts: countedBy(counts.drafts, accountId, -1),
    replies: at < 0 ? counts.replies : { ...counts.replies, [accountId]: replies.toSpliced(at, 1) },
  }
}
