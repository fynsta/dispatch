import express from 'express'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { getAccount, listAccounts, removeAccount, saveAccount, settings } from './accounts/accounts.js'
import * as cache from './mail/cache.js'
import * as addressBooks from './contacts/addressbooks.js'
import * as caldav from './calendar/caldav.js'
import * as booking from './calendar/booking.js'
import { bookedPage, cancelledPage, cancelPage, closedPage, homePage, languageOf, linkPage, ZONE_SCRIPT, zoneOr } from './calendar/bookpage.js'
import * as calendars from './calendar/calendars.js'
import * as gcal from './calendar/gcal.js'
import * as gtasks from './tasks/gtasks.js'
import * as mscal from './calendar/mscal.js'
import * as mstodo from './tasks/mstodo.js'
import * as feeds from './feeds/feeds.js'
import * as identities from './accounts/identities.js'
import * as kept from './mail/kept.js'
import { draftOf } from './calendar/events.js'
import { ANSWER_WORDS } from './calendar/invite.js'
import * as link from './link.js'
import * as log from './log.js'
import { setPlatform } from './platform.js'
import * as mail from './mail/mail.js'
import * as mailbox from './mail/mailbox.js'
import * as mute from './mail/mute.js'
import { notice } from './accounts/notice.js'
import { badgeOf, isVip, previewOf, snoozeUntil, toNotify } from './notifications.js'
import * as notifiedMail from './notified.js'
import * as outbox from './mail/outbox.js'
import { finishSignIn, PERMISSIONS, permissions, signInStatus } from './accounts/oauth.js'
import { contactGroups, forgetGroupAddresses, mailChanged } from './contacts/groups.js'
import { sharedOf } from './accounts/shared.js'
import * as pictures from './contacts/pictures.js'
import * as peopleWriting from './contacts/writing.js'
import { withGroups, withTasks } from './mail/query.js'
import * as reach from './mail/reach.js'
import { reputation } from './trust/reputation.js'
import * as rules from './mail/rules.js'
import * as schedule from './mail/schedule.js'
import * as smtp from './mail/send.js'
import { FEEDS, feedsOn } from './mail/sources.js'
import { inboxOf, noisyOf, splitsOf } from './mail/splits.js'
import * as spotlight from './spotlight.js'
import * as stalls from './stalls.js'
import * as sync from './mail/sync.js'
import * as tasks from './tasks/tasks.js'
import * as appleReminders from './tasks/reminders.js'
import { setLanguage, t } from './words.js'
import { accountsRoutes } from './routes/accounts.js'
import { trustRoutes } from './routes/trust.js'
import { composeRoutes } from './routes/compose.js'
import { mailRoutes } from './routes/mail.js'
import { filesRoutes } from './routes/files.js'
import { calendarRoutes } from './routes/calendar.js'
import { desktopRoutes } from './routes/desktop.js'
import { laterRoutes } from './routes/later.js'
import { linkRoutes } from './routes/link.js'
import { feedsRoutes } from './routes/feeds.js'
import { tasksRoutes } from './routes/tasks.js'
import { peopleRoutes } from './routes/people.js'
import { settingsRoutes } from './routes/settings.js'
import { aiRoutes } from './routes/ai.js'
import { voiceRoutes } from './routes/voice.js'
import { byFolder, couldNotDiscard, newestCopy, perAccount, saveDraft, servers, writtenChanged, writtenTo } from './routes/shared.js'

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
 * `platform` is the app data folder and the secrets' key of what runs it (see platform.js); tests give theirs once, in
 * test/server-setup.js.
 * @param {{ desktop?: import('./api/desktop.js').Abilities } & Record<string, any>} options
 */
