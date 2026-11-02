import express from 'express'
import { startArrivals } from './arrivals.ts'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { getAccount, listAccounts, removeAccount, saveAccount } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as cache from './mail/cache.ts'
import * as addressBooks from './contacts/addressbooks.ts'
import * as caldav from './calendar/caldav.ts'
import { bookingPages as servePages, startBooking } from './calendar/bookingapp.ts'
import * as calendars from './calendar/calendars.ts'
import { BIRTHDAYS } from './calendar/birthdays.ts'
import * as gcal from './calendar/gcal.ts'
import * as gtasks from './tasks/gtasks.ts'
import * as mscal from './calendar/mscal.ts'
import * as mstodo from './tasks/mstodo.ts'
import * as feeds from './feeds/feeds.ts'
import * as identities from './accounts/identities.ts'
import * as kept from './mail/kept.ts'
import { imip } from './calendar/invite.ts'
import * as link from './link.ts'
import * as log from './log.ts'
import { setPlatform } from './platform.ts'
import * as mail from './mail/mail.ts'
import * as mailbox from './mail/mailbox.ts'
import { messageIdFor } from './mail/addresses.ts'
import * as mute from './mail/mute.ts'
import { notice } from './accounts/notice.ts'
import { snoozeUntil } from './notifications.ts'
import * as outbox from './mail/outbox.ts'
import { finishSignIn, PERMISSIONS, permissions, signInStatus } from './accounts/oauth.ts'
import { contactGroups, forgetGroupAddresses, mailChanged } from './contacts/groups.ts'
import { sharedOf } from './accounts/shared.ts'
import * as pictures from './contacts/pictures.ts'
import * as peopleWriting from './contacts/writing.ts'
import * as contactLinks from './contacts/links.ts'
import { withGroups, withTasks } from './mail/query.ts'
import * as blocking from './mail/block.ts'
import * as junkReport from './mail/junkreport.ts'
import * as reach from './reach.ts'
import { reputation } from './trust/reputation.ts'
import * as schedule from './mail/schedule.ts'
import { startReminding } from './reminding.ts'
import * as scheduler from './scheduler.ts'
import * as smtp from './mail/send.ts'
import { FEEDS, feedsOn } from './mail/sources.ts'
import * as spotlight from './spotlight.ts'
import * as stalls from './stalls.ts'
import * as sync from './mail/sync.ts'
import * as tasks from './tasks/tasks.ts'
import * as appleReminders from './tasks/reminders.ts'
import { setLanguage, t } from './words.ts'
import { accountsRoutes } from './routes/accounts.ts'
import { trustRoutes } from './routes/trust.ts'
import { composeRoutes } from './routes/compose.ts'
import { mailRoutes } from './routes/mail.ts'
import { filesRoutes } from './routes/files.ts'
import { calendarRoutes } from './routes/calendar.ts'
import { desktopRoutes } from './routes/desktop.ts'
import { laterRoutes } from './routes/later.ts'
import { linkRoutes } from './routes/link.ts'
import { feedsRoutes } from './routes/feeds.ts'
import { tasksRoutes } from './routes/tasks.ts'
import { peopleRoutes } from './routes/people.ts'
import { settingsRoutes } from './routes/settings.ts'
import { aiRoutes } from './routes/ai.ts'
import { voiceRoutes } from './routes/voice.ts'
import { byFolder, couldNotDiscard, newestCopy, saveDraft, servers, writtenChanged } from './routes/shared.ts'
import type { Context } from './routes/shared.ts'

type Account = import('./accounts/accounts.ts').Account
type MailAccount = import('./mail/imap.ts').MailAccount
/** The result of sending: recipients the server refused, or the error saving to Sent; undefined when all went through. */
type Unsaved = Exclude<Awaited<ReturnType<typeof smtp.send>>, void> | undefined
type CalendarAccount =import('./calendar/caldav.ts').CalendarAccount
type MailItem = import('./api/mail.js').Item
type SavedSearch = import('./api/settings.js').SavedSearch
type Draft = import('./api/compose.js').Draft
type ServerEvent = import('./events.js').ServerEvent
type Arrivals = Parameters<typeof startArrivals>[0]
type Reminders = Parameters<typeof startReminding>[0]

type Req = import('express').Request
type Res = import('express').Response
type Next = import('express').NextFunction

/** The options of startServer, documented above it. */
type Options = {
  platform?: import('./platform.ts').Platform
  host?: string
  anyHost?: boolean
  booking?: boolean
  trustProxy?: unknown
  port?: number
  token?: string
  staticDir?: string
  openExternal?: (url: string) => unknown
  onBadge?: Arrivals['onBadge']
  onNewMail?: Arrivals['onNewMail']
  onRead?: Arrivals['onRead']
  onReminder?: Reminders['onReminder']
  onTaskReminder?: Reminders['onTaskReminder']
  onTasksDue?: Reminders['onTasksDue']
  onAlert?: (text: string) => unknown
  desktop?: import('./api/desktop.js').Abilities
  keepLog?: boolean
  keepCache?: boolean
}

