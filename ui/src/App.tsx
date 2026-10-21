import { Command as CommandIcon, Search, SquarePen, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Accounts } from './Accounts'
import { api, itemOf, query, type Account, type Cursor, type Draft, type Folder, type Message, type Page, type Summary } from './api'
import { Composer } from './Composer'
import { blankDraft, replyDraft, type ReplyKind } from './drafts'
import { MessageList } from './MessageList'
import { Palette, type Command } from './Palette'
import { Reader } from './Reader'
import { Shortcuts } from './Shortcuts'

/** An account's folder; without a folder, the inbox of one account or, without an account, of all of them. */
type View = { account?: string; folder?: string }
type Overlay = { name: 'palette'; text?: string } | { name: 'shortcuts' } | { name: 'accounts' } | null

const ROLE_NAMES: Record<string, string> = {
  inbox: 'Inbox',
  starred: 'Starred',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Done',
  all: 'All mail',
  spam: 'Spam',
  trash: 'Trash',
}
const GO_KEYS: Record<string, string> = { i: 'inbox', s: 'starred', t: 'sent', d: 'drafts', e: 'archive', a: 'all', '!': 'spam', '#': 'trash' }
const newestFirst = (a: Summary, b: Summary) => b.date.localeCompare(a.date) || b.uid - a.uid

