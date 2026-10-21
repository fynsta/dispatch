import { Check, Clock, Command as CommandIcon, FolderInput, MailOpen, PanelLeftOpen, Search, SquarePen, Star, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { AccountChanges } from './AccountSettings'
import { Accounts } from './Accounts'
import { bodyStore } from './bodies'
import {
  accountName,
  api,
  displayName,
  events,
  hueOf,
  itemOf,
  query,
  shortName,
  type Account,
  type Attachment,
  type Cursor,
  type Draft,
  type Folder,
  type Message,
  type Moved,
  type Muted,
  type Page,
  type Reminder,
  type Person,
  type Saved,
  type Scheduled,
  type Settings,
  type Split,
  type Summary,
} from './api'
import { Composer, type Attaching } from './Composer'
import { blankDraft, replyDraft, type ReplyKind } from './drafts'
import { folderName, ROLE_NAMES } from './folders'
import { MessageList } from './MessageList'
import { Palette, type Command } from './Palette'
import { Reader, type ReaderControl } from './Reader'
import { Shortcuts } from './Shortcuts'
import { Sidebar, type View } from './Sidebar'
import { Source } from './Source'
import { parseMailto } from './mailto'
import { hideSplash } from './splash'
import { senderOf, splitOf, threadsOf, type Thread } from './threads'
import { Tooltip } from './Tooltip'
import { When } from './When'
import { describe, snoozeChoices, type Choice } from './times'
import { WritingSettings } from './Writing'

type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'shortcuts' }
  | { name: 'accounts'; start?: { name: 'email' } | { name: 'settings'; id: string } }
  | { name: 'writing' }
  | { name: 'source'; summary: Summary }
  | { name: 'zero'; where: string; scope: ZeroScope; cutoffs: (string | null)[]; counts?: number[] }
  | null
/** Where "get me to zero" marks done: the inbox of an account or of all of them, and perhaps only a split of it. */
type ZeroScope = { account?: string; split?: Split }
/** A folder by its role, or by its path; or the Snoozed folder until a time; or Done, muted. */
type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true }
/** Something Z takes back, newest last. */
type Undo = { run: () => Promise<void> | void }
type ServerEvent =
  | { type: 'mail'; accountId: string }
  | { type: 'open'; id: string }
  | { type: 'scheduled' }
  | { type: 'notice'; text: string }
  // From the Mac app: a mail link opened, a reply typed into a notification, and a command picked in the menu bar.
  | { type: 'mailto'; url: string }
  | { type: 'reply'; item: ReturnType<typeof itemOf>; text: string }
  | { type: 'command'; id: string }
/** What the Mac app offers beyond the browser; see /api/desktop. */
type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null }
type Unsubscribed = { thread: Thread; sender: string; how: 'one-click' | 'mail' | 'page' | 'none' | 'failed'; url?: string; error?: string }