/**
 * Serves the UI and its API on 127.0.0.1, or on `host` for a standalone server (standalone.ts). Every API call carries
 * the token handed to the window that opens the UI.
 *
 * Callbacks:
 * - `onNewMail(account, messages, { sound })`: new mail, each message with its notification `preview` and whether it is
 *   from a `vip`; `sound` follows Settings → Notifications.
 * - `onRead(accountId, uid)`: a notified message was read or left the inbox, so its notification can be withdrawn.
 * - `onBadge(text)`: the Dock badge text for unread mail (Settings → General).
 * - `onAlert(text)`: news to show even with the window in the background, e.g. mail that could not be sent.
 * - `onReminder(occurrence, { sound })`: an event is about to start (see calendars.js `due`).
 * - `onTaskReminder(task, { sound })`: a task's reminder time came; `onTasksDue(tasks, { sound })`: each morning, the
 *   tasks due today (see tasks.js `due` and `morningDue`).
 *
 * Returned: `broadcast` sends an event to every window, `tell` to one main window and holds it until one listens;
 * `mailAction(item, action)` does what a mail notification's buttons do; `move(items, to)` moves messages like /api/move;
 * `snoozeReminder(occurrence)` repeats an event's reminder after five minutes.
 *
 * `keepLog` writes the log in the app data folder (log.js); `keepCache` keeps the mail copy that lists, conversations
 * and search read first (CACHE.md). Most tests leave both off.
 *
 * `desktop` is what only the app can do:
 * - `quickLook(filename, content)`: show a file in Quick Look.
 * - `mailApp.isDefault()` / `mailApp.makeDefault()`: whether Dispatch opens mail links, and making it so.
 * - `login.on()` / `login.set(on)`: whether it opens at login.
 * - `updates`: self-updating (updates.js).
 * - `theme(theme)`: light, dark or system (Settings → Appearance).
 * - `keys(changed)`: the menu bar's keys (Settings → Shortcuts).
 * - `language(language)`: the app's language (Settings → General).
 * - `print(html, allowed, title)` / `pdf(html, allowed)`: print dialog or PDF for a page the UI made; only the addresses
 *   in `allowed` load from the web.
 * - `chooseFolder()`: asks for a folder; resolves to its path, or nothing if cancelled.
 * - `windows.open(id)` / `windows.close(id)`: a draft in its own window, which reads it from /api/windows/:id.
 * - `windows.main()`: opens the main window if none is open.
 * - `windows.view(id, link)`: opens another main window `id` that the server sends to the dispatch: link; that window
 *   shows only the link, sized to fit.
 *
 * `staticDir` is the UI to serve; without it (the default for a standalone server unless DISPATCH_UI is set) only the API
 * and booking pages answer. `platform` supplies the app data folder and the secrets' key (platform.ts); tests set it once
 * in test/server-setup.ts.
 */
