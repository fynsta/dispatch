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
/** What sending leaves to tell of: the refusal of some recipients, or the error saving to Sent; none when it was all done. */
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

/** What startServer is given, as described above it. */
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
 * Serves the UI and its API on 127.0.0.1, or on `host` where a server of its own says (standalone.js); every API call carries the token handed to the window that opens the UI.
 * New mail is announced to the UI, through `broadcast`, which the caller may use too, or `tell`, which holds what it says
 * until a window listens, and to `onNewMail(account, messages, { sound })` as Settings → Notifications say, each message with
 * the `preview` its notification shows and whether it is from a `vip`; `onRead(accountId, uid)` once a message notified of
 * is read or leaves the inbox, to take its notification back, and `mailAction(item, action)` does what one's buttons do;
 * `snoozeReminder(occurrence)` has an event's reminder come again five minutes on; what the Dock
 * shows of unread mail, as Settings → General says, to `onBadge(text)`; `move(items, to)` moves messages as /api/move does;
 * news the user should hear of even with the window in the background, such as mail that could not be sent, to `onAlert`;
 * an event about to start, `onReminder(occurrence, { sound })`, as mail's notifications go (see calendars.js `due`); a task
 * whose time to remind of it came, `onTaskReminder(task, { sound })`, and each morning what is due today,
 * `onTasksDue(tasks, { sound })`, at the time Settings → Notifications says (see tasks.js `due` and `morningDue`).
 * With `keepLog` it writes what it does to the log in the app data folder (see log.js), and with `keepCache` it keeps a copy
 * of mail there, which lists, conversations and search read first (see CACHE.md); most tests leave both off.
 * The app passes `desktop`, what only it can do: `quickLook(filename, content)` shows a file in Quick Look, and
 * `mailApp.isDefault()` and `mailApp.makeDefault()` ask and make it the app that opens mail links, `login.on()` and
 * `login.set(on)` whether it opens as the user logs in, `updates` (see updates.js) where it updates itself, and `theme(theme)`
 * shows the window light, dark or as the system is, as Settings → Appearance says, and `keys(changed)` shows in the menu
 * bar the keys Settings → Shortcuts gave its commands, and `language(language)` its words in the language Settings →
 * General picks. `print(html, allowed, title)` shows
 * the print dialog for a page the UI made, and `pdf(html, allowed)` makes a PDF of one; either loads from the web only
 * the addresses in `allowed`. `chooseFolder()` asks for a folder to save files into, and resolves to its path, or
 * to nothing if the user cancels. `windows.open(id)` opens a draft in a window of its own, which reads it from
 * /api/windows/:id, and `windows.close(id)` closes that window; `windows.main()` opens the main window if none is, and
 * `windows.view(id, link)` opens another main window, known by `id`, which the server then tells to go to the dispatch:
 * link `link`; with one, the window shows that alone, and its size suits it.
 * The UI is served from `staticDir`; without it, as a server of its own has unless DISPATCH_UI says otherwise, only the API
 * and the booking pages answer.
 * `platform` is the app data folder and the secrets' key of what runs it (see platform.ts); tests give theirs once, in
 * test/server-setup.ts.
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
  // An empty token would be what a request with none says, so it is no token.
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  if (platform) setPlatform(platform)
  const app = express()
  // What holds the app up is logged with the request it was for (see stalls.js).
  app.use(stalls.requests)
  let listeningPort: number | undefined
  if (keepLog) (log.openLog(), stalls.start())
  if (keepCache) cache.open()
  // The mail of an account removed as Dispatch quit, before its copy went (see forgetAccount), goes now.
  for (const id of cache.keptAccounts()) if (!listAccounts().some((a: Account) => a.id === id)) cache.forget(id)
  // Later lines name accounts by ID; these say which servers each one is.
  listAccounts().forEach((account: MailAccount) => log.info('account', servers(account)))
  desktop?.theme?.(settings().appearance?.theme)
  desktop?.keys?.(settings().keys)
  desktop?.menuBar?.(settings().menuBar === true)
  // What the server says itself, sign-in errors and notices, in the language Settings → General picks. The app tells it the
  // system's languages for 'system' too, and speaks it in the menu and notifications; without it, the server speaks English.
  const speak = (chosen: string | undefined) => (setLanguage(chosen), desktop?.language?.(chosen))
  speak(settings().language)

  // The UI listens to /api/events for news from the server, the events in events.d.ts. A draft's own window listens apart,
  // for { type: 'close' } when it is asked to close. The app's main windows each listen by the ID it gave them (`main`),
  // and hear what is broadcast as well.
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
  // What the caller tells the UI, such as a mail link to write to, goes to one main window: the one `to` names, or else
  // the one open longest. It waits for a window that is still loading, or about to open. Without main windows, as in a
  // browser, every page hears it.
  const held: ServerEvent[] = []
  const heldFor: Map<string, ServerEvent[]> = new Map()
  const tell: import('./events.js').Tell = (event, to = mains.keys().next().value) => {
    if (to === undefined) return void (listeners.size ? broadcast(event) : held.push(event))
    const main = mains.get(to)
    if (main) return write(main, event)
    heldFor.set(to, [...(heldFor.get(to) ?? []), event])
  }

  // What the later helpers name is looked up as it is used, as they are made below.
  const { unreadCounts, lastUnread, withdrawRead, watchAll, synced, forget: forgetWatched } = startArrivals({
    broadcast,
    onNewMail,
    onRead,
    onBadge,
    withSplitMail: (searches) => withSplitMail(searches),
    calendarNews: (accountId) => calendarNews(accountId),
    showWhatIsAllowed: (account) => showWhatIsAllowed(account),
  })

  // Feeds, once on, are fetched while Dispatch runs; what they bring shows as mail does, without a notification.
  const fetchFeeds = () => (feedsOn() ? feeds.start(() => broadcast({ type: 'mail', accountId: FEEDS })) : feeds.stop())
  fetchFeeds()
  const fetchReputation = () => reputation().start(settings().linkSafety === true, () => broadcast({ type: 'link-safety' }))
  fetchReputation()

  // Calendars are fetched while Dispatch runs too; an account's again as soon as mail comes, which may be an invitation.
  // Turned off in Settings → Calendar and People, they are not fetched.
  const calendarOn = () => settings().calendar !== false
  const fetchCalendars = () => (calendarOn() ? calendars.start(() => broadcast({ type: 'calendar' })) : calendars.stop())
  fetchCalendars()
  // Events made, changed, deleted and answered change the copy at once, and wait for their server (see writing.ts), which
  // has the guests mailed once it has them.
  calendars.onWrite({
    changed: broadcast,
    notice: (text: string, alert?: boolean) => {
      broadcast({ type: 'notice', text, ...(alert && { alert }) })
      if (alert) onAlert?.(text)
    },
    mailGuests,
  })
  // Blocking, Save to contacts and contact groups show at once, and wait for their accounts and address books (see
  // contacts/writing.js); what waited when Dispatch quit is done now. A contact's birthday changed shows in the calendar
  // at once too.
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
  // One person's contacts in several accounts, merged once, are kept in sync (contacts/links.ts).
  contactLinks.start()
  blocking.check()
  const calendarNews = (accountId: string) =>
    calendarOn() &&
    calendars
      .refreshNow(accountId)
      .then((changed) => changed && broadcast({ type: 'calendar' }))
      .catch((error) => log.warn('calendars: could not fetch', { account: accountId, error }))

  // Tasks too, those of accounts whose host keeps them on its CalDAV server, unless turned off in Settings → Views; and
  // Apple's Reminders, on a Mac, once shown.
  const tasksOn = () => settings().tasks !== false
  // has:task in a search, as the Message-IDs of the mail open tasks came from; with Tasks off, it finds nothing.
  // has:task as the mail tasks were made from, and a contact group's name in from:, to:, cc:, bcc: or with: as its members.
  const withTaskMail = async (q: string) => withGroups(withTasks(q, tasksOn() ? tasks.mailWithTasks() : []), await contactGroups().catch(() => []))
  // The saved searches with their splits' queries so expanded, which the copy's lists and counts need as search does.
  const withSplitMail = (searches: SavedSearch[] = []) => Promise.all(searches.map(async (s) => (s.split && s.query ? { ...s, query: await withTaskMail(s.query) } : s)))
  const remindersShown = () => settings().reminders === true && appleReminders.available()
  // Changes made while a list's server can't be reached wait, and are told of, as mail's do in the outbox.
  tasks.onNotice((text: string, alert?: boolean) => {
    broadcast({ type: 'notice', text, ...(alert && { alert }) })
    if (alert) onAlert?.(text)
  })
  const fetchTasks = () => {
    // `renamed`: the stand-in IDs of tasks made in the copy first, and those their servers gave them.
    if (tasksOn()) tasks.start((renamed) => broadcast({ type: 'tasks', ...(renamed && { renamed }) }))
    else tasks.stop()
    tasks.showReminders(tasksOn() && remindersShown()).catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
  }
  fetchTasks()

  const { snoozeReminder } = startReminding({ onReminder, onTaskReminder, onTasksDue, calendarOn, tasksOn })

  // A sync that changed the copy of an account's mail tells the UI, which loads its list again from the copy, and the
  // unread counts, which come from it. It may have brought mail the user sent, so whom they have written to is worked out again.
  // Spotlight, where it has mail, is brought in step with it too (spotlight.js).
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

  // Shows an account's calendars: a Google or Microsoft account's from its provider, once it has allowed Dispatch them; an IMAP account's from its
  // host's CalDAV server at `url` or where the host usually keeps it. `quietly`, unless they were shown or stopped while it asked.
  async function showCalendars(account: MailAccount, url?: string, { quietly = false } = {}) {
    const home = account.kind === 'google' ? await gcal.checkAccess(account) : account.kind === 'microsoft' ? await mscal.checkAccess(account) : await caldav.find(account, url)
    const now = getAccount(account.id)
    if (quietly && now.calendar !== undefined) return now
    const saved = saveAccount({ ...now, calendar: { url: home } })
    log.info('calendars: shown for an account', { account: account.id })
    await calendars.refreshNow(account.id, { list: true })
    broadcast({ type: 'calendar' })
    // The same server may keep the account's tasks.
    if (tasksOn()) await tasks.refreshNow(account.id).then((changed) => changed && broadcast({ type: 'tasks' }))
    return saved
  }

  // Shows a Google or Microsoft account's tasks, once it allows Dispatch them; an IMAP account's come with its calendars.
  // `quietly`, unless they were shown or stopped while it asked.
  async function showTasks(account: MailAccount, { quietly = false } = {}) {
    if (account.via) throw Object.assign(new Error(t('A shared mailbox has no tasks of its own in Dispatch.')), { status: 400 })
    if (account.kind === 'google') await gtasks.checkAccess(account)
    else if (account.kind === 'microsoft') await mstodo.checkAccess(account)
    else throw Object.assign(new Error(t('An IMAP account’s tasks show with its calendars.')), { status: 400 })
    const now = getAccount(account.id)
    if (quietly && now.tasks !== undefined) return now
    const saved = saveAccount({ ...now, tasks: true })
    log.info('tasks: shown for an account', { account: account.id })
    await tasks.refreshNow(account.id)
    broadcast({ type: 'tasks' })
    return saved
  }

  // Reads an IMAP account's contacts where its host keeps them, signing in as the account; Google's and Outlook's come
  // with the account (pictures.js).
  async function readContacts(account: MailAccount) {
    if (addressBooks.list().some((b) => b.account === account.id)) return
    await addressBooks.add({ kind: 'carddav', account: account.id })
    log.info('address books: read an account’s contacts', { account: account.id })
    broadcast({ type: 'address-books' })
  }

  // What an account allows Dispatch besides its mail shows on its own, once a run: its calendars, a Google or Microsoft
  // account's tasks and an IMAP account's contacts, unless they were shown or stopped before (`calendar` or `contacts`
  // null, `tasks` false). What an IMAP account's host doesn't keep isn't looked for again; a Google or Microsoft account is
  // asked again at the next start or sign-in, as it may allow it by then. A Dispatch server shows what the Mac it is
  // linked to shows.
  const tried: Set<string> = new Set()
  const showWhatIsAllowed = (account: MailAccount) => {
    if (bookingPages || tried.has(account.id)) return
    tried.add(account.id)
    const leaveBe = (field: 'calendar' | 'tasks' | 'contacts', none: null | false) => (error: unknown) => {
      const now = listAccounts().find((a) => a.id === account.id)
      if (account.kind === 'password' && now && now[field] === undefined) saveAccount({ ...now, [field]: none })
      log.info(`${field}: not shown on its own`, { account: account.id, error })
    }
    if (account.calendar === undefined && calendarOn()) showCalendars(account, undefined, { quietly: true }).catch(leaveBe('calendar', null))
    if (account.tasks === undefined && account.kind !== 'password' && tasksOn()) showTasks(account, { quietly: true }).catch(leaveBe('tasks', false))
    if (account.contacts === undefined && account.kind === 'password' && settings().people !== false) readContacts(account).catch(leaveBe('contacts', null))
  }

  watchAll()

  // Drafts kept on this Mac that Drafts could not take, or that were open when Dispatch quit, go to Drafts once they can.
  kept.start(saveDraft, (saved) => {
    broadcast({ type: 'kept' })
    const name = saved.draft.subject ? t('“{subject}”', { subject: saved.draft.subject }) : t('A message without a subject')
    // Left open as Dispatch quit, it was being written: what was sent in Undo's seconds is the schedule's, and goes.
    tell({ type: 'notice', text: saved.quit ? t('{name}, still open when Dispatch quit, is in Drafts, not sent.', { name }) : t('{name} is in Drafts now.', { name }) })
  })

  // Linked to a Dispatch server, what it can run waits here until it is handed over (link.ts).
  schedule.start(
    (event) => {
      broadcast(event)
      if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
      if (event.type === 'notice' && event.alert) onAlert?.(event.text)
      if (event.type === 'scheduled') link.soon()
    },
    { leave: (job) => link.linked() && link.handable(job), send: (draft) => sendNow(draft) },
  )
  // What the server says, mail it sent or couldn't, is told here as if this Mac had done it. A booking made or cancelled
  // there is in the calendar at once.
  link.start((event) => {
    broadcast(event)
    if (event.type !== 'notice') return
    if (event.alert) onAlert?.(event.text)
    if (event.booking && calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
  })

  startBooking({ broadcast })

  // What the user does to mail changes the copy at once and waits in the outbox until its server has done it; see
  // outbox.js. An account that answers again sends what waited for it too.
  outbox.start((event) => {
    // A folder renamed or deleted, now on the server too: filters there follow it, which they could not offline.
    if (event.type === 'folders' && 'moved' in event) {
      const { moved } = event
      Promise.resolve()
        .then(() => mailbox.foldersChanged(getAccount(event.accountId), moved))
        .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
      return
    }
    // What the server refused, or was called off: the folders it named as the server has them, and its folder list.
    if (event.type === 'refused') {
      const account = listAccounts().find((a: MailAccount) => a.id === event.accountId)
      if (!account) return
      if (event.relist) mail.folders(account).then(() => broadcast({ type: 'folders', accountId: account.id }), () => {})
      for (const path of event.folders) sync.soon(account, path, { heard: true })
      return
    }
    broadcast(event)
    if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (event.type === 'notice' && event.alert) onAlert?.(event.text)
  })
  // An account back may take what waited for it: what was scheduled, and blocks.
  reach.onChange((accountId, up) => up && (schedule.resume(accountId), peopleWriting.resume()))

  // Requests must name this machine as host, so a web page elsewhere cannot reach the API through DNS rebinding.
  // A server of its own (standalone.js) answers to its own name, behind the token.
  app.use((req: Req, res: Res, next: Next) => (anyHost || /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))
  // A public source offer also reaches users of a server's booking pages, without exposing its API or mail.
  app.get('/source', (req: Req, res: Res) => {
    const target = process.env.DISPATCH_SOURCE_URL ?? 'https://github.com/fynsta/dispatch'
    res.redirect(/^https?:\/\//i.test(target) ? target : 'https://github.com/fynsta/dispatch')
  })

  if (bookingPages) servePages(app, { trustProxy })

  app.get('/oauth/callback', async (req: Req, res: Res) => {
    try {
      const { next } = await finishSignIn(req.query as unknown as Parameters<typeof finishSignIn>[0])
      if (next) return res.redirect(next)
      // Signing in again may allow what the last sign-in didn't, such as reading contacts for their pictures.
      // `finishSignIn` refused a state it didn't know, so this sign-in is there, and has its account.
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
    } catch (e) {
      res.status(400).send(notice({ title: t('Not signed in'), text: (e as Error).message, failed: true }))
    }
  })

  // Secrets are compared as digests in constant time, so how long a wrong one takes says nothing of how much of it was
  // right: a server of its own is reached over the network.
  const digest = (text: unknown) => createHash('sha256').update(String(text)).digest()
  const matching = (secret: string) => {
    const expected = digest(secret)
    return (given: unknown) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
  }
  const isToken = matching(token)
  // Mail dragged out of the window to the Finder is fetched by the browser, which says no token: messages the window
  // handed over (POST /api/mbox) are fetched by the random ID it gave them alone, once, as macOS keeps where a file came from.
  const handed: Context['handed'] = new Map()
  const asFile = (req: Req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && handed.has(String(req.query.selection))
  // Dispatch's actions in Shortcuts go with a key of their own, which only reads, under /api/shortcuts/ (shortcuts.ts).
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const fromShortcuts = (req: Req) => req.method === 'GET' && req.path.startsWith('/shortcuts/') && isShortcutsKey(req.get('x-dispatch-shortcuts'))
  // What the page fetches by its address (pictures, attachments, the events) can't carry a header: it goes with a cookie,
  // which the page asks for with the token as it starts (/api/session), so the token stays out of addresses a proxy or the
  // history keep. Named by port, as cookies are kept by host alone; only GETs take it, so another page of the same site
  // can't change anything.
  const cookieName = () => `dispatch-${listeningPort}`
  const fromCookie = (req: Req) => {
    if (req.method !== 'GET') return undefined
    const found = (req.get('cookie') ?? '').split(/;\s*/).find((c: string) => c.startsWith(`${cookieName()}=`))
    try {
      return found && decodeURIComponent(found.slice(cookieName().length + 1))
    } catch {
      return undefined
    }
  }
  // An address that says 20 wrong ones in ten minutes is refused until they are older, so a token can't be guessed by
  // trying; this machine's own never is, as the app's window and a proxy beside the server are.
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
  /**
   * The window's own routes: the cookie its addresses go with, and the events it hears.
   */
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
  // A draft comes with its files in base64: 200 MB of JSON is 150 MB of them, as much as any server takes, so the server
  // says so rather than this. Only the routes that carry drafts, templates or a task's files take that much.
  const withFiles = /^\/(drafts|send|schedule|kept|templates|cloud\/upload|link\/jobs|tasks\/[^/]+\/files)$/
  const smallJson = express.json({ limit: '1mb' })
  const bigJson = express.json({ limit: '200mb' })
  app.use('/api', (req: Req, res: Res, next: Next) => (withFiles.test(req.path) ? bigJson : smallJson)(req, res, next))
  // Linked to a Dispatch server, whatever changes here may change what it was handed: it goes once the change is made.
  // Messages chosen to save as mbox change nothing.
  app.use('/api', (req: Req, res: Res, next: Next) => {
    if (req.method !== 'GET' && !req.path.startsWith('/link') && !req.path.startsWith('/server') && req.path !== '/mbox') res.on('finish', link.soon)
    next()
  })

  /**
   * Removes an account (see COPY-FIRST.md): at once it is out of the settings, and what waits for it, its calendars,
   * tasks and address books go; behind, its connections and sync stop, and then its mail goes from this Mac with it.
   * Returns a promise of that. Its shared mailboxes open through it, and go with it.
   */
  function forgetAccount(id: string): Promise<void> {
    const shared = sharedOf(id).map((s: { id: string }) => forgetAccount(s.id))
    removeAccount(id)
    log.info('accounts: removed', { account: id })
    return (async () => {
      await Promise.all(shared)
      await mail.forget(id)
      await sync.stop(id)
      forgetWatched(id)
      // A sync under way would put back what went while it ran.
      cache.forget(id)
      spotlight.soon(0)
    })()
  }

  // Moves messages to the folder with a role ('archive', 'trash', 'spam', 'inbox') or to { path }, and returns how to undo it.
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

  /**
   * Mails what a calendar leaves to Dispatch (see calendars.js): invitations to an event, that it is called off, or an
   * answer, from the account the calendar is in, as iMIP has it.
   */
  async function mailGuests(account: CalendarAccount, mail: import('./calendar/writing.ts').Mail[] = []) {
    if (!account) return
    for (const { method, ics, to, summary, from } of mail) {
      const unsaved = (await smtp.send(account as unknown as MailAccount, imip({ method, ics, to, summary, name: account.name || account.email, from }))) as Unsaved
      if (unsaved?.refused) log.warn('calendars: mailed guests, but the server refused some', { account: account.id, refused: unsaved.refused.length, error: unsaved })
      else if (unsaved) log.warn('calendars: mailed guests, but could not save to Sent', { account: account.id, error: unsaved })
      log.info('calendars: mailed guests', { account: account.id, method, guests: to.length })
    }
  }

  // A page to print, or to save as a PDF, as print.ts in the UI makes it.
  const page: import('./routes/shared.ts').Context['page'] = (body) => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]

  // What the route files share of this closure (routes/).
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

  // Only the app's own scripts run; mail, shown in a frame without scripts, may load images and styles from anywhere.
  const policy = "default-src 'self'; script-src 'self'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self'"
  app.use((req: Req, res: Res, next: Next) => (res.set('Content-Security-Policy', policy), next()))
  if (staticDir) app.use(express.static(staticDir))

  app.use((error: any, req: Req, res: Res, next: Next) => {
    // The path alone: the query has what was searched for.
    log.warn(`${req.method} ${req.path} failed`, { error })
    // `access`: the provider has not allowed `permission` (see oauth.js), as for an account added before Dispatch asked for
    // it, or one whose owner or admin left it out; signing in again may allow it. `accountId`, which, where several may ask.
    // A connection refused on every address a host has comes without a message of its own.
    const message = error.message || (reach.unreachable(error) ? t('The server can’t be reached.') : t('Something went wrong.'))
    // An error that carries its own `status` (a refusal thrown with one, or the body parser's) answers with it.
    const status = error.access ? 403 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500
    res.status(status).json({ error: message, ...(error.access && { access: error.access, permission: error.permission, accountId: error.accountId }) })
  })

  const listener = app.listen(port ?? 0, host)
  await once(listener, 'listening')
  listeningPort = (listener.address() as import('node:net').AddressInfo).port
  /** What a task's notification does: 'done' marks it done, 'tomorrow' moves it, and its reminder, a day on. */
  async function taskAction(id: string, action: string) {
    const task = tasks.task(id)
    if (!task) return
    // A reminder keeps its time on the clock across a change to or from summer time, as a day of the calendar, not 24 hours.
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

  /** Sends a message at once, as /api/send does; without its server, it waits with what is sent later. */
  async function sendNow({ accountId, saved, remind, kept: keptAs, ...draft }: Draft): Promise<import('./api/compose.js').Sent> {
    const account = getAccount(accountId)
    // Once sent, or kept to send, the draft it was saved as goes, even when its copy is missing from Sent, and so does
    // what this Mac kept of it.
    const discard = async () => {
      if (keptAs) kept.forget(keptAs)
      const copy = await newestCopy(keptAs, saved)
      if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
    }
    // Without its server, it waits with what is sent later, and goes as soon as the server answers.
    const later = async () => {
      schedule.sendLater({ accountId, ...draft, ...(remind && { remind }) }, new Date().toISOString(), { soon: true })
      await discard()
      return { queued: true }
    }
    if (reach.isDown(account.id)) return later()
    // It goes with a Message-ID chosen here, by which replies to a message to be reminded of are known, and by which the
    // conversation open in the app knows its copy in Sent from the draft it was.
    const messageId = schedule.messageIdFor(account)
    let unsaved: Unsaved
    try {
      unsaved = (await smtp.send(account, { ...draft, messageId })) as Unsaved
    } catch (error) {
      // One the server may have had all the same, as when the connection broke while it went, is not sent again.
      if (schedule.mayHaveGone(error as Parameters<typeof schedule.mayHaveGone>[0])) throw new Error(t('It may or may not have been sent: the connection broke while it was ({error}). Look in Sent before sending it again.', { error: (error as Error).message }), { cause: error })
      if (reach.unreachable(error)) return later()
      throw error
    }
    if (remind) schedule.remind(account, { messageId, subject: draft.subject, to: draft.to }, remind)
    if (draft.inReplyTo) await outbox.markOriginal(account, draft.inReplyTo)
    if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
    await discard()
    // The copy takes its copy in Sent, All Mail on Gmail, soon, for the conversation open in the app to show it.
    mail
      .folderFor(account, account.kind === 'google' ? 'all' : 'sent')
      .then((path) => (path ? sync.soon(account, path) : undefined))
      .catch(() => {})
    // Sent to some, but refused for others, it says whom it did not reach, as it does a copy missing from Sent.
    const warning = unsaved?.refused
      ? t('Sent, but not to {addresses}: the server refused them ({error}).', { addresses: unsaved.refused.join(', '), error: unsaved.message })
      : unsaved && t('Sent, but its copy could not be saved to Sent ({error}).', { error: unsaved.message })
    return { messageId, ...(warning && { warning }) }
  }

  /**
   * What a mail notification's buttons do to its message, { accountId, folder, uid, messageId, threadId }: 'done' moves it
   * to Done, 'delete' to the Trash, and 'snooze' snoozes it until later today or tomorrow morning (see `snoozeUntil`).
   */
  async function mailAction(item: import('./events.js').Item & { threadId?: string | null }, action: string) {
    if (action === 'snooze') {
      const { threadId = null, ...message } = item
      await schedule.snooze([{ items: [message], ids: message.messageId ? [message.messageId] : [], threadId }], snoozeUntil().toISOString())
      withdrawRead([message])
    } else await move([item], action === 'delete' ? 'trash' : 'archive')
    broadcast({ type: 'mail', accountId: item.accountId })
    unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  }

  // As Dispatch quits, sends what was held for Undo, then logs out of every mail server: a connection only cut off is
  // counted against the account a while longer.
  const close = async () => {
    reputation().stop()
    scheduler.stopAll()
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), mail.closeAll()])
  }
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, move, mailAction, snoozeReminder, taskAction, close, holding: schedule.holding }
}

/**
 * What of what this sign-in asked for the provider left out, as the account's settings name it; those only an admin may
 * allow aren't news. Signing in again asks for what it names; a new account for those signing in asks for, which leaves
 * out some, such as Microsoft's calendars.
 */
async function leftOut({ accountId, again, asked }: { accountId: string; again: boolean; asked: string[] }) {
  try {
    const account = getAccount(accountId)
    const wanted = new Set(again ? asked : PERMISSIONS[account.kind as keyof typeof PERMISSIONS].filter((p) => p.atSignIn).map((p) => p.id))
    return (await permissions(account)).filter((p) => !p.granted && !p.admin && wanted.has(p.id)).map((p) => p.what)
  } catch {
    return []
  }
}