const GO_KEYS: Record<string, string> = { i: 'inbox', s: 'starred', t: 'sent', d: 'drafts', h: 'snoozed', e: 'archive', a: 'all', '!': 'spam', '#': 'trash' }
// Sending waits this long, in which Z takes the message back to the composer.
const SEND_DELAY = 5000
const newestFirst = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
// A conversation reads in the order it was written, whenever part of it came back from snoozing.
const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid
/** "Marked done", or "3 marked done" for several. */
const counted = (n: number, text: string) => (n > 1 ? `${n} ${text}` : text[0].toUpperCase() + text.slice(1))
/** A time as it reads in a sentence: "snoozed until tomorrow, 08:00". */
const timeOf = (at: Date) => describe(at).replace(/^T(oday|omorrow)/, 't$1')
/** The Message-IDs a conversation's messages have and answer, by which its other messages are found. */
const idsOf = (messages: Summary[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
/** A conversation as the server finds the rest of it: its messages, the Message-IDs they have and answer, and the host's thread ID. */
const conversationOf = (t: Thread) => ({ items: t.messages.map(itemOf), ids: idsOf(t.messages), threadId: t.latest.threadId })
// The times "get me to zero" offers to mark done everything before.
const ZERO: { label: string; ago: number | null }[] = [
  { label: 'Older than a day', ago: 1 },
  { label: 'Older than a week', ago: 7 },
  { label: 'Older than a month', ago: 30 },
  { label: 'All of it', ago: null },
]

export function App() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [settings, setSettings] = useState<Settings>({})
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [desktop, setDesktop] = useState<Desktop>({ quickLook: false, mailApp: null })
  const [scheduled, setScheduled] = useState<Scheduled>({ snoozed: [], sends: [] })
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [muted, setMuted] = useState<Muted[]>([])
  const [view, setView] = useState<View>({})
  // Which split of the inbox shows, in the inbox of all accounts.
  const [split, setSplit] = useState<Split>('important')
  const [searchText, setSearchText] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  // The selected conversation is the one holding this message, so it stays selected as the conversation grows.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  // Conversations picked with X, by thread ID.
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [composing, setComposing] = useState<{ draft: Draft; error?: string; attaching?: Attaching } | null>(null)
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null)
  const cursor = useRef<Cursor | null>(null)
  const loadId = useRef(0)
  const [bodies] = useState(bodyStore)
  // The conversation the pointer is on, likely the next one clicked.
  const hovered = useRef<Thread | null>(null)
  const awaitingGo = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const undos = useRef<Undo[]>([])
  const anchor = useRef<number | null>(null)
  const pendingOpen = useRef<string | null>(null)
  const reader = useRef<ReaderControl | null>(null)
  const commandsRef = useRef<Command[]>([])

  const allThreads = useMemo(() => threadsOf(messages), [messages])
  const isOwn = (p: Person) => Boolean(accounts?.some((a) => a.email === p.address?.toLowerCase()))
  const splitting = settings.split !== false && !view.folder && !view.account && !search
  const splitOfThread = (t: Thread, senders = settings.senders) => splitOf(t, senders, isOwn)
  const threads = useMemo(
    () => (splitting ? allThreads.filter((t) => splitOfThread(t) === split) : allThreads),
    [allThreads, splitting, split, settings.senders, accounts],
  )
  const found = threads.findIndex((t) => t.messages.some((m) => m.id === selectedId))
  const index = Math.max(0, found)
  const openThread = reading && found >= 0 ? threads[found] : null
  // Only once it has been looked up for the open thread: the one before would show, and load, in its place until then.
  const openConversation = openThread && conversation?.threadId === openThread.id ? conversation.messages : null
  const current = openThread ?? threads[index]
  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  const nameOf = (id?: string) => {
    const account = accounts?.find((a) => a.id === id)
    return account ? accountName(account) : ''
  }
  const roleOf = (accountId: string, path: string) => folders[accountId]?.find((f) => f.path === path)?.role ?? null
  const folderLabelOf = (accountId: string, path: string) => {
    const folder = folders[accountId]?.find((f) => f.path === path)
    return folder ? folderName(folder) : path
  }
  const viewRole = view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox'

  const notify = useCallback((text: string, undo = false, duration = 3500) => {
    setToast({ text, undo })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), duration)
  }, [])

  const refreshFolders = useCallback(async () => {
    const result = await api<{ accountId: string; email?: string; folders?: Folder[]; error?: string }[]>('folders')
    setFolders(Object.fromEntries(result.filter((r) => r.folders).map((r) => [r.accountId, r.folders!])))
    result.filter((r) => r.error).forEach((r) => notify(`${r.email}: ${r.error}`))
  }, [notify])

  const refreshAccounts = useCallback(async () => {
    try {
      setAccounts(await api<Account[]>('accounts'))
      await refreshFolders()
    } catch (e) {
      // There will be nothing more to show, so the splash makes way for why.
      hideSplash()
      notify((e as Error).message)
    }
  }, [notify, refreshFolders])

  const refreshScheduled = useCallback(() => {
    api<Scheduled>('scheduled')
      .then(setScheduled)
      .catch(() => {})
    api<Reminder[]>('reminders')
      .then(setReminders)
      .catch(() => {})
  }, [])

  const refreshMuted = useCallback(() => {
    api<Muted[]>('muted')
      .then(setMuted)
      .catch(() => {})
  }, [])

  const refreshUnread = useCallback(() => {
    api<{ accounts: Record<string, number> }>('unread')
      .then((r) => setUnread(r.accounts))
      .catch(() => {})
  }, [])

  /** Loads the view's newest page; `more` appends the next older one, `merge` refreshes the top and keeps what is below. */
  const load = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace') => {
      const id = ++loadId.current
      setLoading(true)
      try {
        const page = await api<Page>(
          `messages?${query({
            account: view.account,
            folder: view.folder,
            q: search || undefined,
            cursor: mode === 'more' && cursor.current ? JSON.stringify(cursor.current) : undefined,
          })}`,
        )
        if (id !== loadId.current) return
        setMessages((list) => {
          if (mode === 'replace') return page.messages
          if (mode === 'more') return [...list, ...page.messages.filter((m) => !list.some((l) => l.id === m.id))].sort(newestFirst)
          const oldest = page.messages.at(-1)
          return [...page.messages, ...list.filter((m) => oldest && newestFirst(oldest, m) < 0 && !page.messages.some((p) => p.id === m.id))]
        })
        if (mode !== 'merge') {
          cursor.current = page.cursor
          setHasMore(Boolean(page.cursor))
        }
        page.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
      } catch (e) {
        if (id === loadId.current) notify((e as Error).message)
      } finally {
        if (id === loadId.current) setLoading(false)
      }
    },
    [view, search, notify],
  )
  const latestLoad = useRef(load)
  latestLoad.current = load

  const loadMore = useCallback(() => {
    if (!loading) load('more')
  }, [load, loading])

  useEffect(() => {
    refreshAccounts()
    refreshUnread()
    refreshScheduled()
    refreshMuted()
    api<Settings>('settings')
      .then(setSettings)
      .catch(() => {})
      .finally(() => setSettingsLoaded(true))
    api<Desktop>('desktop')
      .then(setDesktop)
      .catch(() => {})
  }, [refreshAccounts, refreshUnread, refreshScheduled, refreshMuted])

  // Which accounts there are: a label or color changed leaves the list as it is.
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  useEffect(() => {
    if (accountIds === null) return
    // The splash leaves once there is something to show: the welcome without accounts, or the first page of mail.
    if (!accountIds) {
      hideSplash()
      return
    }
    setSelectedId(null)
    setReading(false)
    setChecked(new Set())
    load().then(hideSplash)
  }, [accountIds, view, search, load])

  // An account removed takes its view with it.
  useEffect(() => {
    if (view.account && accounts && !accounts.some((a) => a.id === view.account)) setView({})
  }, [accounts, view.account])

  // New mail every minute, without moving the list under the reader; the server's events bring it sooner where the host allows.
  useEffect(() => {
    const timer = setInterval(() => {
      refreshUnread()
      refreshScheduled()
      if (!reading && !search) load('merge')
    }, 60_000)
    return () => clearInterval(timer)
  }, [reading, search, load, refreshUnread, refreshScheduled])

  // What the Mac app asks for waits until there are accounts to write from, and their signatures.
  const waiting = useRef<ServerEvent[]>([])
  const ready = Boolean(accounts?.length) && settingsLoaded
  const onEvent = useRef<(event: ServerEvent) => void>(() => {})
  onEvent.current = (event) => {
    if ((event.type === 'mailto' || event.type === 'reply' || event.type === 'command') && !ready) {
      waiting.current.push(event)
    } else if (event.type === 'mailto') {
      writeTo(event.url)
    } else if (event.type === 'reply') {
      replyFromNotification(event.item, event.text)
    } else if (event.type === 'command') {
      runCommand(event.id)
    } else if (event.type === 'mail') {
      refreshUnread()
      if (!reading && !search) load('merge')
    } else if (event.type === 'open') {
      // A notification was clicked: its message opens once the inbox it is in has loaded it.
      pendingOpen.current = event.id
      setOverlay(null)
      setReading(false)
      const inView = !view.folder && !search && (!view.account || event.id.startsWith(`${view.account}:`))
      if (inView) load('merge')
      else (setSearch(''), setSearchText(null), setView({}))
    } else if (event.type === 'scheduled') {
      refreshScheduled()
    } else if (event.type === 'notice') {
      notify(event.text, false, 6000)
    }
  }
  useEffect(() => {
    const source = events()
    source.onmessage = (e) => onEvent.current(JSON.parse(e.data))
    return () => source.close()
  }, [])
  useEffect(() => {
    if (ready) waiting.current.splice(0).forEach((event) => onEvent.current(event))
  }, [ready])

  useEffect(() => {
    const id = pendingOpen.current
    const thread = id && allThreads.find((t) => t.messages.some((m) => m.id === id))
    if (!thread) return
    pendingOpen.current = null
    if (splitting) setSplit(splitOfThread(thread))
    setSelectedId(id)
    setReading(true)
  }, [allThreads])

  // Another split shows other conversations; none of them is picked.
  useEffect(() => {
    setChecked(new Set())
  }, [split])

  // The whole conversation, with the replies kept in other folders, for the reader.
  useEffect(() => {
    setConversation(null)
    if (!openThread) return
    const thread = openThread
    let current = true
    api<Summary[]>('conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) })
      .then((list) => {
        if (!current) return
        const missing = thread.messages.filter((m) => !list.some((c) => c.id === m.id || (m.messageId && c.messageId === m.messageId)))
        setConversation({ threadId: thread.id, messages: [...list, ...missing].sort(oldestFirst) })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [openThread?.id])

  useEffect(() => {
    if (reading && !openThread) setReading(false)
  }, [reading, openThread])

  /**
   * Fetches ahead the bodies of what is likely opened next, so that it shows at once: the conversation under the pointer,
   * the one selected or being read and those beside it, which J, K and marking done go to, then the top of the list.
   * Of each, the messages the reader opens: the unread ones and the newest.
   */
  function fetchAhead() {
    const near = [hovered.current, threads[index], threads[index + 1], threads[index - 1], ...threads.slice(0, 5)]
    bodies.ahead(near.flatMap((t) => (t && !t.latest.draft ? t.messages.filter((m) => !m.seen || m === t.latest) : [])))
  }
  useEffect(fetchAhead, [threads, index, bodies])

  /** What an action applies to: the open conversation, or those picked with X, or else the selected one. */
  function targets(): Thread[] {
    if (openThread) return [openThread]
    const picked = threads.filter((t) => checked.has(t.id))
    return picked.length ? picked : current ? [current] : []
  }

  function remember(undo: Undo) {
    undos.current = [...undos.current.slice(-19), undo]
  }

  async function undoLast() {
    const undo = undos.current.pop()
    if (!undo) return notify('Nothing to undo')
    try {
      await undo.run()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function open(i: number) {
    const thread = threads[i]
    if (!thread) return
    setSelectedId(thread.latest.id)
    // A draft opens in the composer, to carry on writing it.
    if (thread.latest.draft || roleOf(thread.accountId, thread.folder) === 'drafts') return editDraft(thread.latest)
    setReading(true)
  }

  async function editDraft(m: Summary) {
    try {
      setComposing({ draft: await api<Draft>(`draft?${query({ account: m.accountId, folder: m.folder, uid: m.uid })}`) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function step(delta: number) {
    const next = threads[index + delta]
    if (next) setSelectedId(next.latest.id)
  }

  function check(i: number, range = false) {
    const thread = threads[i]
    if (!thread) return
    // React may run the update after the anchor below has moved to `i`, so the range starts from where it is now.
    const from = range ? anchor.current : null
    setChecked((picked) => {
      const next = new Set(picked)
      if (from !== null) {
        threads.slice(Math.min(from, i), Math.max(from, i) + 1).forEach((t) => next.add(t.id))
      } else if (next.has(thread.id)) next.delete(thread.id)
      else next.add(thread.id)
      return next
    })
    anchor.current = i
  }

  /** ⇧J and ⇧K pick the selected conversation and the next one, growing the selection as they go. */
  function extend(delta: number) {
    const here = threads[index]
    const next = threads[index + delta]
    if (!here) return
    setChecked((picked) => new Set(picked).add(here.id).add((next ?? here).id))
    if (next) setSelectedId(next.latest.id)
    anchor.current = index + (next ? delta : 0)
  }

  function onCheck(i: number, e: MouseEvent) {
    check(i, e.shiftKey)
  }

  /** The conversation that takes the place of those leaving the list, in the list and in the reader: the next below, or else above. */
  function nextAfter(leaving: Set<Thread>) {
    const at = index
    return leaving.has(threads[at]) ? (threads.slice(at + 1).find((t) => !leaving.has(t)) ?? threads.slice(0, at).findLast((t) => !leaving.has(t))) : threads[at]
  }

  async function move(list: Thread[], to: Destination, done: string) {
    if (!list.length) return
    const gone = list.flatMap((t) => t.messages)
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(list))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setSelectedId(next?.latest.id ?? null)
    setChecked(new Set())
    const movedFrom = viewKey
    const snoozing = typeof to === 'object' && 'until' in to
    const muting = typeof to === 'object' && 'mute' in to
    const request = snoozing
      ? api<{ undo: Moved[] }>('snooze', { threads: list.map(conversationOf), at: to.until.toISOString() })
      : muting
        ? api<{ undo: Moved[] }>('mute', { threads: list.map((t) => ({ ...conversationOf(t), subject: t.subject })) }).finally(refreshMuted)
        : api<{ undo: Moved[] }>('move', { items: gone.map(itemOf), to })
    remember({
      run: async () => {
        const { undo } = await request
        if (muting) await api('unmute', { threads: list.map(conversationOf) }).finally(refreshMuted)
        if (!undo.length) return notify('That can’t be undone.')
        const { restored } = await api<{ restored: { accountId: string; folder: string; was: number; uid: number | null }[] }>('restore', { moves: undo })
        const back = restored.flatMap((r) => {
          const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
          return m && r.uid ? [{ ...m, uid: r.uid, id: `${m.accountId}:${m.folder}:${r.uid}` }] : []
        })
        // Back in the list it was moved from, and selected, if that list is still showing.
        if (latestView.current === movedFrom) {
          setMessages((ms) => [...ms.filter((m) => !back.some((b) => b.id === m.id)), ...back].sort(newestFirst))
          if (back[0]) setSelectedId(back[0].id)
          if (back.length < restored.length) latestLoad.current('merge')
        }
        notify(counted(list.length, 'moved back'))
        refreshUnread()
      },
    })
    notify(done, true)
    try {
      await request
      // The first snooze makes the account's Snoozed folder, which G H and the palette then go to.
      if (snoozing && list.some((t) => !folders[t.accountId]?.some((f) => f.role === 'snoozed'))) refreshFolders().catch(() => {})
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  /** Sets a flag on messages, in the list at once and then on the server, and lets Z set each back as it was. */
  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean, done?: string) {
    if (!list.length) return
    const before = list.filter((m) => m[name] !== value)
    const apply = async (ms: Summary[], to: boolean) => {
      const ids = new Set(ms.map((m) => m.id))
      setMessages((all) => all.map((m) => (ids.has(m.id) ? { ...m, [name]: to } : m)))
      try {
        await api('flag', { items: ms.map(itemOf), flag: name, value: to })
      } catch (e) {
        notify((e as Error).message)
      }
      if (name === 'seen') refreshUnread()
    }
    if (done) {
      remember({ run: () => (apply(before, !value), notify('Undone')) })
      notify(done, true)
    }
    await apply(list, value)
  }

  function star(list: Thread[]) {
    if (!list.length) return
    // Starring stars each conversation's newest message; unstarring clears every star in them.
    const on = list.some((t) => !t.starred)
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flag(affected, 'starred', on, counted(list.length, on ? 'starred' : 'unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    // Marking unread marks a conversation's newest message, and leaves the reader, as reading it would mark it read again.
    const on = list.some((t) => !t.seen)
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on) setReading(false)
    setChecked(new Set())
    flag(affected, 'seen', on, counted(list.length, on ? 'marked read' : 'marked unread'))
  }

  const isMuted = (t: Thread) =>
    muted.some(
      (e) =>
        e.accountId === t.accountId &&
        ((e.threadId && e.threadId === t.latest.threadId) || t.messages.some((m) => [m.messageId, ...m.parents].some((id) => id && e.ids.includes(id)))),
    )

  /** ⇧M: mutes conversations, which marks them done and sends what comes in for them later to Done; unmutes muted ones. */
  function toggleMute(list: Thread[]) {
    if (!list.length) return
    if (!list.every(isMuted)) return move(list, { mute: true }, counted(list.length, 'muted and marked done'))
    setChecked(new Set())
    api('unmute', { threads: list.map(conversationOf) })
      .then(() => notify(counted(list.length, 'unmuted')))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  /** "Get me to zero": offers to mark done what is in the inbox, or in the split, from before a day, a week or a month, or all of it. */
  function getToZero() {
    const scope = { account: view.account, split: splitting ? split : undefined }
    const where = splitting ? (split === 'important' ? 'Important' : 'Other') : 'the inbox'
    const cutoffs = ZERO.map((z) => (z.ago === null ? null : new Date(Date.now() - z.ago * 24 * 3600_000).toISOString()))
    setOverlay({ name: 'zero', where, scope, cutoffs })
    api<{ counts: number[] }>('zero', { ...scope, cutoffs })
      // The counts show if the choice is still open.
      .then(({ counts }) => setOverlay((o) => (o?.name === 'zero' && o.cutoffs === cutoffs ? { ...o, counts } : o)))
      .catch((e) => notify(e.message))
  }

  async function markAllDone(scope: ZeroScope, before: string | null, expected?: number) {
    if (expected === 0) return notify('Nothing to mark done')
    notify('Marking done…', false, 60_000)
    try {
      const { done, undo } = await api<{ done: number; undo: Moved[] }>('zero', { ...scope, before })
      remember({
        run: async () => {
          await api('restore', { moves: undo })
          latestLoad.current()
          refreshUnread()
          notify(counted(done, 'moved back'))
        },
      })
      load()
      refreshUnread()
      notify(done ? `${done} marked done. Zero!` : 'Nothing to mark done', done > 0)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function showOriginal() {
    const m = (openThread && reader.current?.focused()) || current?.latest
    if (m) setOverlay({ name: 'source', summary: m })
  }

  function spam(list: Thread[]) {
    if (viewRole === 'spam') move(list, 'inbox', counted(list.length, 'moved to Inbox'))
    else move(list, 'spam', counted(list.length, 'marked spam'))
  }

  /** H: snoozes conversations until a time picked or typed. In Snoozed it changes when they wake. */
  function snooze(list: Thread[]) {
    if (!list.length) return
    const pick = (at: Date) => {
      if (viewRole !== 'snoozed') return move(list, { until: at }, counted(list.length, `snoozed until ${timeOf(at)}`))
      setChecked(new Set())
      api('snooze', { threads: list.map(conversationOf), at: at.toISOString() })
        .then(() => notify(counted(list.length, `snoozed until ${timeOf(at)}`)))
        .catch((e) => notify(e.message))
    }
    setOverlay({ name: 'when', title: 'Snooze until', choices: snoozeChoices(), onPick: pick })
  }

  /** When a conversation in Snoozed comes back. */
  function wakeOf(t: Thread) {
    const same = (m: { uid?: number; messageId: string | null }) => t.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    const job = scheduled.snoozed.find((j) => j.accountId === t.accountId && j.folder === t.folder && j.messages.some(same))
    return job && describe(new Date(job.at))
  }

  /** ⌘U: unsubscribes from the lists the conversations came through, the best way each sender offers, and marks them done. */
  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    notify('Unsubscribing…', false, 15_000)
    const results = await Promise.all(
      list.map(async (thread): Promise<Unsubscribed> => {
        const m = thread.messages.findLast((m) => !m.draft && !isOwn(m.from)) ?? thread.latest
        const sender = displayName(m.from)
        try {
          return { thread, sender, ...(await api<{ how: Unsubscribed['how']; url?: string }>('unsubscribe', itemOf(m))) }
        } catch (e) {
          return { thread, sender, how: 'failed', error: (e as Error).message }
        }
      }),
    )
    // A sender that only offers a page gets it opened in the browser.
    for (const r of results) if (r.how === 'page' && r.url) window.open(r.url, '_blank', 'noopener')
    const done = results.filter((r) => r.how !== 'none' && r.how !== 'failed')
    const left = results.length - done.length
    const [one] = results
    if (results.length > 1) {
      if (!done.length) return notify(`None of the ${left} could be unsubscribed from`, false, 6000)
      return move(
        done.map((r) => r.thread),
        'archive',
        `Unsubscribed from ${done.length} and marked ${done.length > 1 ? 'them' : 'it'} done${left ? `; ${left} could not be unsubscribed from` : ''}`,
      )
    }
    if (one.how === 'failed') return notify(`Could not unsubscribe: ${one.error}`, false, 6000)
    if (one.how === 'none') return notify(`${one.sender} offers no way to unsubscribe`, false, 6000)
    const how = one.how === 'page' ? `Opened ${one.sender}’s unsubscribe page` : `Unsubscribed from ${one.sender}${one.how === 'mail' ? ' by mail' : ''}`
    move([one.thread], 'archive', `${how}, marked done`)
  }

  /** V: the palette, listing the folders of the conversations' account to move them to. */
  function chooseFolder(list: Thread[]) {
    if (!list.length) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify('Pick conversations from one account to move them to a folder.')
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    // Snoozed is H's: a conversation put there by hand would have no time to come back at.
    const commands = (folders[accountId] ?? [])
      .filter((f) => !here.has(f.path) && f.role !== 'drafts' && f.role !== 'starred' && f.role !== 'snoozed')
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, counted(list.length, `moved to ${folderName(f)}`)) }))
    setOverlay({ name: 'palette', commands, placeholder: 'Move to folder…' })
  }

  async function reply(kind: ReplyKind) {
    const thread = current
    const account = accounts?.find((a) => a.id === thread?.accountId)
    if (!thread || !account) return
    // The newest message answers for the conversation, as in Gmail.
    const list = openConversation ?? thread.messages
    const target = list.findLast((m) => !m.draft) ?? thread.latest
    try {
      const message = await bodies.get(target)
      const draft = replyDraft(kind, message, account, settings.signatures?.[account.id])
      if (kind !== 'forward' || !message.attachments.length) return setComposing({ draft })
      // A forward opens at once, and its message's files follow.
      const where = query({ account: target.accountId, folder: target.folder, uid: target.uid })
      const files = api<Attachment[]>(`attachments?${where}`).catch((e: Error) => e)
      setComposing({ draft, attaching: { names: message.attachments.map((a) => a.filename), files } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function compose() {
    const id = view.account ?? accounts?.[0]?.id
    if (id) setComposing({ draft: blankDraft(id, settings.signatures?.[id]) })
  }

  /** A mail link opened elsewhere: the composer, filled in as the link says, unless a message is being written. */
  function writeTo(url: string) {
    const id = view.account ?? accounts?.[0]?.id
    if (!id) return
    const { body, ...fields } = parseMailto(url)
    if (composing) return notify(`Send or close this message to write to ${fields.to || 'that link'}.`, false, 6000)
    setOverlay(null)
    const draft = blankDraft(id, settings.signatures?.[id])
    setComposing({ draft: { ...draft, ...fields, text: body + draft.text } })
  }

  /** A reply typed into a notification: written above the quote, as R would, and sent as the composer sends. */
  async function replyFromNotification(item: Extract<ServerEvent, { type: 'reply' }>['item'], text: string) {
    const account = accounts?.find((a) => a.id === item.accountId)
    if (!account) return
    try {
      const message = await api<Message>(`message?${query({ account: item.accountId, folder: item.folder, uid: item.uid })}`)
      const draft = replyDraft('reply', message, account, settings.signatures?.[account.id])
      send({ ...draft, text: text.trim() + draft.text })
    } catch (e) {
      notify(`The reply was not sent: ${(e as Error).message}`, false, 6000)
    }
  }

  /** A command picked in the menu bar, as the palette runs it; the composer keeps its message, as it keeps its keys. */
  function runCommand(id: string) {
    if (id === 'palette') return setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
    if (composing) return
    setOverlay(null)
    commandsRef.current.find((c) => c.id === id)?.run()
  }

  async function makeDefaultMailApp() {
    try {
      const { mailApp } = await api<{ mailApp: Desktop['mailApp'] }>('desktop/mail-app', {})
      setDesktop((d) => ({ ...d, mailApp }))
      notify(mailApp === 'default' ? 'Mail links open in Dispatch now' : 'macOS asks whether mail links should open in Dispatch')
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function quickLook(summary: Summary, index: number) {
    try {
      await api('quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Sends after a few seconds, in which Z brings the message back to the composer. */
  function send(draft: Draft) {
    setComposing(null)
    const undo: Undo = {
      run: () => {
        clearTimeout(timer)
        setComposing({ draft })
        notify('Sending undone')
      },
    }
    const timer = setTimeout(async () => {
      undos.current = undos.current.filter((u) => u !== undo)
      try {
        // A warning, such as its copy missing from Sent, still means it went out: the composer stays closed.
        const { warning } = await api<{ warning?: string }>('send', draft)
        if (warning) notify(warning, false, 6000)
        else notify(draft.remind ? `Sent. It comes back ${timeOf(new Date(draft.remind))} if nobody answers.` : 'Sent')
        if (draft.remind) refreshScheduled()
        if (draft.saved && viewRole === 'drafts') latestLoad.current()
      } catch (e) {
        setComposing({ draft, error: (e as Error).message })
      }
    }, SEND_DELAY)
    remember(undo)
    notify('Sending…', true, SEND_DELAY)
  }

  /** Keeps a message to send at `at`; Z, or the palette, brings it back to the composer. */
  async function sendLater(draft: Draft, at: Date) {
    setComposing(null)
    try {
      const { id } = await api<{ id: string }>('schedule', { draft, at: at.toISOString() })
      remember({ run: () => editScheduled(id) })
      notify(`Scheduled for ${timeOf(at)}`, true)
      if (draft.saved && viewRole === 'drafts') latestLoad.current()
    } catch (e) {
      setComposing({ draft, error: (e as Error).message })
    }
  }

  /** Takes a message off the schedule and back to the composer, to send it, schedule it again or keep it as a draft. */
  async function editScheduled(id: string) {
    try {
      setComposing({ draft: await api<Draft>('unschedule', { id }) })
      notify('No longer scheduled')
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function cancelReminder(id: string) {
    api('unremind', { id })
      .then(() => notify('No longer waiting for a reply'))
      .catch((e) => notify(e.message))
      .finally(refreshScheduled)
  }

  function saveWriting(changes: Pick<Settings, 'signatures' | 'snippets'>) {
    setSettings((s) => ({ ...s, ...changes }))
    api('settings', changes).catch((e) => notify(e.message))
  }

  function closeComposer(saved?: Saved) {
    setComposing(null)
    if (saved) notify('Saved to Drafts')
    if (viewRole === 'drafts') load()
  }

  /** Saves an account's settings: what changed of the account, shown at once, and its signature. */
  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveWriting({ signatures: { ...settings.signatures, [id]: signature } })
    if (!Object.keys(account).length) return
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    try {
      await api(`accounts/${id}`, account, 'PATCH')
    } catch (e) {
      notify((e as Error).message)
      refreshAccounts()
    }
  }

  const sidebar = settings.sidebar ?? {}
  function saveSidebar(changes: NonNullable<Settings['sidebar']>) {
    const next = { ...settings.sidebar, ...changes }
    setSettings((s) => ({ ...s, sidebar: next }))
    api('settings', { sidebar: next }).catch((e) => notify(e.message))
  }
  const toggleSidebar = () => saveSidebar({ hidden: !sidebar.hidden })
  const collapse = (id: string) => {
    const collapsed = sidebar.collapsed ?? []
    saveSidebar({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] })
  }

  /** A view picked in the sidebar, which ends a search. */
  function show(next: View) {
    setSearchText(null)
    setSearch('')
    setView(next)
  }

  function trust(address: string) {
    const imagesFrom = [...new Set([...(settings.imagesFrom ?? []), address])]
    setSettings((s) => ({ ...s, imagesFrom }))
    api('settings', { imagesFrom }).catch((e) => notify(e.message))
    notify(`Images from ${address} will show`)
  }

  function saveSenders(senders: Record<string, Split>) {
    setSettings((s) => ({ ...s, senders }))
    api('settings', { senders }).catch((e) => notify(e.message))
  }

  /** Puts a sender's mail under one split from now on; their conversations leave the other one, and Z takes it back. */
  function sortSender(address: string, to: Split) {
    const before = settings.senders ?? {}
    const after = { ...before, [address]: to }
    setSelectedId(nextAfter(new Set(threads.filter((t) => splitOfThread(t, after) !== split)))?.latest.id ?? null)
    saveSenders(after)
    remember({ run: () => (saveSenders(before), notify('Undone')) })
    notify(`Mail from ${address} goes under ${to === 'important' ? 'Important' : 'Other'}`, true)
  }

  function toggleSplit() {
    const on = settings.split === false
    setSettings((s) => ({ ...s, split: on }))
    setSplit('important')
    api('settings', { split: on }).catch((e) => notify(e.message))
    notify(on ? 'The inbox is split into Important and Other' : 'The inbox is no longer split')
  }

  /** With several accounts a folder has to be picked per account, so the palette opens filtered to it. */
  function goTo(role: string) {
    if (role === 'inbox') return setView(view.account ? { account: view.account } : {})
    const candidates = (accounts ?? []).filter((a) => !view.account || a.id === view.account)
    const found = candidates.flatMap((a) => (folders[a.id] ?? []).filter((f) => f.role === role).map((f) => ({ account: a.id, folder: f.path })))
    if (found.length === 1) setView(found[0])
    else if (found.length > 1) setOverlay({ name: 'palette', text: ROLE_NAMES[role] })
    else notify(`There is no ${ROLE_NAMES[role]} folder.`)
  }

  function openSearch() {
    setSearchText(search)
  }

  function closeSearch() {
    setSearchText(null)
    setSearch('')
  }

  const short = (a: Account) => shortName(a, accounts ?? [])

  /** The splits above the inbox: Important and Other across accounts, or else all of it, and each account's inbox. */
  function splitTabs() {
    const inAll = !view.account && !view.folder && !search
    const unreadIn = (s: Split) => allThreads.filter((t) => !t.seen && splitOfThread(t) === s).length
    const whole =
      settings.split === false
        ? [{ key: 'all', label: 'All', count: Object.values(unread).reduce((sum, n) => sum + n, 0), on: !view.account, go: () => setView({}) }]
        : (['important', 'other'] as const).map((s) => ({
            key: s,
            label: s === 'important' ? 'Important' : 'Other',
            // Only what is loaded is counted, so the counts show in the inbox of all accounts, which loads both.
            count: inAll ? unreadIn(s) : 0,
            on: inAll && split === s,
            go: () => (setSplit(s), view.account && setView({})),
          }))
    const each = (accounts ?? []).length > 1 ? accounts!.map((a) => ({ key: a.id, label: short(a), count: unread[a.id] ?? 0, on: view.account === a.id, go: () => setView({ account: a.id }) })) : []
    return [...whole, ...each]
  }

  /** Tab and ⇧Tab: the next or the previous split. */
  function cycleSplit(delta: number) {
    const tabs = splitTabs()
    if (view.folder || search || tabs.length < 2) return
    const at = tabs.findIndex((t) => t.on)
    tabs[(at + delta + tabs.length) % tabs.length].go()
  }

  function onKey(key: string): boolean {
    switch (key) {
      case 'j':
      case 'ArrowDown':
        step(1)
        return true
      case 'k':
      case 'ArrowUp':
        step(-1)
        return true
      case 'J':
        if (!openThread) extend(1)
        return true
      case 'K':
        if (!openThread) extend(-1)
        return true
      case 'x':
        if (!openThread) check(index)
        return true
      case 'Enter':
      case 'o':
        if (!openThread) open(index)
        return true
      case 'u':
      case 'Escape':
        if (key === 'Escape' && checked.size && !openThread) setChecked(new Set())
        else if (openThread) setReading(false)
        else if (search) closeSearch()
        else return false
        return true
      case 'e':
        move(targets(), 'archive', counted(targets().length, 'marked done'))
        return true
      case '#':
        move(targets(), 'trash', counted(targets().length, 'deleted'))
        return true
      case '!':
        spam(targets())
        return true
      case 'v':
        chooseFolder(targets())
        return true
      case 's':
        star(targets())
        return true
      case 'h':
        snooze(targets())
        return true
      case 'U':
        toggleRead(targets())
        return true
      case 'M':
        toggleMute(targets())
        return true
      case 'z':
        undoLast()
        return true
      case 'r':
        reply('reply')
        return true
      case 'a':
        reply('all')
        return true
      case 'f':
        reply('forward')
        return true
      case 'c':
        compose()
        return true
      case '/':
        openSearch()
        return true
      case '?':
        setOverlay({ name: 'shortcuts' })
        return true
      case 'g':
        awaitingGo.current = true
        setTimeout(() => (awaitingGo.current = false), 1500)
        return true
    }
    return false
  }

  // Swapped in as the screen changes rather than just after, so a key pressed as new mail shows acts on what is shown.
  useLayoutEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
        return
      }
      // The composer and dialogs handle their own keys.
      if (composing || !accounts?.length) return
      if (overlay) {
        if (e.key === 'Escape') setOverlay(null)
        return
      }
      if (e.metaKey && e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        toggleSidebar()
        return
      }
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        const shortcut = e.key.toLowerCase()
        if (shortcut === 'a' && !openThread) setChecked(new Set(threads.map((t) => t.id)))
        else if (shortcut === 'z') undoLast()
        else if (shortcut === 'u') unsubscribe(targets())
        else return
        e.preventDefault()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Tab') {
        e.preventDefault()
        if (!openThread) cycleSplit(e.shiftKey ? -1 : 1)
        return
      }
      if (awaitingGo.current) {
        awaitingGo.current = false
        if (GO_KEYS[e.key]) goTo(GO_KEYS[e.key])
        e.preventDefault()
        return
      }
      // N, P, O and Space move about the conversation being read.
      if (openThread && reader.current?.key(e)) {
        e.preventDefault()
        return
      }
      // Shift with a letter is its capital, whatever the keyboard reports.
      if (onKey(e.shiftKey && /^[a-z]$/.test(e.key) ? e.key.toUpperCase() : e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  if (!accounts) return <div className="app"><div className="empty"><span className="spinner" /></div></div>
  if (!accounts.length) return <div className="app"><Accounts accounts={[]} onChanged={refreshAccounts} /></div>

  const folderOfView = view.folder ? folders[view.account ?? '']?.find((f) => f.path === view.folder) : undefined
  const title = search ? `Search` : folderOfView ? folderName(folderOfView) : 'Inbox'
  const subtitle = search ? `“${search}”` : accounts.length > 1 && view.account ? nameOf(view.account) : ''
  const tabs = splitTabs()
  // The sidebar has each account's inbox, so the header keeps Important and Other, for the inbox of all accounts.
  const shownTabs = sidebar.hidden ? tabs : view.account ? [] : tabs.filter((t) => !accounts.some((a) => a.id === t.key))
  const tagOf = (a: Account) => ({ label: short(a), hue: hueOf(a) })
  const sender = splitting && current ? senderOf(current, isOwn) : undefined
  const otherSplit: Split = split === 'important' ? 'other' : 'important'
  const picked = openThread ? 0 : threads.filter((t) => checked.has(t.id)).length
  const spamLabel = viewRole === 'spam' ? 'Not spam' : 'Spam'

  const commands: Command[] = [
    { id: 'compose', label: 'Compose', group: 'Actions', keys: 'C', run: compose },
    { id: 'search', label: 'Search', group: 'Actions', keys: '/', run: openSearch },
    { id: 'undo', label: 'Undo', group: 'Actions', keys: 'Z', run: undoLast },
    { id: 'select-all', label: 'Select all', group: 'Actions', keys: '⌘A', run: () => setChecked(new Set(threads.map((t) => t.id))) },
    { id: 'move', label: 'Move to folder', group: 'Actions', keys: 'V', run: () => chooseFolder(targets()) },
    { id: 'snooze', label: viewRole === 'snoozed' ? 'Snooze until another time' : 'Snooze', group: 'Actions', keys: 'H', run: () => snooze(targets()) },
    ...(viewRole === 'snoozed'
      ? [{ id: 'unsnooze', label: 'Unsnooze', group: 'Actions', run: () => move(targets(), 'inbox', counted(targets().length, 'moved to Inbox')) }]
      : []),
    { id: 'unsubscribe', label: 'Unsubscribe', group: 'Actions', keys: '⌘U', run: () => unsubscribe(targets()) },
    { id: 'mute', label: current && targets().every(isMuted) ? 'Unmute' : 'Mute', group: 'Actions', keys: '⇧M', run: () => toggleMute(targets()) },
    ...(viewRole === 'inbox' && !search ? [{ id: 'zero', label: 'Get me to zero', group: 'Actions', run: getToZero }] : []),
    ...(current ? [{ id: 'source', label: 'Show original', group: 'Actions', run: showOriginal }] : []),
    { id: 'spam', label: viewRole === 'spam' ? 'Not spam' : 'Mark as spam', group: 'Actions', keys: '!', run: () => spam(targets()) },
    { id: 'refresh', label: 'Refresh', group: 'Actions', run: () => (load(), refreshUnread()) },
    ...(sender
      ? [{ id: 'sort-sender', label: `Put mail from ${sender} under ${otherSplit === 'important' ? 'Important' : 'Other'}`, group: 'Split inbox', run: () => sortSender(sender, otherSplit) }]
      : []),
    { id: 'sidebar', label: sidebar.hidden ? 'Show sidebar' : 'Hide sidebar', group: 'Actions', keys: '⌃⌘S', run: toggleSidebar },
    ...(desktop.mailApp === 'other' ? [{ id: 'mail-app', label: 'Make Dispatch the default mail app', group: 'Settings', run: makeDefaultMailApp }] : []),
    { id: 'accounts', label: 'Accounts', group: 'Settings', run: () => setOverlay({ name: 'accounts' }) },
    { id: 'add-account', label: 'Add account', group: 'Settings', run: () => setOverlay({ name: 'accounts', start: { name: 'email' } }) },
    ...accounts.map((a) => ({
      id: `settings:${a.id}`,
      label: `Settings for ${accountName(a)}`,
      group: 'Settings',
      run: () => setOverlay({ name: 'accounts', start: { name: 'settings', id: a.id } }),
    })),
    { id: 'writing', label: 'Signatures and snippets', group: 'Settings', run: () => setOverlay({ name: 'writing' }) },
    { id: 'split', label: settings.split === false ? 'Split the inbox into Important and Other' : 'Stop splitting the inbox', group: 'Settings', run: toggleSplit },
    { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'Help', keys: '?', run: () => setOverlay({ name: 'shortcuts' }) },
    ...scheduled.sends.map((s) => ({
      id: `send:${s.id}`,
      label: `Edit “${s.subject || '(no subject)'}” to ${s.to.replace(/[\s,]+$/, '')}`,
      group: s.error ? `Not sent yet: ${s.error}` : `Scheduled for ${timeOf(new Date(s.at))}`,
      run: () => editScheduled(s.id),
    })),
    ...reminders.map((r) => ({
      id: `remind:${r.id}`,
      label: `Stop waiting for a reply to “${r.subject || '(no subject)'}”`,
      group: `Back ${timeOf(new Date(r.at))} if nobody answers`,
      run: () => cancelReminder(r.id),
    })),
    { id: 'inbox', label: 'Inbox', group: 'All accounts', keys: 'G I', run: () => (setSplit('important'), setView({})) },
    ...(settings.split === false ? [] : [{ id: 'other', label: 'Other', group: 'All accounts', keys: 'Tab', run: () => (setSplit('other'), setView({})) }]),
    ...accounts.flatMap((a) =>
      (folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: folderName(f),
        group: accountName(a),
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
    ),
  ]
  commandsRef.current = commands

  return (
    <div className={`app${navigator.userAgent.includes('Electron') ? ' electron' : ''}`}>
      {!sidebar.hidden && (
        <Sidebar
          accounts={accounts}
          folders={folders}
          unread={unread}
          view={view}
          collapsed={sidebar.collapsed ?? []}
          onView={show}
          onCollapse={collapse}
          onSettings={(id) => setOverlay({ name: 'accounts', start: { name: 'settings', id } })}
          onAdd={() => setOverlay({ name: 'accounts', start: { name: 'email' } })}
          onHide={toggleSidebar}
        />
      )}
      <div className="content">
        <header className="top">
          {sidebar.hidden && (
            <button className="icon" title="Show sidebar  ⌃⌘S" aria-label="Show sidebar" onClick={toggleSidebar}>
              <PanelLeftOpen size={16} />
            </button>
          )}
          <div className="title">
            <h1>{title}</h1>
            {subtitle && <span className="muted">{subtitle}</span>}
          </div>
          {picked > 0 ? (
            <div className="selection">
              <span>
                <strong>{picked}</strong> selected
              </span>
              <button className="icon" title="Done  E" aria-label="Done" onClick={() => move(targets(), 'archive', counted(picked, 'marked done'))}>
                <Check size={16} />
              </button>
              <button className="icon" title="Snooze  H" aria-label="Snooze" onClick={() => snooze(targets())}>
                <Clock size={16} />
              </button>
              <button className="icon" title="Star  S" aria-label="Star" onClick={() => star(targets())}>
                <Star size={16} />
              </button>
              <button className="icon" title="Mark read or unread  ⇧U" aria-label="Mark read or unread" onClick={() => toggleRead(targets())}>
                <MailOpen size={16} />
              </button>
              <button className="icon" title="Move to folder  V" aria-label="Move to folder" onClick={() => chooseFolder(targets())}>
                <FolderInput size={16} />
              </button>
              <button className="icon" title="Delete  #" aria-label="Delete" onClick={() => move(targets(), 'trash', counted(picked, 'deleted'))}>
                <Trash2 size={16} />
              </button>
              <button className="link" onClick={() => setChecked(new Set())}>
                Clear <kbd>Esc</kbd>
              </button>
            </div>
          ) : (
            shownTabs.length > 1 &&
            !view.folder &&
            !search && (
              <nav className="splits">
                {shownTabs.map((t) => (
                  <button key={t.key} className={t.on ? 'on' : ''} onClick={t.go}>
                    {t.label} {t.count > 0 && <span className="count">{t.count}</span>}
                  </button>
                ))}
              </nav>
            )
          )}
          <span className="spacer" />
          {searchText !== null ? (
            <form
              className="search"
              onSubmit={(e) => {
                e.preventDefault()
                setSearch(searchText.trim())
                ;(document.activeElement as HTMLElement)?.blur()
              }}
            >
              <Search size={15} />
              <input
                autoFocus
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && closeSearch()}
                placeholder={accounts.some((a) => a.kind === 'google') ? 'Search (Gmail syntax works)' : 'Search'}
              />
              <button type="button" className="icon small" onClick={closeSearch} title="Close  Esc">
                <X size={14} />
              </button>
            </form>
          ) : (
            <button className="icon" title="Search  /" onClick={openSearch}>
              <Search size={16} />
            </button>
          )}
          <button className="icon" title="Commands  ⌘K" onClick={() => setOverlay({ name: 'palette' })}>
            <CommandIcon size={16} />
          </button>
          <button className="compose" title="Compose  C" onClick={compose}>
            <SquarePen size={15} /> Compose
          </button>
        </header>

        <main>
          {openThread ? (
            <Reader
              key={openThread.id}
              thread={openThread}
              conversation={openConversation}
              account={accounts.find((a) => a.id === openThread.accountId)}
              bodies={bodies}
              position={index + 1}
              total={threads.length}
              title={title}
              imagesFrom={settings.imagesFrom ?? []}
              spamLabel={spamLabel}
              muted={isMuted(openThread)}
              control={reader}
              onBack={() => setReading(false)}
              // Fetched without being marked read, a message is marked read as it shows.
              onLoaded={(summary) => {
                if (!summary.seen) flag([summary], 'seen', true)
              }}
              onTrust={trust}
              onDone={() => move([openThread], 'archive', 'Marked done')}
              onSnooze={() => snooze([openThread])}
              onUnsubscribe={() => unsubscribe([openThread])}
              onTrash={() => move([openThread], 'trash', 'Deleted')}
              onStar={() => star([openThread])}
              onUnread={() => toggleRead([{ ...openThread, seen: true }])}
              onSpam={() => spam([openThread])}
              onMove={() => chooseFolder([openThread])}
              onMute={() => toggleMute([openThread])}
              onReply={reply}
              onQuickLook={desktop.quickLook ? quickLook : undefined}
            />
          ) : (
            <MessageList
              threads={threads}
              index={index}
              checked={(t) => checked.has(t.id)}
              selecting={picked > 0}
              isOwn={isOwn}
              accountTag={accounts.length > 1 && !view.account ? (id) => tagOf(accounts.find((a) => a.id === id)!) : undefined}
              folderLabel={search ? (t) => (t.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(t.accountId, t.folder)) : undefined}
              wake={viewRole === 'snoozed' ? wakeOf : undefined}
              loading={loading}
              hasMore={hasMore}
              empty={
                search
                  ? 'Nothing matches.'
                  : // With mail under the other split, this one says what it is that is done.
                    splitting && allThreads.length
                    ? split === 'important'
                      ? 'All done. Nothing important is waiting.'
                      : 'Nothing in Other.'
                    : `All done. ${title} is empty.`
              }
              onOpen={open}
              onHover={(t) => ((hovered.current = t), fetchAhead())}
              onCheck={onCheck}
              onMore={loadMore}
              onDone={(t) => move([t], 'archive', 'Marked done')}
              onStar={(t) => star([t])}
            />
          )}
        </main>

        <footer className="hints">
          <span><kbd>⌘K</kbd> Commands</span>
          <span><kbd>C</kbd> Compose</span>
          <span><kbd>E</kbd> Done</span>
          <span><kbd>H</kbd> Snooze</span>
          <span><kbd>X</kbd> Select</span>
          <span><kbd>Z</kbd> Undo</span>
          <span><kbd>/</kbd> Search</span>
          <span><kbd>?</kbd> Shortcuts</span>
        </footer>
      </div>

      {overlay?.name === 'palette' && (
        <Palette commands={overlay.commands ?? commands} initial={overlay.text} placeholder={overlay.placeholder} onClose={() => setOverlay(null)} />
      )}
      {overlay?.name === 'when' && <When title={overlay.title} choices={overlay.choices} onPick={overlay.onPick} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'shortcuts' && <Shortcuts onClose={() => setOverlay(null)} />}
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'zero' && (
        <Palette
          commands={ZERO.map((z, i) => ({
            id: `zero:${i}`,
            label: z.label,
            group: overlay.counts ? `${overlay.counts[i]} message${overlay.counts[i] === 1 ? '' : 's'}` : 'Counting…',
            run: () => markAllDone(overlay.scope, overlay.cutoffs[i], overlay.counts?.[i]),
          }))}
          placeholder={`Mark done in ${overlay.where}…`}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'writing' && <WritingSettings accounts={accounts} settings={settings} onSave={saveWriting} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'accounts' && (
        <Accounts
          accounts={accounts}
          start={overlay.start}
          signatures={settings.signatures ?? {}}
          onSave={saveAccount}
          onChanged={refreshAccounts}
          onClose={() => setOverlay(null)}
        />
      )}
      {composing && (
        <Composer
          key={JSON.stringify(composing.draft.saved ?? null) + (composing.error ?? '')}
          draft={composing.draft}
          attaching={composing.attaching}
          error={composing.error}
          accounts={accounts}
          signatures={settings.signatures ?? {}}
          snippets={settings.snippets ?? []}
          onSend={send}
          onSendLater={sendLater}
          onClose={closeComposer}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && (
            <button onClick={() => (setToast(null), undoLast())}>
              Undo <kbd>Z</kbd>
            </button>
          )}
        </div>
      )}
      <Tooltip />
    </div>
  )
}