export async function startServer({
  platform,
  host = '127.0.0.1',
  anyHost = false,
  booking: bookingPages = false,
  trustProxy,
  port,
  token = randomBytes(24).toString('base64url'),
  staticDir,
  openExternal,
  onBadge,
  onNewMail,
  onRead,
  onReminder,
  onTaskReminder,
  onTasksDue,
  onAlert,
  desktop,
  keepLog,
  keepCache,
}: Options) {
  // An empty token would match a request that sends none.
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  if (platform) setPlatform(platform)
  const app = express()
  // Event-loop stalls are logged with the request that caused them (stalls.js).
  app.use(stalls.requests)
  let listeningPort: number | undefined
  if (keepLog) (log.openLog(), stalls.start())
  if (keepCache) cache.open()
  // Drop the mail copy of accounts removed while Dispatch quit before forgetAccount finished.
  for (const id of cache.keptAccounts()) if (!listAccounts().some((account: Account) => account.id === id)) cache.forget(id)
  // Later log lines refer to accounts by ID; log each account's servers once.
  listAccounts().forEach((account: MailAccount) => log.info('account', servers(account)))
  desktop?.theme?.(settings().appearance?.theme)
  desktop?.keys?.(settings().keys)
  desktop?.menuBar?.(settings().menuBar === true)
  // Sets the language of server messages (sign-in errors, notices) from Settings → General. The app resolves 'system' to
  // the system languages and uses it for the menu and notifications too; without `desktop`, the server speaks English.
  const speak = (chosen: string | undefined) => (setLanguage(chosen), desktop?.language?.(chosen))
  speak(settings().language)

  // The UI listens on /api/events for the events in events.d.ts. A draft window listens separately for { type: 'close' }.
  // The app's main windows each listen under the ID the app gave them (`main`) and also hear broadcasts.
  type Listener = { write(chunk: string): unknown }
  const listeners: Set<Listener> = new Set()
  const windowListeners: Map<string, Listener> = new Map()
  const mains: Map<string, Listener> = new Map()
  const write = (res: Listener, event: ServerEvent | import('./events.js').WindowEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`)
  const toWindow: (id: string, event: import('./events.js').WindowEvent) => void = (id, event): void => {
    const res = windowListeners.get(id)
    if (res) write(res, event)
  }
  const broadcast: import('./events.js').Broadcast = (event) => listeners.forEach((res) => write(res, event))
  // `tell` sends to one main window: `to`, else the one open longest, holding the event until a still-loading or
  // not-yet-open window listens. Without main windows (a browser), every page hears it.
  const held: ServerEvent[] = []
  const heldFor: Map<string, ServerEvent[]> = new Map()
  const tell: import('./events.js').Tell = (event, to = mains.keys().next().value) => {
    if (to === undefined) return void (listeners.size ? broadcast(event) : held.push(event))
    const main = mains.get(to)
    if (main) return write(main, event)
    heldFor.set(to, [...(heldFor.get(to) ?? []), event])
  }

  // The callbacks are arrow wrappers because these helpers are defined further down.
  const { unreadCounts, lastUnread, withdrawRead, watchAll, synced, forget: forgetWatched } = startArrivals({
    broadcast,
    onNewMail,
    onRead,
    onBadge,
    withSplitMail: (searches) => withSplitMail(searches),
    calendarNews: (accountId) => calendarNews(accountId),
    showWhatIsAllowed: (account) => showWhatIsAllowed(account),
  })

  // Feeds are fetched while Dispatch runs once turned on; items appear as mail without notifications.
  const fetchFeeds = () => (feedsOn() ? feeds.start(() => broadcast({ type: 'mail', accountId: FEEDS })) : feeds.stop())
  fetchFeeds()
  const fetchReputation = () => reputation().start(settings().linkSafety === true, () => broadcast({ type: 'link-safety' }))
  fetchReputation()

  // Calendars are fetched while Dispatch runs, and an account's again when mail arrives (it may be an invitation).
  // Not fetched when turned off in Settings → Calendar and People.
  const calendarOn = () => settings().calendar !== false
  const fetchCalendars = () => (calendarOn() ? calendars.start(() => broadcast({ type: 'calendar' })) : calendars.stop())
  fetchCalendars()
  // Event changes update the copy at once and queue for their server (writing.ts), which then has the guests mailed.
  calendars.onWrite({
    changed: broadcast,
    notice: (text: string, alert?: boolean) => {
      broadcast({ type: 'notice', text, ...(alert && { alert }) })
      if (alert) onAlert?.(text)
    },
    mailGuests,
  })
  // Blocking, Save to contacts and contact groups apply to the copy at once and queue for their accounts and address
  // books (contacts/writing.js); changes still queued when Dispatch quit resume now. A changed birthday refreshes the
  // calendar immediately.
  peopleWriting.onWrite({
    changed: (event) => {
      broadcast(event)
      if (calendarOn())
        calendars
          .refreshNow(BIRTHDAYS, { list: true })
          .then((changed) => changed && broadcast({ type: 'calendar' }))
          .catch((error) => log.warn('calendars: could not read the birthdays', { error }))
    },
    notice: (text: string, alert?: boolean) => {
      broadcast({ type: 'notice', text, ...(alert && { alert }) })
      if (alert) onAlert?.(text)
    },
  })
  peopleWriting.resume()
  // Keeps one person's merged contacts in several accounts in sync (contacts/links.ts).
  contactLinks.start()
  blocking.check()
  const calendarNews = (accountId: string) =>
    calendarOn() &&
    calendars
      .refreshNow(accountId)
      .then((changed) => changed && broadcast({ type: 'calendar' }))
      .catch((error) => log.warn('calendars: could not fetch', { account: accountId, error }))

  // Tasks of accounts whose host keeps them on its CalDAV server, unless turned off in Settings → Views, and Apple's
  // Reminders on a Mac once shown.
  const tasksOn = () => settings().tasks !== false
  // Expands has:task into the Message-IDs of mail that open tasks came from (finds nothing with Tasks off), and a contact
  // group's name in from:, to:, cc:, bcc: or with: into its members.
  const withTaskMail = async (query: string) => withGroups(withTasks(query, tasksOn() ? tasks.mailWithTasks() : []), await contactGroups().catch(() => []))
  // Saved searches with their split queries expanded, which the copy's lists and counts need just like search does.
  const withSplitMail = (searches: SavedSearch[] = []) => Promise.all(searches.map(async (search) => (search.split && search.query ? { ...search, query: await withTaskMail(search.query) } : search)))
  const remindersShown = () => settings().reminders === true && appleReminders.available()
  // Task changes made while a list's server is unreachable are queued and reported, like mail changes in the outbox.
  tasks.onNotice((text: string, alert?: boolean) => {
    broadcast({ type: 'notice', text, ...(alert && { alert }) })
    if (alert) onAlert?.(text)
  })
  const fetchTasks = () => {
    // `renamed`: temporary IDs of tasks created in the copy first, mapped to the IDs their servers assigned.
    if (tasksOn()) tasks.start((renamed) => broadcast({ type: 'tasks', ...(renamed && { renamed }) }))
    else tasks.stop()
    tasks.showReminders(tasksOn() && remindersShown()).catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
  }
  fetchTasks()

  const { snoozeReminder } = startReminding({ onReminder, onTaskReminder, onTasksDue, calendarOn, tasksOn })

  // A sync that changed an account's mail copy tells the UI to reload its list and recounts unread. The sync may have
  // brought in sent mail, so the written-to addresses are recomputed. Spotlight is updated too (spotlight.js).
  if (keepCache) {
    sync.start((accountId) => {
      writtenChanged()
      mailChanged()
      broadcast({ type: 'mail', accountId })
      unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
      spotlight.soon()
    })
    spotlight.soon(5_000)
  }

  // Shows an account's calendars: from the provider for Google and Microsoft (once allowed), from the host's CalDAV server
  // at `url` (or its usual location) for IMAP. With `quietly`, does nothing if the setting was changed while it asked.
  async function showCalendars(account: MailAccount, url?: string, { quietly = false } = {}) {
    const home = account.kind === 'google' ? await gcal.checkAccess(account) : account.kind === 'microsoft' ? await mscal.checkAccess(account) : await caldav.find(account, url)
    const current = getAccount(account.id)
    if (quietly && current.calendar !== undefined) return current
    const saved = saveAccount({ ...current, calendar: { url: home } })
    log.info('calendars: shown for an account', { account: account.id })
    await calendars.refreshNow(account.id, { list: true })
    broadcast({ type: 'calendar' })
    // The same CalDAV server may hold the account's tasks.
    if (tasksOn()) await tasks.refreshNow(account.id).then((changed) => changed && broadcast({ type: 'tasks' }))
    return saved
  }

  // Shows a Google or Microsoft account's tasks once allowed; an IMAP account's come with its calendars. With `quietly`,
  // does nothing if the setting was changed while it asked.
  async function showTasks(account: MailAccount, { quietly = false } = {}) {
    if (account.via) throw Object.assign(new Error(t('A shared mailbox has no tasks of its own in Dispatch.')), { status: 400 })
    if (account.kind === 'google') await gtasks.checkAccess(account)
    else if (account.kind === 'microsoft') await mstodo.checkAccess(account)
    else throw Object.assign(new Error(t('An IMAP account’s tasks show with its calendars.')), { status: 400 })
    const current = getAccount(account.id)
    if (quietly && current.tasks !== undefined) return current
    const saved = saveAccount({ ...current, tasks: true })
    log.info('tasks: shown for an account', { account: account.id })
    await tasks.refreshNow(account.id)
    broadcast({ type: 'tasks' })
    return saved
  }

  // Reads an IMAP account's contacts from its host's CardDAV server using the account's login; Google's and Outlook's
  // contacts come with the account (pictures.js).
  async function readContacts(account: MailAccount) {
    if (addressBooks.list().some((book) => book.account === account.id)) return
    await addressBooks.add({ kind: 'carddav', account: account.id })
    log.info('address books: read an account’s contacts', { account: account.id })
    broadcast({ type: 'address-books' })
  }

  // Once per run, shows what an account allows besides mail: its calendars, a Google or Microsoft account's tasks, an
  // IMAP account's contacts. Skipped when already shown or stopped (`calendar` or `contacts` null, `tasks` false). An IMAP
  // account whose host has none isn't tried again; Google and Microsoft accounts are retried at the next start or
  // sign-in because they may have allowed it since. A Dispatch server shows what the linked Mac shows.
  const tried: Set<string> = new Set()
  const showWhatIsAllowed = (account: MailAccount) => {
    if (bookingPages || tried.has(account.id)) return
    tried.add(account.id)
    const leaveBe = (field: 'calendar' | 'tasks' | 'contacts', none: null | false) => (error: unknown) => {
      const current = listAccounts().find((candidate) => candidate.id === account.id)
      if (account.kind === 'password' && current && current[field] === undefined) saveAccount({ ...current, [field]: none })
      log.info(`${field}: not shown on its own`, { account: account.id, error })
    }
    if (account.calendar === undefined && calendarOn()) showCalendars(account, undefined, { quietly: true }).catch(leaveBe('calendar', null))
    if (account.tasks === undefined && account.kind !== 'password' && tasksOn()) showTasks(account, { quietly: true }).catch(leaveBe('tasks', false))
    if (account.contacts === undefined && account.kind === 'password' && settings().people !== false) readContacts(account).catch(leaveBe('contacts', null))
  }

  watchAll()

  // Locally kept drafts that Drafts rejected, or that were open when Dispatch quit, are saved to Drafts once possible.
  kept.start(saveDraft, (saved) => {
    broadcast({ type: 'kept' })
    const name = saved.draft.subject ? t('“{subject}”', { subject: saved.draft.subject }) : t('A message without a subject')
    // A draft left open at quit was still being written; mail held for undo belongs to the schedule and is sent.
    tell({ type: 'notice', text: saved.quit ? t('{name}, still open when Dispatch quit, is in Drafts, not sent.', { name }) : t('{name} is in Drafts now.', { name }) })
  })

  // When linked to a Dispatch server, jobs it can run wait here until handed over (link.ts).
  schedule.start(
    (event) => {
      broadcast(event)
      if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
      if (event.type === 'notice' && event.alert) onAlert?.(event.text)
      if (event.type === 'scheduled') link.soon()
    },
    { leave: (job) => link.linked() && link.handable(job), send: (draft) => sendNow(draft) },
  )
  // Events from the linked server (mail it sent or failed to send) are treated as if this Mac produced them. A booking
  // made or cancelled there refreshes the calendar at once.
  link.start((event) => {
    broadcast(event)
    if (event.type !== 'notice') return
    if (event.alert) onAlert?.(event.text)
    if (event.booking && calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
  })

  startBooking({ broadcast })

  // The user's mail actions change the copy at once and queue in the outbox until the server has applied them
  // (outbox.js). An account that is reachable again sends what waited for it.
  outbox.start((event) => {
    // A folder rename or delete done offline has now reached the server: filters follow it, which they couldn't offline.
    if (event.type === 'folders' && 'moved' in event) {
      const { moved } = event
      Promise.resolve()
        .then(() => mailbox.foldersChanged(getAccount(event.accountId), moved))
        .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
      return
    }
    // The server refused a queued change or it was cancelled: resync the folders named and, if asked, the folder list.
    if (event.type === 'refused') {
      const account = listAccounts().find((candidate: MailAccount) => candidate.id === event.accountId)
      if (!account) return
      if (event.relist) mail.folders(account).then(() => broadcast({ type: 'folders', accountId: account.id }), () => {})
      for (const path of event.folders) sync.soon(account, path, { heard: true })
      return
    }
    broadcast(event)
    if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (event.type === 'notice' && event.alert) onAlert?.(event.text)
  })
  // When an account is reachable again, send its scheduled mail and pending blocks.
  reach.onChange((accountId, up) => up && (schedule.resume(accountId), peopleWriting.resume()))

  // Requests must name this machine as host, so a web page elsewhere can't reach the API through DNS rebinding.
  // A standalone server (standalone.ts) answers to any host, behind the token.
  app.use((req: Req, res: Res, next: Next) => (anyHost || /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))
  // Public source-code link, reachable from booking pages without exposing the API or mail.
  app.get('/source', (req: Req, res: Res) => {
    const target = process.env.DISPATCH_SOURCE_URL ?? 'https://github.com/fynsta/dispatch'
    res.redirect(/^https?:\/\//i.test(target) ? target : 'https://github.com/fynsta/dispatch')
  })

  if (bookingPages) servePages(app, { trustProxy })

  app.get('/oauth/callback', async (req: Req, res: Res) => {
    try {
      const { next } = await finishSignIn(req.query as unknown as Parameters<typeof finishSignIn>[0])
      if (next) return res.redirect(next)
      // Signing in again may allow what the last sign-in didn't (e.g. reading contacts for pictures), so drop cached state.
      // `finishSignIn` rejects unknown states, so the sign-in exists and has its account here.
      const signIn = signInStatus(String(req.query.state)) as import('./accounts/oauth.ts').SignIn & { accountId: string }
      pictures.forget(signIn.accountId)
      identities.forget(signIn.accountId)
      tried.delete(signIn.accountId)
      forgetGroupAddresses()
      mailbox.forget(signIn.accountId)
      junkReport.forget(signIn.accountId)
      const missing = await leftOut(signIn)
      res.send(
        notice({
          title: t('You are signed in'),
          text: missing.length ? t('Not everything Dispatch asked for was allowed. The account’s settings in Dispatch list what is missing, and ask for it again:') : '',
          list: missing,
          footer: t('Close this tab and go back to Dispatch.'),
        }),
      )
    } catch (error) {
      res.status(400).send(notice({ title: t('Not signed in'), text: (error as Error).message, failed: true }))
    }
  })

  // Secrets are compared as digests in constant time so timing leaks nothing about how much of a wrong one matched
  // (a standalone server is reachable over the network).
  const digest = (text: unknown) => createHash('sha256').update(String(text)).digest()
  const matching = (secret: string) => {
    const expected = digest(secret)
    return (given: unknown) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
  }
  const isToken = matching(token)
  // Mail dragged out of the window to the Finder is fetched by the browser without a token: messages the window handed
  // over (POST /api/mbox) are served by their random ID alone, once, because macOS records where a download came from.
  const handed: Context['handed'] = new Map()
  const asFile = (req: Req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && handed.has(String(req.query.selection))
  // The Shortcuts actions use their own read-only key for GETs under /api/shortcuts/ (shortcuts.ts).
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const fromShortcuts = (req: Req) => req.method === 'GET' && req.path.startsWith('/shortcuts/') && isShortcutsKey(req.get('x-dispatch-shortcuts'))
  // Resources the page loads by URL (pictures, attachments, events) can't carry a header, so they use a cookie the page
  // requests with the token at startup (/api/session); this keeps the token out of URLs that proxies or history record.
  // The name includes the port because cookies are scoped by host only. Only GETs accept it, so another page on the same
  // site can't change anything.
  const cookieName = () => `dispatch-${listeningPort}`
  const fromCookie = (req: Req) => {
    if (req.method !== 'GET') return undefined
    const found = (req.get('cookie') ?? '').split(/;\s*/).find((cookie: string) => cookie.startsWith(`${cookieName()}=`))
    try {
      return found && decodeURIComponent(found.slice(cookieName().length + 1))
    } catch {
      return undefined
    }
  }
  // An IP address with 20 wrong tokens in ten minutes is refused until they age out, so a token can't be brute-forced.
  // Local addresses (the app's window, a proxy beside the server) are never limited.
  const wrong: Map<string, number[]> = new Map()
  const wrongLately = (ip: string, now = Date.now()) => (wrong.get(ip) ?? []).filter((at) => at > now - 10 * 60_000)
  const local = (ip: string | undefined) => /^(127\.|::1$|::ffff:127\.)/.test(ip ?? '')
  app.use('/api', (req: Req, res: Res, next: Next) => {
    const ip = req.ip ?? ''
    if (!local(ip) && wrongLately(ip).length >= 20) return res.status(429).json({ error: t('Too many wrong tokens from here. Try again in a few minutes.') })
    if (isToken(req.get('x-dispatch-token') ?? fromCookie(req)) || asFile(req) || fromShortcuts(req)) return next()
    if (!local(ip)) {
      wrong.set(ip, [...wrongLately(ip), Date.now()])
      if (wrong.size > 10_000) for (const ip of wrong.keys()) if (!wrongLately(ip).length) wrong.delete(ip)
    }
    res.status(401).json({ error: t('Not authorised.') })
  })
  /** The window's session cookie and its event stream. */
  function sessionRoutes(app: import('./api/session.js').App) {
    app.post('/api/session', (req, res) => {
      if (!isToken(req.get('x-dispatch-token'))) return res.status(401).json({ error: t('Not authorised.') })
      res.cookie(cookieName(), token, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' }).json({})
    })

    app.get('/api/events', (req, res) => {
      res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).flushHeaders()
      if (req.query.window) {
        const id = String(req.query.window)
        windowListeners.set(id, res)
        return req.on('close', () => windowListeners.get(id) === res && windowListeners.delete(id))
      }
      listeners.add(res)
      const main = req.query.main && String(req.query.main)
      if (main) {
        mains.set(main, res)
        heldFor.get(main)?.forEach((event) => write(res, event))
        heldFor.delete(main)
      }
      held.splice(0).forEach((event) => write(res, event))
      req.on('close', () => (listeners.delete(res), main && mains.get(main) === res && mains.delete(main)))
    })
  }
  sessionRoutes(app)
  // Drafts carry attachments as base64: 200 MB of JSON holds about 150 MB of files, the most any mail server accepts, so
  // the mail server's own refusal applies rather than this limit. Only routes that carry drafts, templates or task files
  // accept that much.
  const withFiles = /^\/(drafts|send|schedule|kept|templates|cloud\/upload|link\/jobs|tasks\/[^/]+\/files)$/
  const smallJson = express.json({ limit: '1mb' })
  const bigJson = express.json({ limit: '200mb' })
  app.use('/api', (req: Req, res: Res, next: Next) => (withFiles.test(req.path) ? bigJson : smallJson)(req, res, next))
  // When linked to a Dispatch server, any change here may affect what it was handed, so sync after each write. Choosing
  // messages to save as mbox changes nothing.
  app.use('/api', (req: Req, res: Res, next: Next) => {
    if (req.method !== 'GET' && !req.path.startsWith('/link') && !req.path.startsWith('/server') && req.path !== '/mbox') res.on('finish', link.soon)
    next()
  })

  /**
   * Removes an account (see COPY-FIRST.md). Synchronously it leaves the settings and its calendars, tasks, address books
   * and queued changes go; in the background its connections and sync stop and its mail copy is deleted. The returned
   * promise resolves when that is done. Its shared mailboxes are removed with it.
   */
  function forgetAccount(id: string): Promise<void> {
    const shared = sharedOf(id).map((sharedMailbox: { id: string }) => forgetAccount(sharedMailbox.id))
    removeAccount(id)
    log.info('accounts: removed', { account: id })
    return (async () => {
      await Promise.all(shared)
      await mail.forget(id)
      await sync.stop(id)
      forgetWatched(id)
      // Forget the cache only after sync stops; a running sync would restore what was deleted.
      cache.forget(id)
      spotlight.soon(0)
    })()
  }

  // Moves messages to the folder with a role ('archive', 'trash', 'spam', 'inbox') or to { path }; returns the undo information.
  async function move(items: MailItem[], given: import('./api/mail.js').MoveTo) {
    const to = typeof given === 'string' ? { role: given } : given
    const moves = await byFolder(items, async (source, folder, items) => {
      const moved = await source.move(folder, items, to)
      schedule.forget(source.id, folder, items)
      link.forget(source.id, folder, items)
      return moved
    })
    if (('role' in to && to.role === 'inbox') || ('path' in to && to.path.toUpperCase() === 'INBOX')) mute.forget(items)
    else withdrawRead(items)
    return moves.filter((moved) => moved !== null)
  }

  /** Sends the iMIP mail a calendar change needs (see calendars.js): invitations, cancellations or replies, from the calendar's account. */
  async function mailGuests(account: CalendarAccount, mail: import('./calendar/writing.ts').Mail[] = []) {
    if (!account) return
    for (const { method, ics, to, summary, from } of mail) {
      const unsaved = (await smtp.send(account as unknown as MailAccount, imip({ method, ics, to, summary, name: account.name || account.email, from }))) as Unsaved
      if (unsaved?.refused) log.warn('calendars: mailed guests, but the server refused some', { account: account.id, refused: unsaved.refused.length, error: unsaved })
      else if (unsaved) log.warn('calendars: mailed guests, but could not save to Sent', { account: account.id, error: unsaved })
      log.info('calendars: mailed guests', { account: account.id, method, guests: to.length })
    }
  }

  // Reads the page to print or save as PDF from a request body (made by print.ts in the UI).
  const page: import('./routes/shared.ts').Context['page'] = (body) => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]

  // What the route files (routes/) share from this closure.
  const ctx: Context = { broadcast, calendarOn, desktop, fetchCalendars, fetchFeeds, fetchReputation, fetchTasks, forgetAccount, handed, held, host, listening: () => listeningPort, move, openExternal, page, remindersShown, sendNow, showCalendars, showTasks, speak, synced, tasksOn, tell, tried, unreadCounts, lastUnread, watchAll, withSplitMail, withTaskMail, withdrawRead }
  accountsRoutes(app, ctx)
  trustRoutes(app)
  composeRoutes(app, ctx)
  mailRoutes(app, ctx)
  filesRoutes(app, ctx)
  calendarRoutes(app, ctx)
  desktopRoutes(app, ctx)
  laterRoutes(app, ctx)
  linkRoutes(app, ctx)
  feedsRoutes(app, ctx)
  tasksRoutes(app, ctx)
  peopleRoutes(app, ctx)
  settingsRoutes(app, ctx)
  aiRoutes(app, ctx)
  voiceRoutes(app, ctx)

  // Only the app's own scripts run; mail is shown in a frame without scripts and may load images and styles from anywhere.
  const policy = "default-src 'self'; script-src 'self'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self'"
  app.use((req: Req, res: Res, next: Next) => (res.set('Content-Security-Policy', policy), next()))
  if (staticDir) app.use(express.static(staticDir))

  app.use((error: any, req: Req, res: Res, next: Next) => {
    // Log the path only; the query contains search terms.
    log.warn(`${req.method} ${req.path} failed`, { error })
    // `access`: the provider hasn't granted `permission` (oauth.js), e.g. for an account added before Dispatch asked for
    // it, or one whose owner or admin left it out; signing in again may grant it. `accountId` says which account asked.
    // A connection refused on every address of a host has no message of its own.
    const message = error.message || (reach.unreachable(error) ? t('The server can’t be reached.') : t('Something went wrong.'))
    // An error with its own `status` (thrown refusals, the body parser's) keeps it.
    const status = error.access ? 403 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500
    res.status(status).json({ error: message, ...(error.access && { access: error.access, permission: error.permission, accountId: error.accountId }) })
  })

  const listener = app.listen(port ?? 0, host)
  await once(listener, 'listening')
  listeningPort = (listener.address() as import('node:net').AddressInfo).port
  /** A task notification's action: 'done' marks it done, anything else moves its due day and reminder one day on. */
  async function taskAction(id: string, action: string) {
    const task = tasks.task(id)
    if (!task) return
    // Advance by a calendar day, not 24 hours, so the clock time survives daylight saving changes.
    const nextDay = (at: string | number) => {
      const day = new Date(at)
      day.setDate(day.getDate() + 1)
      return day.toISOString()
    }
    const later = (at: string) => at && (at.length === 10 ? new Date(Date.parse(`${at}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : nextDay(at))
    const today = new Date().toLocaleDateString('sv')
    if (action === 'done') await tasks.change(id, { done: true })
    else await tasks.change(id, { due: !task.due || task.due.slice(0, 10) < today ? new Date(nextDay(Date.now())).toLocaleDateString('sv') : later(task.due), ...(task.remind && { remind: later(task.remind) }) })
    broadcast({ type: 'tasks' })
  }

  /** Sends a message now, like /api/send; if its server is unreachable, queues it for later. */
  async function sendNow({ accountId, saved, remind, kept: keptAs, ...draft }: Draft): Promise<import('./api/compose.js').Sent> {
    const account = getAccount(accountId)
    // Once sent or queued, delete the draft it was saved as (even if its copy is missing from Sent) and the local copy.
    const discard = async () => {
      if (keptAs) kept.forget(keptAs)
      const copy = await newestCopy(keptAs, saved)
      if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
    }
    // Queues the message with scheduled mail; it goes as soon as the server answers.
    const later = async () => {
      schedule.sendLater({ accountId, ...draft, ...(remind && { remind }) }, new Date().toISOString(), { soon: true })
      await discard()
      return { queued: true }
    }
    if (reach.isDown(account.id)) return later()
    // The Message-ID is chosen here so replies can be matched to a message with a reminder, and so the open conversation
    // can recognise its copy in Sent as the former draft.
    const messageId = messageIdFor(account.email)
    let unsaved: Unsaved
    try {
      unsaved = (await smtp.send(account, { ...draft, messageId })) as Unsaved
    } catch (error) {
      // If the server may have accepted it anyway (the connection broke mid-send), don't send it again.
      if (schedule.mayHaveGone(error as Parameters<typeof schedule.mayHaveGone>[0])) throw new Error(t('It may or may not have been sent: the connection broke while it was ({error}). Look in Sent before sending it again.', { error: (error as Error).message }), { cause: error })
      if (reach.unreachable(error)) return later()
      throw error
    }
    if (remind) schedule.remind(account, { messageId, subject: draft.subject, to: draft.to }, remind)
    if (draft.inReplyTo) await outbox.markOriginal(account, draft.inReplyTo)
    if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
    await discard()
    // Sync the Sent folder (All Mail on Gmail) soon so the open conversation shows the sent message.
    mail
      .folderFor(account, account.kind === 'google' ? 'all' : 'sent')
      .then((path) => (path ? sync.soon(account, path) : undefined))
      .catch(() => {})
    // Warn about recipients the server refused, or a copy that couldn't be saved to Sent.
    const warning = unsaved?.refused
      ? t('Sent, but not to {addresses}: the server refused them ({error}).', { addresses: unsaved.refused.join(', '), error: unsaved.message })
      : unsaved && t('Sent, but its copy could not be saved to Sent ({error}).', { error: unsaved.message })
    return { messageId, ...(warning && { warning }) }
  }

  /** A mail notification button's action on its message: 'done' archives, 'delete' trashes, 'snooze' snoozes until later today or tomorrow morning (`snoozeUntil`). */
  async function mailAction(item: import('./events.js').Item & { threadId?: string | null }, action: string) {
    if (action === 'snooze') {
      const { threadId = null, ...message } = item
      await schedule.snooze([{ items: [message], ids: message.messageId ? [message.messageId] : [], threadId }], snoozeUntil().toISOString())
      withdrawRead([message])
    } else await move([item], action === 'delete' ? 'trash' : 'archive')
    broadcast({ type: 'mail', accountId: item.accountId })
    unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  }

  // On quit, send mail held for undo, then log out of every mail server; a dropped connection would count against the
  // account's connection limit for a while.
  const close = async () => {
    reputation().stop()
    scheduler.stopAll()
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), mail.closeAll()])
  }
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, move, mailAction, snoozeReminder, taskAction, close, holding: schedule.holding }
}

/**
 * The permissions this sign-in asked for that the provider did not grant, named as in the account's settings. Those only
 * an admin can grant are left out. Signing in again asks for `asked`; a new account asks for the permissions marked
 * `atSignIn`, which omit some (e.g. Microsoft's calendars).
 */
async function leftOut({ accountId, again, asked }: { accountId: string; again: boolean; asked: string[] }) {
  try {
    const account = getAccount(accountId)
    const wanted = new Set(again ? asked : PERMISSIONS[account.kind as keyof typeof PERMISSIONS].filter((permission) => permission.atSignIn).map((permission) => permission.id))
    return (await permissions(account)).filter((permission) => !permission.granted && !permission.admin && wanted.has(permission.id)).map((permission) => permission.what)
  } catch {
    return []
  }
}