export async function startServer({ platform, host = '127.0.0.1', anyHost = false, booking: bookingPages = false, trustProxy, port, token = randomBytes(24).toString('base64url'), staticDir, openExternal, onBadge, onNewMail, onRead, onReminder, onTaskReminder, onTasksDue, onAlert, desktop, keepLog, keepCache }) {
  // An empty token would be what a request with none says, so it is no token.
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  if (platform) setPlatform(platform)
  const app = express()
  // What holds the app up is logged with the request it was for (see stalls.js).
  app.use(stalls.requests)
  let listeningPort
  if (keepLog) (log.openLog(), stalls.start())
  if (keepCache) cache.open()
  // The mail of an account removed as Dispatch quit, before its copy went (see forgetAccount), goes now.
  for (const id of cache.keptAccounts()) if (!listAccounts().some((a) => a.id === id)) cache.forget(id)
  // Later lines name accounts by ID; these say which servers each one is.
  listAccounts().forEach((account) => log.info('account', servers(account)))
  desktop?.theme?.(settings().appearance?.theme)
  desktop?.keys?.(settings().keys)
  // What the server says itself, sign-in errors and notices, in the language Settings → General picks. The app tells it the
  // system's languages for 'system' too, and speaks it in the menu and notifications; without it, the server speaks English.
  const speak = (chosen) => (setLanguage(chosen), desktop?.language?.(chosen))
  speak(settings().language)

  // The UI listens to /api/events for news from the server, the events in events.d.ts. A draft's own window listens apart,
  // for { type: 'close' } when it is asked to close. The app's main windows each listen by the ID it gave them (`main`),
  // and hear what is broadcast as well.
  const listeners = new Set()
  const windowListeners = new Map()
  const mains = new Map()
  const write = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`)
  /** @type {(id: string, event: import('./events.js').WindowEvent) => void} */
  const toWindow = (id, event) => windowListeners.get(id) && write(windowListeners.get(id), event)
  /** @type {import('./events.js').Broadcast} */
  const broadcast = (event) => listeners.forEach((res) => write(res, event))
  // What the caller tells the UI, such as a mail link to write to, goes to one main window: the one `to` names, or else
  // the one open longest. It waits for a window that is still loading, or about to open. Without main windows, as in a
  // browser, every page hears it.
  const held = []
  const heldFor = new Map()
  /** @type {import('./events.js').Tell} */
  const tell = (event, to = mains.keys().next().value) => {
    if (to === undefined) return listeners.size ? broadcast(event) : held.push(event)
    if (mains.has(to)) return write(mains.get(to), event)
    heldFor.set(to, [...(heldFor.get(to) ?? []), event])
  }

  async function unreadCounts() {
    const { notifications } = settings()
    const searches = await withSplitMail(settings().searches)
    const counts = await perAccount('unread', listAccounts(), async (account) => {
      const unread = await mail.unread(account)
      // Once the inbox is all in the copy, each split of it counts its own (splits.js), '' the inbox's own list, and
      // the Dock leaves out the quiet splits'.
      if (!cache.folder(account.id, 'INBOX')?.complete || !splitsOf(searches, account.id).length) return { accountId: account.id, unread, loud: unread }
      const splits = Object.fromEntries(
        [{ id: '' }, ...splitsOf(searches, account.id)].map((s) => [s.id, cache.unseen(account.id, 'INBOX', inboxOf(searches, account.id, s.id, identities.addressesOf(account)))]),
      )
      const noisy = noisyOf(searches, account.id, identities.addressesOf(account))
      return { accountId: account.id, unread, splits, loud: noisy ? cache.unseen(account.id, 'INBOX', noisy) : unread }
    })
    // A shared mailbox left out of notifications is left out of the Dock's count too: its mail is the team's.
    const quiet = new Set(listAccounts().filter((a) => a.via && notifications?.left?.includes(a.id)).map((a) => a.id))
    const total = counts.reduce((sum, c) => sum + (quiet.has(c.accountId) ? 0 : (c.loud ?? 0)), 0)
    onBadge?.(badgeOf(settings(), total))
    withdrawRead()
    // What each account has in Drafts, which the sidebar counts beside it (drafts are never unread).
    const drafts = Object.fromEntries(await Promise.all(listAccounts().map(async (a) => [a.id, await mail.draftCount(a).catch(() => 0)])))
    // The conversations a draft answers, which the list marks as Gmail does.
    const replies = Object.fromEntries(await Promise.all(listAccounts().map(async (a) => [a.id, await mail.draftReplies(a).catch(() => [])])))
    // The feeds count apart, in all of them and in each: the Dock's count is mail's.
    return {
      total,
      accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])),
      splits: Object.fromEntries(counts.filter((c) => c.splits).map((c) => [c.accountId, c.splits])),
      drafts,
      replies,
      feeds: feedsOn() ? feeds.unread() : {},
    }
  }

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
  // Events made, changed, deleted and answered change the copy at once, and wait for their server (see writing.js), which
  // has the guests mailed once it has them.
  calendars.onWrite({
    changed: broadcast,
    notice: (text, alert) => {
      broadcast({ type: 'notice', text, ...(alert && { alert }) })
      if (alert) onAlert?.(text)
    },
    mailGuests,
  })
  // Blocking, Save to contacts and contact groups show at once, and wait for their accounts and address books (see
  // contacts/writing.js); what waited when Dispatch quit is done now.
  peopleWriting.onWrite({
    changed: broadcast,
    notice: (text, alert) => {
      broadcast({ type: 'notice', text, ...(alert && { alert }) })
      if (alert) onAlert?.(text)
    },
  })
  peopleWriting.resume()
  const calendarNews = (accountId) =>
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
  const withTaskMail = async (q) => withGroups(withTasks(q, tasksOn() ? tasks.mailWithTasks() : []), await contactGroups().catch(() => []))
  // The saved searches with their splits' queries so expanded, which the copy's lists and counts need as search does.
  const withSplitMail = (searches = []) => Promise.all(searches.map(async (s) => (s.split && s.query ? { ...s, query: await withTaskMail(s.query) } : s)))
  const remindersShown = () => settings().reminders === true && appleReminders.available()
  // Changes made while a list's server can't be reached wait, and are told of, as mail's do in the outbox.
  tasks.onNotice((text, alert) => {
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

  // Events remind before they start, while the calendar is on and notifications are; what came due while Dispatch was
  // closed is not told again. A reminder snoozed comes again five minutes on, while Dispatch runs.
  let remindedTo = Date.now()
  let snoozedReminders = []
  const snoozeReminder = (occurrence, minutes = 5) => snoozedReminders.push({ occurrence, at: Date.now() + minutes * 60_000 })
  const reminders = setInterval(() => {
    const now = Date.now()
    const since = remindedTo
    remindedTo = now
    const notifications = settings().notifications ?? {}
    if (notifications.on === false) return
    const sound = notifications.sound !== false
    try {
      if (calendarOn()) {
        for (const occurrence of calendars.due(since, now)) onReminder?.(occurrence, { sound })
        for (const { occurrence } of snoozedReminders.filter((s) => s.at <= now)) onReminder?.(occurrence, { sound })
        snoozedReminders = snoozedReminders.filter((s) => s.at > now)
      }
    } catch (error) {
      log.warn('calendars: could not look for reminders', { error })
    }
    // Tasks remind at their time, and each morning, at nine unless set otherwise or turned off, say what is due today.
    if (!tasksOn()) return
    try {
      for (const task of tasks.due(since, now)) onTaskReminder?.(task, { sound })
      const morning = notifications.tasksAt === undefined ? '09:00' : notifications.tasksAt
      if (morning && onTasksDue && tasks.morningDue(morning, new Date(now))) {
        const today = tasks.dueToday(new Date(now))
        if (today.length) onTasksDue(today, { sound })
      }
    } catch (error) {
      log.warn('tasks: could not look for reminders', { error })
    }
  }, 20_000)
  reminders.unref?.()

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
  async function showCalendars(account, url, { quietly = false } = {}) {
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
  async function showTasks(account, { quietly = false } = {}) {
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
  async function readContacts(account) {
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
  const tried = new Set()
  const showWhatIsAllowed = (account) => {
    if (bookingPages || tried.has(account.id)) return
    tried.add(account.id)
    const leaveBe = (field, none) => (error) => {
      const now = listAccounts().find((a) => a.id === account.id)
      if (account.kind === 'password' && now?.[field] === undefined) saveAccount({ ...now, [field]: none })
      log.info(`${field}: not shown on its own`, { account: account.id, error })
    }
    if (account.calendar === undefined && calendarOn()) showCalendars(account, undefined, { quietly: true }).catch(leaveBe('calendar', null))
    if (account.tasks === undefined && account.kind !== 'password' && tasksOn()) showTasks(account, { quietly: true }).catch(leaveBe('tasks', false))
    if (account.contacts === undefined && account.kind === 'password' && settings().people !== false) readContacts(account).catch(leaveBe('contacts', null))
  }

  // Every account keeps a connection idling in its inbox, which reports mail as it arrives, and every change there to the copy.
  // Mail for muted conversations goes straight to Done, both as it arrives and, once per account, what came while Dispatch was not running.
  const swept = new Set()
  const synced = new Set()
  const watchAll = () =>
    listAccounts().forEach((account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everything(account))
      showWhatIsAllowed(account)
      const changed = (account) => sync.soon(account, 'INBOX', { heard: true })
      mail.watch(account, async (account, arrived, { uidvalidity, late } = {}) => {
        // Linked to a Dispatch server, the server moves what is muted or filtered; here it only goes unannounced, and the
        // filters count as having run on it, so that unlinking doesn't run them again on what was put back in the inbox.
        if (link.linked()) {
          if (uidvalidity) rules.ran(account, uidvalidity, arrived)
          const staying = arrived.filter((m) => !mute.isMuted(account, m) && !rules.movesOut(account, m))
          announce(account, staying, { late })
          return staying
        }
        const unmuted = await mute.muffle(account, arrived).catch((error) => (log.warn('mute: could not move muted mail to Done', { account: account.id, error }), arrived))
        // Filters Dispatch runs itself, for hosts that keep none, before anything notifies.
        const messages = await rules.apply(account, unmuted).catch((error) => (log.warn('rules: could not run filters on new mail', { account: account.id, error }), unmuted))
        if (uidvalidity) rules.ran(account, uidvalidity, arrived)
        announce(account, messages, { late })
        // Mail that all went to Done or a folder is no news, but a list that loaded while it was still in the inbox has it yet.
        if (!messages.length && arrived.length) broadcast({ type: 'mail', accountId: account.id })
        // What stays in the inbox, which the watcher keeps in the copy.
        return messages
      }, changed)
      if (swept.has(account.id) || link.linked()) return
      swept.add(account.id)
      mute
        .sweep(account)
        .then((count) => count && (log.info('mute: moved muted mail to Done', { account: account.id, count }), broadcast({ type: 'mail', accountId: account.id }), unreadCounts()))
        .catch((error) => (log.warn('mute: could not look for muted mail', { account: account.id, error }), swept.delete(account.id)))
      rules
        .sweep(account)
        .then((count) => count && (broadcast({ type: 'mail', accountId: account.id }), unreadCounts()))
        .catch((error) => log.warn('rules: could not run filters on mail that came while Dispatch was closed', { account: account.id, error }))
    })

  // New mail in an inbox, once muted and filtered mail has left it: the window hears of it, and notifications tell it.
  // Mail that came while the connection was down (`late`) is told of only if it is recent: after a night asleep, it is not news.
  function announce(account, messages, { late = false } = {}) {
    unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (!messages.length) return
    broadcast({ type: 'mail', accountId: account.id })
    calendarNews(account.id)
    // Mail that arrived read, as when read on another device, is no news.
    const news = messages.filter((m) => !m.seen && (!late || Date.now() - Date.parse(m.date) < LATE_NEWS))
    const notified = toNotify(settings(), account, news, writtenTo, identities.addressesOf(account))
    if (notified.messages.length && onNewMail) {
      onNewMail(account, notified.messages.map((m) => ({ ...m, preview: previewOf(settings(), m), vip: isVip(settings(), m.from?.address) })), { sound: notified.sound })
      notifiedMail.add(account.id, notified.messages)
    }
    schedule.answered(account, messages)
  }
  watchAll()

  // A notification of mail goes once its message is read, or has left the inbox: those `items` name, as they are read or
  // moved here, and those the copy has read, or has not had for a while, as when another app read or moved them.
  function withdrawRead(items = []) {
    if (!onRead) return
    const done = (n) => cache.isOpen() && (cache.seen(n.accountId, 'INBOX', n.uid) ?? Date.now() - n.at > 120_000)
    for (const n of notifiedMail.withdraw({ items, done })) onRead(n.accountId, n.uid)
  }

  // Drafts kept on this Mac that Drafts could not take, or that were open when Dispatch quit, go to Drafts once they can.
  kept.start(saveDraft, (saved) => {
    broadcast({ type: 'kept' })
    const name = saved.draft.subject ? t('“{subject}”', { subject: saved.draft.subject }) : t('A message without a subject')
    // Left open as Dispatch quit, it was being written: what was sent in Undo's seconds is the schedule's, and goes.
    tell({ type: 'notice', text: saved.quit ? t('{name}, still open when Dispatch quit, is in Drafts, not sent.', { name }) : t('{name} is in Drafts now.', { name }) })
  })

  // Linked to a Dispatch server, what it can run waits here until it is handed over (link.js).
  schedule.start(
    (event) => {
      broadcast(event)
      if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
      if (event.alert) onAlert?.(event.text)
      if (event.type === 'scheduled') link.soon()
    },
    { leave: (job) => link.linked() && link.handable(job), send: (draft) => sendNow(draft) },
  )
  // What the server says, mail it sent or couldn't, is told here as if this Mac had done it. A booking made or cancelled
  // there is in the calendar at once.
  link.start((event) => {
    broadcast(event)
    if (event.alert) onAlert?.(event.text)
    if (event.booking && calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
  })

  // Booking time with the user, on a server of their own (booking.js): what it reads and writes of the calendars.
  booking.start({
    // Settings → Booking's Busy in keeps only what differs from this: a calendar shown counts, a hidden one doesn't.
    counting: (busy) =>
      calendars
        .list()
        .filter((c) => busy[c.id] ?? !c.hidden)
        .map((c) => c.id),
    busy: (from, to, ids) =>
      calendars
        .between(from, to, { hidden: true })
        .filter((o) => o.busy && ids.includes(o.calendar))
        .map((o) => ({ start: o.start, end: o.end, allDay: o.allDay })),
    refresh: async (ids) => {
      for (const id of ids) await calendars.fetchNow(id)
      return ids.every(calendars.fetched)
    },
    // Booked once its server has made the event, whose UID the booking keeps; the invitation goes from the queue, which
    // tells the Mac if it couldn't.
    create: async (calendar, draft) => {
      const { uid } = await (await calendars.create(calendar, draftOf(draft))).done
      return { uid }
    },
    occurrence: (calendar, uid) => calendars.occurrenceOf(calendar, uid),
    remove: async (calendar, uid, { untold } = {}) => {
      const occurrence = calendars.occurrenceOf(calendar, uid)
      if (occurrence) await (await calendars.remove(occurrence.id, { untold })).done
    },
    notice: (text) => broadcast({ type: 'notice', text, alert: true, booking: true }),
    // A booking stands whether or not its mail goes; the Mac's news has said so already.
    mailOwner: async (calendar, { subject, text, replyTo }) => {
      const owner = ownerOfCalendar(calendar)
      if (!owner) return
      try {
        await smtp.send(owner, { to: owner.email, subject, text, replyTo })
      } catch (error) {
        log.warn('booking: could not mail the owner', { error })
      }
    },
  })

  // What the user does to mail changes the copy at once and waits in the outbox until its server has done it; see
  // outbox.js. An account that answers again sends what waited for it too.
  outbox.start((event) => {
    // A folder renamed or deleted, now on the server too: filters there follow it, which they could not offline.
    if (event.type === 'folders' && event.moved) {
      Promise.resolve()
        .then(() => mailbox.foldersChanged(getAccount(event.accountId), event.moved))
        .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
      return
    }
    // What the server refused: the folders it named as the server has them, and its folder list.
    if (event.type === 'refused') {
      const account = listAccounts().find((a) => a.id === event.accountId)
      if (!account) return
      if (event.relist) mail.folders(account).then(() => broadcast({ type: 'folders', accountId: account.id }), () => {})
      for (const path of event.folders) sync.soon(account, path, { heard: true })
      return
    }
    broadcast(event)
    if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (event.alert) onAlert?.(event.text)
  })
  // An account back may take what waited for it: what was scheduled, and blocks.
  reach.onChange((accountId, up) => up && (schedule.resume(accountId), peopleWriting.resume()))

  // Requests must name this machine as host, so a web page elsewhere cannot reach the API through DNS rebinding.
  // A server of its own (standalone.js) answers to its own name, behind the token.
  app.use((req, res, next) => (anyHost || /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') ? next() : res.status(403).end()))
  // A public source offer also reaches users of a server's booking pages, without exposing its API or mail.
  app.get('/source', (req, res) => {
    const target = process.env.DISPATCH_SOURCE_URL ?? 'https://github.com/fynsta/dispatch'
    res.redirect(/^https?:\/\//i.test(target) ? target : 'https://github.com/fynsta/dispatch')
  })

  // The booking pages (booking.js, bookpage.js), the only ones without the token, on a server of its own alone: people
  // outside see the free times of a link that is open, book one, and cancel what they booked. Nothing else.
  if (bookingPages) {
    // Behind a reverse proxy at `trustProxy` (addresses, subnets or Express's names for them), who asks is who the proxy
    // says; the limits go by that. Without one, X-Forwarded-For is anyone's to write, so who asks is who connects.
    if (trustProxy) app.set('trust proxy', trustProxy)
    const lang = (req) => languageOf(req.get('accept-language'))
    const form = express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 20 })
    app.use('/book', (req, res, next) => {
      res.set({
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-robots-tag': 'noindex',
        'x-dispatch': 'booking',
      })
      if (booking.allowed(req.ip)) return next()
      res.status(429).type('text').send(lang(req) === 'de' ? 'Versuche es später noch einmal.' : 'Try again later.')
    })
    app.get('/book', (req, res) => res.send(homePage({ lang: lang(req) })))
    app.get('/book/zone.js', (req, res) => res.type('js').send(ZONE_SCRIPT))
    app.get('/book/cancel/:token', (req, res) => {
      const found = booking.cancelling(req.params.token)
      res.status(found && !found.gone ? 200 : 404).send(cancelPage({ lang: lang(req), token: req.params.token, booking: found }))
    })
    app.post('/book/cancel/:token', form, async (req, res) => {
      try {
        const was = await booking.cancel(req.params.token)
        res.send(was.gone ? cancelPage({ lang: lang(req), booking: was }) : cancelledPage({ lang: lang(req), booking: was }))
      } catch (error) {
        if (!error.refused) log.warn('booking: could not cancel', { error })
        res.status(error.refused ? 404 : 503).send(cancelPage({ lang: lang(req), booking: null }))
      }
    })
    // The free times alone, start and end, as JSON.
    app.get('/book/:link/times', (req, res) => {
      const about = booking.about(req.params.link)
      if (!about) return res.status(404).json({ error: 'This link is closed.' })
      const length = about.lengths.includes(Number(req.query.length)) ? Number(req.query.length) : about.lengths[0]
      res.json({ length, lengths: about.lengths, times: booking.times(req.params.link, length) })
    })
    const showLink = (req, res, { status = 200, error, unreached, form: given, start } = {}) => {
      const id = req.params.link
      const about = booking.about(id)
      if (!about) return res.status(404).send(closedPage({ lang: lang(req) }))
      const asked = given ?? req.query
      const length = about.lengths.includes(Number(asked.length)) ? Number(asked.length) : about.lengths[0]
      const tz = zoneOr(String(asked.tz ?? ''), about.zone)
      const times = booking.times(id, length)
      const day = String(req.query.day ?? '')
      const month = String(req.query.month ?? '')
      res.status(status).send(linkPage({ lang: lang(req), id, about, tz, length, day, month, askZone: !asked.tz, start: start ?? (req.query.start ? String(req.query.start) : null), times, error, unreached, form: given }))
    }
    app.get('/book/:link', (req, res) => showLink(req, res))
    app.post('/book/:link', form, async (req, res) => {
      // Only a form is read: any other kind of body leaves none, which is a form with nothing in it.
      const body = req.body ?? {}
      const given = { ...body, guests: [].concat(body.guests ?? []).filter(Boolean) }
      // Asked first, as a link for one message closes once booked.
      const about = booking.about(req.params.link)
      try {
        const made = await booking.book(req.params.link, given)
        res.send(bookedPage({ lang: lang(req), tz: zoneOr(String(given.tz ?? ''), about?.zone ?? 'UTC'), name: about?.name, ...made }))
      } catch (error) {
        if (error.refused === 'closed') return res.status(410).send(closedPage({ lang: lang(req) }))
        if (error.refused === 'form') return showLink(req, res, { status: 400, error: 'form', form: given, start: given.start })
        if (error.refused === 'address') return showLink(req, res, { status: 400, error: 'address', unreached: error.address, form: given, start: given.start })
        if (error.refused === 'taken') return showLink(req, res, { status: 409, error: 'taken', form: { tz: given.tz, length: given.length } })
        if (!error.refused) log.warn('booking: could not book', { error })
        showLink(req, res, { status: 503, error: 'later', form: { tz: given.tz, length: given.length } })
      }
    })
  }

  app.get('/oauth/callback', async (req, res) => {
    try {
      const { next } = await finishSignIn(req.query)
      if (next) return res.redirect(next)
      // Signing in again may allow what the last sign-in didn't, such as reading contacts for their pictures.
      const signIn = signInStatus(req.query.state)
      pictures.forget(signIn.accountId)
      identities.forget(signIn.accountId)
      tried.delete(signIn.accountId)
      forgetGroupAddresses()
      mailbox.forget(signIn.accountId)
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
      res.status(400).send(notice({ title: t('Not signed in'), text: e.message, failed: true }))
    }
  })

  // Mail dragged out of the window to the Finder is fetched by the browser, which says no token; it goes with a key of its
  // own, which only reads messages as files, as macOS may keep where a file came from.
  // Secrets are compared as digests in constant time, so how long a wrong one takes says nothing of how much of it was
  // right: a server of its own is reached over the network.
  const digest = (text) => createHash('sha256').update(String(text)).digest()
  const matching = (secret) => {
    const expected = digest(secret)
    return (given) => typeof given === 'string' && timingSafeEqual(digest(given), expected)
  }
  const isToken = matching(token)
  const filesKey = randomBytes(24).toString('base64url')
  const isFilesKey = matching(filesKey)
  const asFile = (req) => req.method === 'GET' && ['/eml', '/mbox'].includes(req.path) && isFilesKey(req.query.key)
  // Dispatch's actions in Shortcuts go with a key of their own, which only reads, under /api/shortcuts/ (shortcuts.js).
  const shortcutsKey = randomBytes(24).toString('base64url')
  const isShortcutsKey = matching(shortcutsKey)
  const fromShortcuts = (req) => req.method === 'GET' && req.path.startsWith('/shortcuts/') && isShortcutsKey(req.get('x-dispatch-shortcuts'))
  app.use('/api', (req, res, next) =>
    isToken(req.get('x-dispatch-token') ?? req.query.token) || asFile(req) || fromShortcuts(req) ? next() : res.status(401).json({ error: t('Not authorised.') }),
  )
  // A draft comes with its files in base64: 200 MB of JSON is 150 MB of them, as much as any server takes, so the server
  // says so rather than this. Only the routes that carry drafts, templates or a task's files take that much.
  const withFiles = /^\/(drafts|send|schedule|kept|templates|cloud\/upload|link\/jobs|tasks\/[^/]+\/files)$/
  const smallJson = express.json({ limit: '1mb' })
  const bigJson = express.json({ limit: '200mb' })
  app.use('/api', (req, res, next) => (withFiles.test(req.path) ? bigJson : smallJson)(req, res, next))
  // Linked to a Dispatch server, whatever changes here may change what it was handed: it goes once the change is made.
  // Messages chosen to save as mbox change nothing.
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && !req.path.startsWith('/link') && !req.path.startsWith('/server') && req.path !== '/mbox') res.on('finish', link.soon)
    next()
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

  /**
   * Removes an account (see COPY-FIRST.md): at once it is out of the settings, and what waits for it, its calendars,
   * tasks and address books go; behind, its connections and sync stop, and then its mail goes from this Mac with it.
   * Returns a promise of that. Its shared mailboxes open through it, and go with it.
   */
  function forgetAccount(id) {
    const shared = sharedOf(id).map((s) => forgetAccount(s.id))
    removeAccount(id)
    outbox.forget(id)
    calendars.forget(id)
    tasks.forget(id)
    addressBooks.removeFor(id)
    pictures.forget(id)
    identities.forget(id)
    forgetGroupAddresses()
    mailbox.forget(id)
    log.info('accounts: removed', { account: id })
    return (async () => {
      await Promise.all(shared)
      await mail.forget(id)
      await sync.stop(id)
      synced.delete(id)
      swept.delete(id)
      // A sync under way would put back what went while it ran.
      cache.forget(id)
      spotlight.soon(0)
    })()
  }

  // Moves messages to the folder with a role ('archive', 'trash', 'spam', 'inbox') or to { path }, and returns how to undo it.
  async function move(items, to) {
    to = typeof to === 'string' ? { role: to } : to
    const moves = await byFolder(items, async (source, folder, items) => {
      const moved = await source.move(folder, items, to)
      schedule.forget(source.id, folder, items)
      link.forget(source.id, folder, items)
      return moved
    })
    if (to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX') mute.forget(items)
    else withdrawRead(items)
    return moves.filter(Boolean)
  }

  const ownerOfCalendar = (id) => listAccounts().find((a) => a.id === calendars.list().find((c) => c.id === id)?.source) ?? null

  /**
   * Mails what a calendar leaves to Dispatch (see calendars.js): invitations to an event, that it is called off, or an
   * answer, from the account the calendar is in, as iMIP has it.
   */
  async function mailGuests(account, mail = []) {
    if (!account) return
    const words = { REQUEST: 'Invitation', CANCEL: 'Cancelled' }
    for (const { method, ics, to, summary, from } of mail) {
      const people = to.map((p) => (p.name ? `"${p.name.replace(/"/g, "'")}" <${p.address}>` : p.address))
      const answered = method === 'REPLY' && ics.match(/PARTSTAT=([A-Z-]+)/)?.[1]
      const word = answered ? ANSWER_WORDS[answered.toLowerCase()] : words[method]
      const name = account.name || account.email
      const unsaved = await smtp.send(account, {
        to: people.join(', '),
        subject: `${word}: ${summary || 'Event'}`,
        text: method === 'REQUEST' ? `${name} invites you to ${summary || 'an event'}.` : method === 'CANCEL' ? `${name} has called off ${summary || 'an event'}.` : `${name} has ${word.toLowerCase()} this invitation.`,
        icalEvent: { method, content: ics },
        ...(from && { from }),
      })
      if (unsaved?.refused) log.warn('calendars: mailed guests, but the server refused some', { account: account.id, refused: unsaved.refused.length, error: unsaved })
      else if (unsaved) log.warn('calendars: mailed guests, but could not save to Sent', { account: account.id, error: unsaved })
      log.info('calendars: mailed guests', { account: account.id, method, guests: to.length })
    }
  }

  // A page to print, or to save as a PDF, as print.ts in the UI makes it.
  const page = (body) => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]

  // What the route files share of this closure (routes/).
  const ctx = { broadcast, calendarOn, desktop, fetchCalendars, fetchFeeds, fetchReputation, fetchTasks, filesKey, forgetAccount, held, host, listening: () => listeningPort, move, openExternal, page, remindersShown, sendNow, showCalendars, showTasks, speak, synced, tasksOn, tell, tried, unreadCounts, watchAll, withSplitMail, withTaskMail, withdrawRead }
  accountsRoutes(app, ctx)
  trustRoutes(app, ctx)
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
  app.use((req, res, next) => (res.set('Content-Security-Policy', policy), next()))
  if (staticDir) app.use(express.static(staticDir))

  app.use((error, req, res, next) => {
    // The path alone: the query has the token, and what was searched for.
    log.warn(`${req.method} ${req.path} failed`, { error })
    // `access`: the provider has not allowed `permission` (see oauth.js), as for an account added before Dispatch asked for
    // it, or one whose owner or admin left it out; signing in again may allow it.
    // A connection refused on every address a host has comes without a message of its own.
    const message = error.message || (reach.unreachable(error) ? t('The server can’t be reached.') : t('Something went wrong.'))
    // An error that carries its own `status` (a refusal thrown with one, or the body parser's) answers with it.
    const status = error.access ? 403 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500
    res.status(status).json({ error: message, ...(error.access && { access: error.access, permission: error.permission }) })
  })

  const listener = app.listen(port, host)
  await once(listener, 'listening')
  listeningPort = listener.address().port
  /** What a task's notification does: 'done' marks it done, 'tomorrow' moves it, and its reminder, a day on. */
  async function taskAction(id, action) {
    const task = tasks.task(id)
    if (!task) return
    // A reminder keeps its time on the clock across a change to or from summer time, as a day of the calendar, not 24 hours.
    const nextDay = (at) => {
      const day = new Date(at)
      day.setDate(day.getDate() + 1)
      return day.toISOString()
    }
    const later = (at) => at && (at.length === 10 ? new Date(Date.parse(`${at}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : nextDay(at))
    const today = new Date().toLocaleDateString('sv')
    if (action === 'done') await tasks.change(id, { done: true })
    else await tasks.change(id, { due: !task.due || task.due.slice(0, 10) < today ? new Date(nextDay(Date.now())).toLocaleDateString('sv') : later(task.due), ...(task.remind && { remind: later(task.remind) }) })
    broadcast({ type: 'tasks' })
  }

  /** Sends a message at once, as /api/send does; without its server, it waits with what is sent later. */
  async function sendNow({ accountId, saved, remind, kept: keptAs, ...draft }) {
    const account = getAccount(accountId)
    // Once sent, or kept to send, the draft it was saved as goes, even when its copy is missing from Sent, and so does
    // what this Mac kept of it.
    const discard = async () => {
      kept.forget(keptAs)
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
    let unsaved
    try {
      unsaved = await smtp.send(account, { ...draft, messageId })
    } catch (error) {
      // One the server may have had all the same, as when the connection broke while it went, is not sent again.
      if (schedule.mayHaveGone(error)) throw new Error(t('It may or may not have been sent: the connection broke while it was ({error}). Look in Sent before sending it again.', { error: error.message }), { cause: error })
      if (reach.unreachable(error)) return later()
      throw error
    }
    if (remind) schedule.remind(account, { messageId, subject: draft.subject, to: draft.to }, remind)
    if (draft.inReplyTo) {
      await outbox.markOriginal(account, draft.inReplyTo)
      // Its copy in Sent, or Gmail's All Mail, comes into the copy on this Mac before the answer, so the conversation counts it.
      await mail
        .folderFor(account, account.kind === 'google' ? 'all' : 'sent')
        .then((path) => path && sync.soon(account, path))
        .catch(() => {})
    }
    if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
    await discard()
    // The copy takes its copy in Sent, All Mail on Gmail, soon, for the conversation open in the app to show it.
    mail
      .folderFor(account, account.kind === 'google' ? 'all' : 'sent')
      .then((path) => path && sync.soon(account, path))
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
  async function mailAction(item, action) {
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
    stalls.stop()
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), mail.closeAll()])
  }
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, move, mailAction, snoozeReminder, taskAction, close, holding: schedule.holding }
}

/** How recent mail that came while the inbox was not watched must be to be told of: ten minutes. */
const LATE_NEWS = 10 * 60_000

/**
 * What of what this sign-in asked for the provider left out, as the account's settings name it; those only an admin may
 * allow aren't news. Signing in again asks for what it names; a new account for those signing in asks for, which leaves
 * out some, such as Microsoft's calendars.
 */
async function leftOut({ accountId, again, asked }) {
  try {
    const account = getAccount(accountId)
    const wanted = new Set(again ? asked : PERMISSIONS[account.kind].filter((p) => p.atSignIn).map((p) => p.id))
    return (await permissions(account)).filter((p) => !p.granted && !p.admin && wanted.has(p.id)).map((p) => p.what)
  } catch {
    return []
  }
}