export function App() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [view, setView] = useState<View>({})
  const [searchText, setSearchText] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState<Summary | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const cursor = useRef<Cursor | null>(null)
  const loadId = useRef(0)
  const loaded = useRef(new Map<string, Message>())
  const awaitingGo = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const index = Math.max(0, messages.findIndex((m) => m.id === selectedId))
  const current = reading ?? messages[index]
  const emailOf = (id?: string) => accounts?.find((a) => a.id === id)?.email ?? ''

  const notify = useCallback((text: string) => {
    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3500)
  }, [])

  const refreshAccounts = useCallback(async () => {
    try {
      setAccounts(await api<Account[]>('accounts'))
      const result = await api<{ accountId: string; email?: string; folders?: Folder[]; error?: string }[]>('folders')
      setFolders(Object.fromEntries(result.filter((r) => r.folders).map((r) => [r.accountId, r.folders!])))
      result.filter((r) => r.error).forEach((r) => notify(`${r.email}: ${r.error}`))
    } catch (e) {
      notify((e as Error).message)
    }
  }, [notify])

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

  const loadMore = useCallback(() => {
    if (!loading) load('more')
  }, [load, loading])

  useEffect(() => {
    refreshAccounts()
    refreshUnread()
  }, [refreshAccounts, refreshUnread])

  useEffect(() => {
    if (!accounts?.length) return
    setSelectedId(null)
    setReading(null)
    load()
  }, [accounts, view, search, load])

  // New mail every minute, without moving the list under the reader.
  useEffect(() => {
    const timer = setInterval(() => {
      refreshUnread()
      if (!reading && !search) load('merge')
    }, 60_000)
    return () => clearInterval(timer)
  }, [reading, search, load, refreshUnread])

  function open(i: number) {
    const m = messages[i]
    if (!m) return
    setSelectedId(m.id)
    setReading({ ...m, seen: true })
    if (!m.seen) setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, seen: true } : x)))
  }

  function step(delta: number) {
    const next = messages[index + delta]
    if (!next) return
    if (reading) open(index + delta)
    else setSelectedId(next.id)
  }

  async function move(list: Summary[], to: 'archive' | 'trash', done: string) {
    if (!list.length) return
    const ids = new Set(list.map((m) => m.id))
    const rest = messages.filter((m) => !ids.has(m.id))
    // The message below takes the moved one's place, in the list and in the reader.
    const next = rest[Math.min(index, rest.length - 1)]
    setMessages(reading && next ? rest.map((m) => (m.id === next.id ? { ...m, seen: true } : m)) : rest)
    setSelectedId(next?.id ?? null)
    if (reading) setReading(next ? { ...next, seen: true } : null)
    notify(done)
    try {
      await api('move', { items: list.map(itemOf), to })
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean) {
    if (!list.length) return
    const ids = new Set(list.map((m) => m.id))
    setMessages((ms) => ms.map((m) => (ids.has(m.id) ? { ...m, [name]: value } : m)))
    // Marking unread leaves the message, as reopening it would mark it read again.
    setReading((r) => (r && ids.has(r.id) ? (name === 'seen' && !value ? null : { ...r, [name]: value }) : r))
    try {
      await api('flag', { items: list.map(itemOf), flag: name, value })
    } catch (e) {
      notify((e as Error).message)
    }
    if (name === 'seen') refreshUnread()
  }

  async function reply(kind: ReplyKind) {
    const account = accounts?.find((a) => a.id === current?.accountId)
    if (!current || !account) return
    try {
      const message =
        loaded.current.get(current.id) ??
        (await api<Message>(`message?${query({ account: current.accountId, folder: current.folder, uid: current.uid })}`))
      setDraft(replyDraft(kind, message, account))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function compose() {
    const id = view.account ?? accounts?.[0]?.id
    if (id) setDraft(blankDraft(id))
  }

  async function send(d: Draft) {
    await api('send', d)
    setDraft(null)
    notify('Sent')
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
      case 'Enter':
      case 'o':
        if (!reading) open(index)
        return true
      case 'u':
      case 'Escape':
        if (reading) setReading(null)
        else if (search) closeSearch()
        else return false
        return true
      case 'e':
        if (current) move([current], 'archive', 'Marked done')
        return true
      case '#':
        if (current) move([current], 'trash', 'Deleted')
        return true
      case 's':
        if (current) flag([current], 'starred', !current.starred)
        return true
      case 'U':
        if (current) flag([current], 'seen', !current.seen)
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

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
        return
      }
      // The composer and dialogs handle their own keys.
      if (draft || !accounts?.length) return
      if (overlay) {
        if (e.key === 'Escape') setOverlay(null)
        return
      }
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (awaitingGo.current) {
        awaitingGo.current = false
        if (GO_KEYS[e.key]) goTo(GO_KEYS[e.key])
        e.preventDefault()
        return
      }
      if (onKey(e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  if (!accounts) return <div className="app"><div className="empty"><span className="spinner" /></div></div>
  if (!accounts.length) return <div className="app"><Accounts accounts={[]} onChanged={refreshAccounts} /></div>

  const folderOfView = view.folder ? folders[view.account ?? '']?.find((f) => f.path === view.folder) : undefined
  const title = search ? `Search` : folderOfView ? (folderOfView.role ? ROLE_NAMES[folderOfView.role] : folderOfView.name) : 'Inbox'
  const subtitle = search ? `“${search}”` : accounts.length > 1 && view.account ? emailOf(view.account) : ''
  const label = (a: Account) => {
    const domain = a.email.split('@')[1]
    return accounts.filter((b) => b.email.endsWith(`@${domain}`)).length > 1 ? a.email : domain
  }
  const total = Object.values(unread).reduce((sum, n) => sum + n, 0)

  const commands: Command[] = [
    { id: 'compose', label: 'Compose', group: 'Actions', keys: 'C', run: compose },
    { id: 'search', label: 'Search', group: 'Actions', keys: '/', run: openSearch },
    { id: 'refresh', label: 'Refresh', group: 'Actions', run: () => (load(), refreshUnread()) },
    { id: 'accounts', label: 'Accounts', group: 'Settings', run: () => setOverlay({ name: 'accounts' }) },
    { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'Help', keys: '?', run: () => setOverlay({ name: 'shortcuts' }) },
    { id: 'inbox', label: 'Inbox', group: 'All accounts', keys: 'G I', run: () => setView({}) },
    ...accounts.flatMap((a) =>
      (folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: f.role ? ROLE_NAMES[f.role] : f.name,
        group: a.email,
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
    ),
  ]

  return (
    <div className={`app${navigator.userAgent.includes('Electron') ? ' electron' : ''}`}>
      <header className="top">
        <div className="title">
          <h1>{title}</h1>
          {subtitle && <span className="muted">{subtitle}</span>}
        </div>
        {accounts.length > 1 && !view.folder && !search && (
          <nav className="splits">
            <button className={view.account ? '' : 'on'} onClick={() => setView({})}>
              All {total > 0 && <span className="count">{total}</span>}
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={view.account === a.id ? 'on' : ''} onClick={() => setView({ account: a.id })}>
                {label(a)} {unread[a.id] > 0 && <span className="count">{unread[a.id]}</span>}
              </button>
            ))}
          </nav>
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
        {reading ? (
          <Reader
            summary={reading}
            position={index + 1}
            total={messages.length}
            title={title}
            onBack={() => setReading(null)}
            onLoaded={(m) => (loaded.current.set(reading.id, m), refreshUnread())}
            onDone={() => move([reading], 'archive', 'Marked done')}
            onTrash={() => move([reading], 'trash', 'Deleted')}
            onStar={() => flag([reading], 'starred', !reading.starred)}
            onUnread={() => flag([reading], 'seen', false)}
            onReply={reply}
          />
        ) : (
          <MessageList
            messages={messages}
            index={index}
            accountLabel={accounts.length > 1 && !view.account ? (id) => label(accounts.find((a) => a.id === id)!) : undefined}
            loading={loading}
            hasMore={hasMore}
            empty={search ? 'Nothing matches.' : `All done. ${title} is empty.`}
            onOpen={open}
            onMore={loadMore}
            onDone={(m) => move([m], 'archive', 'Marked done')}
            onStar={(m) => flag([m], 'starred', !m.starred)}
          />
        )}
      </main>

      <footer className="hints">
        <span><kbd>⌘K</kbd> Commands</span>
        <span><kbd>C</kbd> Compose</span>
        <span><kbd>E</kbd> Done</span>
        <span><kbd>/</kbd> Search</span>
        <span><kbd>?</kbd> Shortcuts</span>
      </footer>

      {overlay?.name === 'palette' && <Palette commands={commands} initial={overlay.text} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'shortcuts' && <Shortcuts onClose={() => setOverlay(null)} />}
      {overlay?.name === 'accounts' && <Accounts accounts={accounts} onChanged={refreshAccounts} onClose={() => setOverlay(null)} />}
      {draft && <Composer draft={draft} accounts={accounts} onSend={send} onClose={() => setDraft(null)} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
