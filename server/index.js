import express from 'express'
import { simpleParser } from 'mailparser'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { basename } from 'node:path'
import { getAccount, jobs, listAccounts, saveCalendarChoices, pgpInfo, pgpIdentity, removeAccount, removePgp, removeSmime, saveAccount, saveAnswer, saveLocalRules, saveReceipt, saveMuted, saveOauthClients, savePgp, saveSmime, setPgpSigning, setSecret, setSmimeSigning, settings, smimeInfo, updateAccount, updateSettings } from './accounts/accounts.js'
import * as ai from './ai/ai.js'
import { FOLLOWS, MORE, MORE_EVENTS, answering, contextOf, eventsFound, followUps, following, found, querying, queriesIn, refining } from './ai/ask.js'
import { understood } from './ai/said.js'
import * as cache from './mail/cache.js'
import * as addressBooks from './contacts/addressbooks.js'
import * as caldav from './calendar/caldav.js'
import * as booking from './calendar/booking.js'
import { bookedPage, cancelledPage, cancelPage, closedPage, homePage, languageOf, linkPage, ZONE_SCRIPT, zoneOr } from './calendar/bookpage.js'
import { block, unblock } from './mail/block.js'
import * as calendars from './calendar/calendars.js'
import * as gcal from './calendar/gcal.js'
import * as gtasks from './tasks/gtasks.js'
import * as mscal from './calendar/mscal.js'
import * as mstodo from './tasks/mstodo.js'
import { discover, loginError } from './accounts/discover.js'
import * as feeds from './feeds/feeds.js'
import { quoteOf } from './mail/format.js'
import * as identities from './accounts/identities.js'
import * as kept from './mail/kept.js'
import { draftOf } from './calendar/events.js'
import { ANSWER_WORDS, inviteText, readInvite, replyTo } from './calendar/invite.js'
import { encryptionTo, lookUpKeys } from './trust/keys.js'
import * as link from './link.js'
import * as log from './log.js'
import * as mail from './mail/mail.js'
import * as mailbox from './mail/mailbox.js'
import { fileName, mboxEntry, messagesIn } from './mail/mailfiles.js'
import * as mute from './mail/mute.js'
import { notice } from './accounts/notice.js'
import { badgeOf, isVip, previewOf, snoozeUntil, toNotify } from './notifications.js'
import * as notifiedMail from './notified.js'
import * as outbox from './mail/outbox.js'
import { finishSignIn, PERMISSIONS, permissions, signInStatus, startSignIn } from './accounts/oauth.js'
import { upload } from './mail/cloudfiles.js'
import { closedTo, documentName } from './mail/doclinks.js'
import { contactsOf, personOf, suggestionsOf } from './contacts/person.js'
import { changeGroup, contactGroups, forgetGroupAddresses, groupAddresses, groupMembers, mailChanged, newGroup } from './contacts/groups.js'
import { addShared, onAccountsChanged, sharedOf } from './accounts/shared.js'
import * as pictures from './contacts/pictures.js'
import { withGroups, withTasks } from './mail/query.js'
import * as reach from './mail/reach.js'
import { reputation } from './trust/reputation.js'
import * as rules from './mail/rules.js'
import { saveContact } from './contacts/save-contact.js'
import { saveFiles } from './mail/save-files.js'
import * as schedule from './mail/schedule.js'
import * as smtp from './mail/send.js'
import * as pgp from './trust/pgp.js'
import * as keychain from './trust/keychain.js'
import { chainFrom, describe as describeCertificate, keychainProblem, readIdentity } from './trust/smime.js'
import { accountNamed, accountsOf as shortcutsAccountsOf, found as shortcutsFound } from './shortcuts.js'
import { all as allSources, attachmentName, calledOff, FEEDS, feedsOn, filesOf, invitationOf, inviteOf, listedFiles, ownAddresses, restOf, sourceOf } from './mail/sources.js'
import { askedBy, receiptFor } from './mail/receipts.js'
import { inboxOf, noisyOf, splitsOf } from './mail/splits.js'
import * as spotlight from './spotlight.js'
import { activityOf, webpageOf } from './handoff.js'
import * as sync from './mail/sync.js'
import * as tasks from './tasks/tasks.js'
import * as appleReminders from './tasks/reminders.js'
import * as templates from './mail/templates.js'
import { exportSettings, importSettings, PORTABLE } from './settings-file.js'
import { unsubscribe } from './mail/unsubscribe.js'
import { keyOf, suggestingTasks, summarizing, tasksIn, textOf } from './ai/summary.js'
import { TRANSLATE_LIMIT, translating } from './ai/translate.js'
import * as voice from './voice/voice.js'
import * as whisper from './voice/whisper.js'
import { writing } from './ai/write.js'
import { language, setLanguage, t } from './words.js'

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
 */
export async function startServer({ host = '127.0.0.1', anyHost = false, booking: bookingPages = false, trustProxy, port, token = randomBytes(24).toString('base64url'), staticDir, openExternal, onBadge, onNewMail, onRead, onReminder, onTaskReminder, onTasksDue, onAlert, desktop, keepLog, keepCache }) {
  // An empty token would be what a request with none says, so it is no token.
  if (typeof token !== 'string' || !token.trim()) throw new Error(t('The server needs a token that is not empty.'))
  const app = express()
  let listeningPort
  if (keepLog) log.openLog()
  if (keepCache) cache.open()
  // Later lines name accounts by ID; these say which servers each one is.
  listAccounts().forEach((account) => log.info('account', servers(account)))
  desktop?.theme?.(settings().appearance?.theme)
  desktop?.keys?.(settings().keys)
  // What the server says itself, sign-in errors and notices, in the language Settings → General picks. The app tells it the
  // system's languages for 'system' too, and speaks it in the menu and notifications; without it, the server speaks English.
  const speak = (chosen) => (setLanguage(chosen), desktop?.language?.(chosen))
  speak(settings().language)

  // The UI listens to /api/events for news from the server: { type: 'mail', accountId } when mail arrives or wakes,
  // { type: 'scheduled' } when what is snoozed or waits to be sent changes, { type: 'calendar' } when events change,
  // { type: 'tasks' } when tasks do, and
  // { type: 'notice', text } to show. A draft's own window listens apart, for { type: 'close' } when it is asked to close.
  // The app's main windows each listen by the ID it gave them (`main`), and hear what is broadcast as well.
  const listeners = new Set()
  const windowListeners = new Map()
  const mains = new Map()
  const write = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`)
  const toWindow = (id, event) => windowListeners.get(id) && write(windowListeners.get(id), event)
  const broadcast = (event) => listeners.forEach((res) => write(res, event))
  // What the caller tells the UI, such as a mail link to write to, goes to one main window: the one `to` names, or else
  // the one open longest. It waits for a window that is still loading, or about to open. Without main windows, as in a
  // browser, every page hears it.
  const held = []
  const heldFor = new Map()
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
    if (tasksOn()) tasks.start(() => broadcast({ type: 'tasks' }))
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
      written.at = 0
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
    // The event is made whatever becomes of its invitation, which the Mac hears of if it couldn't go.
    create: async (calendar, draft) => {
      const { mail, uid } = await calendars.create(calendar, draftOf(draft))
      try {
        await mailGuests(ownerOfCalendar(calendar), mail)
      } catch (error) {
        log.warn('booking: could not send the invitation', { error })
        broadcast({ type: 'notice', text: t('The invitation to “{event}” could not be sent: {error}', { event: draft.summary, error: error.message }), alert: true })
      }
      broadcast({ type: 'calendar' })
      return { uid }
    },
    occurrence: (calendar, uid) => calendars.occurrenceOf(calendar, uid),
    remove: async (calendar, uid, { untold } = {}) => {
      const occurrence = calendars.occurrenceOf(calendar, uid)
      if (!occurrence) return
      const owner = ownerOfCalendar(calendar)
      const { mail } = await calendars.remove(occurrence.id, { untold })
      await mailGuests(owner, mail)
      broadcast({ type: 'calendar' })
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

  // What the user does to mail while its server cannot be reached waits in the outbox until it can; see outbox.js.
  // An account that answers again sends what waited for it too.
  outbox.start((event) => {
    // A folder renamed or deleted offline, now on the server too: filters there follow it, which they could not before.
    if (event.type === 'folders') {
      Promise.resolve()
        .then(() => mailbox.foldersChanged(getAccount(event.accountId), event.moved))
        .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
      return
    }
    broadcast(event)
    if (event.type === 'mail') unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (event.alert) onAlert?.(event.text)
  })
  reach.onChange((accountId, up) => up && schedule.resume(accountId))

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
  // says so rather than this.
  app.use(express.json({ limit: '200mb' }))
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

  // The UI asks for the accounts after every change to them, which is when a new one starts being watched.
  app.get('/api/accounts', (req, res) => {
    watchAll()
    res.json(listAccounts().map(shown))
  })

  // The names and addresses each account can send from, by account ID; see identities.js.
  app.get('/api/identities', async (req, res) => {
    const accounts = listAccounts()
    res.json(Object.fromEntries(await Promise.all(accounts.map(async (account) => [account.id, await identities.identities(account)]))))
  })

  app.post('/api/discover', async (req, res) => {
    if (typeof req.body.email !== 'string') throw misfit()
    res.json(await discover(req.body.email))
  })

  app.post('/api/accounts', async (req, res) => {
    if (typeof req.body.email !== 'string') throw misfit()
    // An address added again is the account it was; an ID of the request's would make it another's.
    const { password, id: _, ...fields } = req.body
    const account = { ...fields, kind: 'password', email: fields.email.trim().toLowerCase() }
    // What refused it is said in words, and whether the server settings are what to check.
    const check = (which, verify) => verify(account, password).catch((error) => {
      log.warn('accounts: could not sign in', { ...servers(account), which, error })
      throw loginError(error, account, which)
    })
    try {
      await check('imap', mail.verify)
      await check('smtp', smtp.verify)
    } catch (error) {
      return res.status(400).json({ error: error.message, servers: error.servers })
    }
    const saved = saveAccount(account)
    setSecret(saved.id, password)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    mailbox.forget(saved.id)
    synced.delete(saved.id)
    log.info('accounts: added', servers(saved))
    res.json(saved)
  })

  // Its label, color and the name recipients see; the rest changes only by adding the address again.
  app.patch('/api/accounts/:id', (req, res) => {
    const account = updateAccount(req.params.id, req.body)
    log.info('accounts: changed', { account: account.id })
    res.json(shown(account))
  })

  // A shared mailbox's account changes by itself when sending from it is refused, or works again: the UI asks again.
  onAccountsChanged(() => broadcast({ type: 'accounts' }))

  // A Microsoft shared mailbox, added through this account as an account of its own; see shared.js.
  app.post('/api/accounts/:id/shared', async (req, res) => {
    const saved = await addShared(req.params.id, req.body.email, req.body.name)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    synced.delete(saved.id)
    res.json(shown(saved))
  })

  // What Google or Microsoft allows the account besides its mail.
  app.get('/api/accounts/:id/permissions', async (req, res) => res.json(await permissions(getAccount(req.params.id))))

  // The account's S/MIME certificate, which signs its mail and opens mail encrypted to it: added from a .p12 file and
  // its password, signing new mail or not by default, and removed.
  app.get('/api/accounts/:id/largest', async (req, res) => res.json({ largest: await smtp.largest(getAccount(req.params.id)) }))
  app.get('/api/accounts/:id/smime', (req, res) => res.json(smimeInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/smime', async (req, res) => {
    const account = getAccount(req.params.id)
    const identity = req.body.keychain ? await keychainIdentity(String(req.body.keychain)) : readIdentity(Buffer.from(req.body.file ?? '', 'base64'), req.body.password ?? '')
    if (!identity.addresses.length) return res.status(400).json({ error: t('This certificate isn’t for an email address, so it can’t sign mail.') })
    log.info('smime: added', { account: account.id, expires: identity.expires })
    res.json(saveSmime(account.id, identity))
  })
  // The identities in the macOS Keychain that can sign and open mail, which an account may use in place of a .p12 file:
  // the certificate stays with its key there. `here` is whether the Keychain can be asked at all.
  app.get('/api/keychain/identities', async (req, res) => {
    if (!keychain.available()) return res.json({ here: false, identities: [] })
    const found = await keychain.identities()
    res.json({
      here: true,
      identities: found.flatMap((der) => (keychainProblem(der) ? [] : [{ id: createHash('sha256').update(der).digest('hex'), ...describeCertificate(der) }])),
    })
  })
  app.patch('/api/accounts/:id/smime', (req, res) => res.json(setSmimeSigning(getAccount(req.params.id).id, req.body.sign)))
  // The account's PGP key, which signs its mail and opens mail encrypted to it: made here for its address, or brought
  // from another app with its passphrase; signing new mail or not by default; its public key, to give people; removed.
  app.get('/api/accounts/:id/pgp', (req, res) => res.json(pgpInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/pgp', async (req, res) => {
    const account = getAccount(req.params.id)
    const key = req.body.generate ? await pgp.generate({ name: account.name, address: account.email }) : await pgp.readIdentity(String(req.body.key ?? ''), req.body.passphrase)
    if (!key.addresses.length) return res.status(400).json({ error: t('This key isn’t for an email address, so it can’t sign mail.') })
    log.info('pgp: added', { account: account.id, generated: Boolean(req.body.generate) })
    res.json(savePgp(account.id, key))
  })
  app.patch('/api/accounts/:id/pgp', (req, res) => res.json(setPgpSigning(getAccount(req.params.id).id, req.body.sign)))
  app.get('/api/accounts/:id/pgp/public', (req, res) => res.json({ key: pgpIdentity(getAccount(req.params.id).id)?.publicKey ?? null }))
  app.delete('/api/accounts/:id/pgp', (req, res) => {
    removePgp(getAccount(req.params.id).id)
    log.info('pgp: removed', { account: req.params.id })
    res.json({})
  })

  // Whether mail from the account to `addresses` can be encrypted, which the composer says before sending: how, who it
  // can't be for, and why.
  app.get('/api/encryption', async (req, res) => {
    const account = getAccount(String(req.query.account))
    const own = { smime: Boolean(smimeInfo(account.id)), pgp: Boolean(pgpInfo(account.id)) }
    const { method, missing, problem } = await encryptionTo(String(req.query.addresses ?? '').split(',').filter(Boolean), own)
    res.json({ method, missing, problem })
  })

  // The name of the shared document a link pasted into the composer is to, as the message's account, or another, sees it.
  app.get('/api/links/name', async (req, res) => {
    const first = String(req.query.account ?? '')
    const accounts = listAccounts()
    res.json({ name: await documentName(String(req.query.url ?? ''), [...accounts.filter((a) => a.id === first), ...accounts.filter((a) => a.id !== first)]) })
  })

  // The documents linked to in a message that some of its recipients may not open, as its account, or another, sees them.
  app.post('/api/links/access', async (req, res) => {
    const first = String(req.body.account ?? '')
    const accounts = listAccounts()
    const links = (req.body.links ?? []).map(String)
    const recipients = (req.body.recipients ?? []).map(String)
    res.json({ closed: await closedTo(links, recipients, [...accounts.filter((a) => a.id === first), ...accounts.filter((a) => a.id !== first)]) })
  })

  // A file too large to send, put in the account's Drive or OneDrive, for a link to it to go in its place.
  app.post('/api/cloud/upload', async (req, res) => {
    const { filename, contentType, content } = req.body
    res.json(await upload(getAccount(String(req.body.account)), { filename: String(filename), contentType: String(contentType || 'application/octet-stream'), content: Buffer.from(String(content), 'base64') }))
  })

  // Looks for the PGP keys of `addresses` in their domains' Web Key Directories and at keys.openpgp.org, as the user asks.
  app.post('/api/keys/lookup', async (req, res) => res.json({ found: await lookUpKeys(req.body.addresses ?? []) }))
  app.delete('/api/accounts/:id/smime', (req, res) => {
    removeSmime(getAccount(req.params.id).id)
    log.info('smime: removed', { account: req.params.id })
    res.json({})
  })

  async function forgetAccount(id) {
    // Its shared mailboxes open through it, and go with it.
    for (const shared of sharedOf(id)) await forgetAccount(shared.id)
    await mail.forget(id)
    await sync.stop(id)
    synced.delete(id)
    swept.delete(id)
    // Its mail goes from this Mac with it.
    cache.forget(id)
    pictures.forget(id)
    identities.forget(id)
    forgetGroupAddresses()
    mailbox.forget(id)
    calendars.forget(id)
    tasks.forget(id)
    outbox.forget(id)
    addressBooks.removeFor(id)
    removeAccount(id)
    log.info('accounts: removed', { account: id })
    spotlight.soon(0)
  }
  app.delete('/api/accounts/:id', async (req, res) => {
    await forgetAccount(req.params.id)
    res.json({})
  })

  // `ask`: the IDs of permissions an account lacks, to sign in again for; see oauth.js.
  app.post('/api/oauth', (req, res) => {
    if (!Object.hasOwn(PERMISSIONS, req.body.provider)) throw misfit()
    const { state, url } = startSignIn(req.body.provider, req.body.email, listeningPort, req.body.ask)
    openExternal(url)
    res.json({ state, url })
  })

  app.get('/api/oauth/:state', (req, res) => {
    const { status, error, accountId } = signInStatus(req.params.state)
    res.json({ status, error, accountId })
  })

  // The folders of every source: each account's, with the color each has, in Gmail or as set in Dispatch, and the feeds'
  // once one is followed (see sources.js).
  app.get('/api/folders', async (req, res) => {
    res.json(
      await perAccount('folders', allSources(), async (source) => {
        const [folders, colors] = await Promise.all([source.folders(), source.kind === 'mail' ? mailbox.folderColors(source.account) : {}])
        return { accountId: source.id, folders: folders.map((f) => (colors[f.path] ? { ...f, color: colors[f.path] } : f)) }
      }),
    )
  })

  app.post('/api/folders/color', async (req, res) => {
    await mailbox.setFolderColor(getAccount(req.body.accountId), req.body.path, req.body.color ?? null)
    res.json({})
  })

  // Folders of the user's own: made in a folder or at the top, renamed or moved into another, deleted with those in them,
  // now or, offline, once the server answers (see outbox.js). Each answers with the folders' paths; what names folders by
  // path, such as colors and filters, follows.
  app.post('/api/folders', async (req, res) => res.json({ path: await outbox.makeFolder(getAccount(req.body.accountId), req.body.name, req.body.parent) }))

  app.post('/api/folders/rename', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const { path, moved } = await outbox.renameFolder(account, req.body.path, { name: req.body.name, parent: req.body.parent })
    await mailbox.foldersChanged(account, moved)
    res.json({ path, moved })
  })

  // How many folders and messages deleting a folder, or clearing Trash, takes with it, which the UI asks before it does.
  app.get('/api/folders/size', async (req, res) => {
    const account = getAccount(req.query.account)
    const trash = await mail.folderFor(account, 'trash')
    res.json(await mail.folderSize(account, req.query.path, { own: req.query.path !== trash }))
  })

  app.post('/api/folders/delete', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const deleted = await outbox.deleteFolder(account, req.body.path)
    await mailbox.foldersChanged(account, deleted.map((from) => ({ from, to: null })))
    res.json({ deleted })
  })

  // Clear Trash: deletes everything in an account's Trash for good, and nothing in any other folder.
  app.post('/api/folders/empty', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const trash = await mail.folderFor(account, 'trash')
    if (!trash || trash !== req.body.path) throw Object.assign(new Error(t('Only Trash can be cleared.')), { status: 400 })
    // What waits for the account goes first, as other actions wait behind it: a message on its way out of Trash, or
    // brought back by undoing its delete, would otherwise be deleted for good with the rest. While anything still waits,
    // as offline, Trash is not cleared.
    await outbox.ready(account.id).catch(() => {})
    if (outbox.waits(account.id)) return res.status(409).json({ error: t('What you did offline in {account} waits to be done first. Clear Trash once it is.', { account: account.email }) })
    res.json({ deleted: await mail.emptyFolder(account, trash) })
  })

  // The account's auto-reply, kept with its mail (see mailbox.js), or null where its host takes none.
  app.get('/api/autoreply', async (req, res) => res.json(await mailbox.autoReply(getAccount(req.query.account))))

  app.put('/api/autoreply', async (req, res) => {
    const { accountId, ...value } = req.body
    res.json(await mailbox.setAutoReply(getAccount(accountId), value))
  })

  // The account's filters, kept with its mail where its host can, else by Dispatch; each change answers with them all.
  app.get('/api/filters', async (req, res) => res.json(await mailbox.filters(getAccount(req.query.account))))

  app.post('/api/filters', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule)))

  app.put('/api/filters/:id', async (req, res) => res.json(await mailbox.saveFilter(getAccount(req.body.accountId), req.body.rule, req.params.id)))

  app.delete('/api/filters/:id', async (req, res) => res.json(await mailbox.deleteFilter(getAccount(req.query.account), req.params.id)))

  // A view is a source's folder, or with no folder the inbox of one source or of all the accounts. A folder whose copy is
  // complete answers from it, and syncs; its cursor is then `cache:` and how many have loaded. A search answers from the
  // copy too, a page at a time as a folder does, with `deeper` when the server may find more, in mail older than the plain
  // text kept, which `deep` asks it for.
  // Without an account, every account's inbox, or with `role` each account's folder with that role, such as Sent; an
  // account without one is left out. With an account and `role`, that account's folder with the role. Starred, where an
  // account has no folder for it, is its starred mail wherever it is, found as `is:starred` finds it; Snoozed, before the
  // first snooze makes it, is empty.
  app.get('/api/messages', async (req, res) => {
    const { q, deep } = req.query
    // Oldest first, the list starts at a folder's oldest and pages forward in time.
    const oldest = req.query.order === 'oldest'
    const cursor = req.query.cursor ? JSON.parse(req.query.cursor) : null
    const { all, pathOf, splitOf, queryOf } = await viewOf(req.query)
    const sources = all.filter((s) => !cursor || cursor[s.id])
    const results = await perAccount(q ? 'search' : 'messages', sources, async (source) => {
      const asked = queryOf(source)
      if (asked) return { accountId: source.id, next: null, ...(await source.search(pathOf(source), await withTaskMail(asked), Boolean(deep), cursor?.[source.id])) }
      return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), oldest)) }
    })
    const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
    const newest = (a, b) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
    // How many come after this page, where every account could say.
    const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
    // What the user snoozed for themselves alone, in mail others read too, stays out until it wakes; a search finds it.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(oldest ? (a, b) => newest(b, a) : newest),
      cursor: Object.keys(next).length ? next : null,
      ...(lefts.every((n) => typeof n === 'number') && { left: lefts.reduce((a, b) => a + b, 0) }),
      errors: results.filter((r) => r.error),
      ...(results.some((r) => r.deeper) && { deeper: true }),
    })
  })

  // Every message a view or a search has, not a page of it, for acting on all of them: what a search finds in the copy
  // and on the servers both, up to EVERY an account, newest first; `more` where an account has more than that.
  app.get('/api/every', async (req, res) => {
    const { q } = req.query
    const { all, pathOf, splitOf, queryOf } = await viewOf(req.query)
    const results = await perAccount(q ? 'search' : 'messages', all, async (source) => {
      const path = pathOf(source)
      const asked = queryOf(source)
      if (asked) {
        const found = await source.search(path, await withTaskMail(asked), false, null, EVERY)
        const deeper = found.deeper ? (await source.search(path, await withTaskMail(asked), true, null, EVERY)).messages : []
        const messages = [...found.messages, ...deeper.filter((m) => !found.messages.some((f) => f.id === m.id || (m.messageId && f.messageId === m.messageId)))]
        return { messages: messages.slice(0, EVERY), more: messages.length > EVERY || found.messages.length === EVERY }
      }
      const messages = []
      let at
      do {
        const page = await source.page(path, at, splitOf(source), false, EVERY)
        messages.push(...page.messages)
        at = page.next
      } while (at != null && messages.length < EVERY)
      return { messages: messages.slice(0, EVERY), more: at != null }
    })
    const newest = (a, b) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
    // What the user snoozed for themselves alone stays out, as in the list, so that picking all does not take it for everyone.
    const snoozedHere = q ? () => false : schedule.snoozedHere()
    res.json({
      messages: results.flatMap((r) => r.messages ?? []).filter((m) => !snoozedHere(m)).sort(newest),
      ...(results.some((r) => r.more) && { more: true }),
      errors: results.filter((r) => r.error),
    })
  })

  /**
   * The sources a view lists, from `account`, `folder`, `role` and `split` as the UI asks for them, with each one's folder
   * and split. Without an account, every account's inbox, or with `role` each account's folder with that role, such as
   * Sent; an account without one is left out.
   */
  async function viewOf({ account, folder, role, split, q }) {
    // An inbox, one account's or all of them, lists what its splits leave, or with `split` that split's mail (splits.js).
    const inbox = !folder && (!role || role === 'inbox') && !q && account !== FEEDS
    const searches = inbox ? await withSplitMail(settings().searches) : []
    const splitOf = (source) => (inbox ? inboxOf(searches, source.id, split, source.account ? identities.addressesOf(source.account) : []) : null)
    // With an account and `role`, that account's folder with the role.
    const byRole = role && !folder && account !== FEEDS
    const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
    const paths = byRole ? await Promise.all(accounts.map((a) => mail.folderFor(a, role).catch(() => undefined))) : []
    const all = account && !byRole ? [sourceOf(account)] : accounts.map((a) => sourceOf(a.id)).filter((s, i) => !role || paths[i] || role === 'starred')
    const found = (source) => (byRole ? paths[accounts.findIndex((a) => a.id === source.id)] : undefined)
    const pathOf = (source) => folder ?? found(source) ?? 'INBOX'
    // Starred, where an account has no folder for it, is its starred mail wherever it is, found as `is:starred` finds it.
    const queryOf = (source) => (byRole && !found(source) ? [q, 'is:starred'].filter(Boolean).join(' ') : q)
    return { all, pathOf, splitOf, queryOf }
  }

  // With `peek`, the reader fetches a message before it is opened, and marks it read itself when it is.
  app.get('/api/message', async (req, res) => {
    const { account, folder, uid, peek } = req.query
    // Whom the user has written to tells mail that may not be from whom it says; see phishing.js.
    res.json(await sourceOf(account).message(folder, uid, { peek: peek === '1', writtenTo }))
    if (peek !== '1') withdrawRead([{ accountId: account, folder, uid }])
  })

  // The files a message lists, with their content, for a forward of it to carry.
  app.get('/api/attachments', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await mail.message(getAccount(account), folder, uid)
    const files = filesOf(parsed, inviteOf(getAccount(account), parsed))
    res.json(files.map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.size, content: a.content.toString('base64') })))
  })

  // Answers an invitation in a message, accepted, tentative or declined, by mail to its organizer, which their calendar reads.
  app.post('/api/rsvp', async (req, res) => {
    const { accountId, folder, uid, answer } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid)
    const ics = inviteText(parsed.attachments)
    const invite = ics && readInvite(ics)
    if (!invite?.organizer?.address || invite.cancelled) return res.status(400).json({ error: t('There is no invitation to answer here.') })
    // In the account's calendar, it is answered there, which marks it in the calendar too and tells the organizer.
    const inCalendar = calendarOn() && calendars.inCalendar(account.id, invite.uid)
    if (inCalendar) {
      await mailGuests(account, (await calendars.respond(inCalendar, answer)).mail)
      saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: answer })
      broadcast({ type: 'calendar' })
      log.info('rsvp: answered in the calendar', { account: account.id, answer })
      return res.json({ answer, calendar: true })
    }
    // Invited at another of the account's addresses, an alias or one it sends as, it answers from that one, as the
    // organizer asked it.
    const own = await identities.identities(account).catch(() => [{ name: account.name, email: account.email.toLowerCase() }])
    const invited = own.find((i) => invite.attendees.some((a) => a.address === i.email.toLowerCase()))
    const me = invited ? { name: invited.name || account.name, address: invited.email } : { name: account.name, address: account.email }
    const content = replyTo(ics, me, answer)
    const words = ANSWER_WORDS[answer]
    const unsaved = await smtp.send(account, {
      from: me.address,
      to: invite.organizer.name ? `"${invite.organizer.name.replace(/"/g, "'")}" <${invite.organizer.address}>` : invite.organizer.address,
      subject: `${words}: ${invite.summary || parsed.subject || 'Invitation'}`,
      text: `${me.name || me.address} has ${words.toLowerCase()} this invitation.`,
      inReplyTo: parsed.messageId,
      references: [parsed.references, parsed.messageId].flat().filter(Boolean),
      icalEvent: { method: 'REPLY', content },
    })
    saveAnswer(`${account.id} ${invite.uid}`, { answer, calendar: calendars.answerOf(account.id, invite.uid) })
    log.info('rsvp: answered', { account: account.id, answer })
    res.json(unsaved ? { answer, warning: t('Answered, but the answer could not be saved to Sent ({error}).', { error: unsaved.message }) } : { answer })
  })

  // Answers a message's request for a read receipt: with `send`, the receipt goes to where it asks, from the user's address
  // the message was written to; either way it is marked $MDNSent, and noted here, so it isn't asked again. `automatically`
  // when the setting sent it, not the user.
  app.post('/api/receipt', async (req, res) => {
    const { accountId, folder, uid, send, automatically = false } = req.body
    const account = getAccount(accountId)
    const parsed = await mail.message(account, folder, uid, { peek: true })
    const asked = askedBy(parsed)
    if (!asked) return res.status(400).json({ error: t('This message asks for no read receipt.') })
    if (send) {
      const own = new Set(ownAddresses().map((a) => a.toLowerCase()))
      const to = [parsed.to, parsed.cc].flat().filter(Boolean).flatMap((a) => a.value).find((p) => own.has(p.address?.toLowerCase()))?.address?.toLowerCase()
      const from = await identities.sender(account, to).catch(() => ({ name: account.name, address: account.email }))
      const raw = await receiptFor(parsed, from, { automatically })
      // Not kept in Sent, as other mail apps don't; Gmail and Microsoft keep it there themselves.
      await smtp.deliver(account, raw, { from: from.address, recipients: [asked.address], inReplyTo: parsed.messageId, toSent: false })
    }
    if (parsed.messageId) saveReceipt(parsed.messageId, send ? 'sent' : 'refused')
    await outbox.flag(account, folder, [Number(uid)], '$MDNSent', true).catch((error) => log.warn('receipt: not marked $MDNSent', { account: account.id, error }))
    log.info(send ? 'receipt: sent' : 'receipt: refused', { account: account.id, automatically })
    res.json({ sent: Boolean(send) })
  })

  // How many messages each of the list's conversations has, its answers in Sent or All Mail and the like too, drafts aside,
  // by the key each was asked with; where the copy on this Mac doesn't have all of where they are, it isn't said.
  app.post('/api/sizes', async (req, res) => {
    const sizes = {}
    const where = new Map()
    for (const { key, accountId, folder, threadId, ids } of req.body.conversations ?? []) {
      if (accountId === FEEDS || !cache.isOpen() || !listAccounts().some((a) => a.id === accountId)) continue
      const account = getAccount(accountId)
      const at = `${accountId}\n${folder}`
      if (!where.has(at)) where.set(at, await mail.conversationFolders(account, folder).catch(() => []))
      const folders = where.get(at)
      if (!folders.length || !folders.every((p) => cache.folder(accountId, p)?.complete)) continue
      sizes[key] = cache.conversation(accountId, folders, { threadId, ids: ids ?? [] }).filter((m) => !m.draft).length
    }
    res.json({ sizes })
  })

  // A conversation, from the Message-IDs its loaded messages have and refer to, or its thread ID.
  app.post('/api/conversation', async (req, res) => {
    const { accountId, folder, threadId, ids } = req.body
    res.json(await sourceOf(accountId).conversation(folder, { threadId, ids: ids ?? [] }))
  })

  // A saved draft, to carry on writing it.
  app.get('/api/draft', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await mail.message(getAccount(account), folder, uid)
    // The UID is the copy's, of the folder as it was then: in one made anew, it is another message's.
    const uidvalidity = cache.folder(account, folder)?.uidvalidity
    // As people type them: Carla <carla@example.com>, with the name in quotes only where it needs them, as "Weber, Jonas".
    const person = ({ name, address }) => (!name ? address : `${/[,;:<>@"()[\]\\]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name} <${address}>`)
    const list = (field) => [field].flat().filter(Boolean).flatMap((a) => a.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address).map(person).join(', ')
    const from = parsed.from?.value[0]?.address?.toLowerCase()
    res.json({
      accountId: account,
      // Written from another of the account's identities, it stays from that one.
      ...(from && from !== getAccount(account).email && { from }),
      to: list(parsed.to),
      cc: list(parsed.cc),
      bcc: list(parsed.bcc),
      subject: parsed.subject ?? '',
      text: (parsed.text ?? '').replace(/\n$/, ''),
      inReplyTo: parsed.inReplyTo,
      references: [parsed.references].flat().filter(Boolean),
      // A forward says which message it passes on, as Apple Mail's do.
      ...(parsed.headers?.get('x-forwarded-message-id') && { forwarding: String(parsed.headers.get('x-forwarded-message-id')) }),
      // A read receipt asked for, as it was written.
      ...(parsed.headers?.get('disposition-notification-to') && { receipt: true }),
      // Being reminded if nobody answers, and signed or not, as it was chosen.
      ...(isTime(String(parsed.headers?.get('x-dispatch-remind') ?? '')) && { remind: String(parsed.headers.get('x-dispatch-remind')) }),
      ...(parsed.headers?.get('x-dispatch-sign') && { sign: parsed.headers.get('x-dispatch-sign') === 'yes' }),
      // Its images are the ones its Markdown shows; those of the original it quotes are in the quote already.
      attachments: parsed.attachments
        .filter((a) => !a.related || (a.cid && parsed.text?.includes(`cid:${a.cid}`)))
        .map((a) => ({
          filename: a.filename ?? 'attachment',
          contentType: a.contentType,
          size: a.size,
          content: a.content.toString('base64'),
          ...(a.related && { cid: a.cid }),
        })),
      ...(quoteOf(parsed.html) && { quote: quoteOf(parsed.html) }),
      // Encrypted when it was saved, it goes on being so.
      ...(parsed.security?.encrypted?.ok && { encrypt: true }),
      saved: { accountId: account, folder, uid: Number(uid), ...(uidvalidity && { uidvalidity }) },
    })
  })

  // Saves a draft in its account's Drafts folder, replacing the version saved before, and says where it is now.
  app.post('/api/drafts', async (req, res) => res.json(await saveDraft(req.body)))

  // Drafts kept on this Mac while they are written, and until Drafts takes them; see kept.js.
  app.get('/api/kept', (req, res) =>
    res.json(
      kept
        .list()
        .filter((k) => !k.open)
        .map(({ id, draft, at, error }) => ({ id, accountId: draft.accountId, to: draft.to ?? '', subject: draft.subject ?? '', at, error: error ?? null })),
    ),
  )
  app.post('/api/kept', (req, res) => {
    const { id, draft, open } = req.body
    // Sent meanwhile, it is the schedule's until Undo's seconds are up: kept here too, it would go to Drafts after a quit.
    if (jobs().some((j) => j.held && j.draft.kept === id)) return res.json({})
    kept.keep(id, { ...draft, kept: id }, { open: open !== false })
    if (open === false) broadcast({ type: 'kept' })
    res.json({})
  })
  // Opened again in a composer, which saves it from then on.
  app.post('/api/kept/:id/open', (req, res) => {
    const found = kept.list().find((k) => k.id === req.params.id)
    if (!found) return res.status(404).json({ error: t('That draft is in Drafts by now.') })
    kept.keep(found.id, found.draft)
    broadcast({ type: 'kept' })
    res.json(found.draft)
  })
  app.delete('/api/kept/:id', (req, res) => (kept.forget(req.params.id), res.json({})))

  // At once, as the composer closes; the copy goes once a save of it under way has made the newest.
  app.post('/api/drafts/discard', (req, res) => {
    const { kept: id, ...saved } = req.body
    newestCopy(id, saved.accountId ? saved : null)
      .then((copy) => copy && outbox.discard(getAccount(copy.accountId), copy))
      .catch((error) => log.warn('drafts: could not discard a draft', { error }))
    res.json({})
  })

  // Drafts deleted go for good, not to Trash, as Gmail discards them; each as it was is held here a while, for Undo to
  // save to Drafts again. One that can't be read first, offline, goes without.
  const discarded = new Map() // undo token → [{ accountId, raw }]
  app.post('/api/drafts/delete', async (req, res) => {
    const held = []
    for (const item of req.body.items ?? []) {
      const account = getAccount(item.accountId)
      // As bytes: a draft of another app may be 8-bit text in a charset of its own, which text would change.
      let raw = null
      try {
        for await (const m of mail.sources(account, item.folder, [Number(item.uid)])) raw = m.source
      } catch {}
      await outbox.discard(account, item)
      if (raw) held.push({ accountId: account.id, raw })
    }
    const undo = held.length ? randomUUID() : null
    if (undo) discarded.set(undo, held)
    if (discarded.size > 20) discarded.delete(discarded.keys().next().value)
    res.json({ undo })
  })
  app.post('/api/drafts/undelete', async (req, res) => {
    const held = discarded.get(req.body.undo)
    if (!held) return res.status(404).json({ error: t('That can’t be undone.') })
    discarded.delete(req.body.undo)
    const restored = []
    for (const { accountId, raw } of held) {
      const account = getAccount(accountId)
      const at = await mail.saveDraft(account, raw, null)
      sync.soon(account, at.folder)
      restored.push({ accountId, ...at })
    }
    res.json({ restored })
  })

  // Messages to start from, with their files; see templates.js. The list leaves out what the files hold.
  app.get('/api/templates', (req, res) => res.json(templates.list()))
  app.get('/api/templates/:id', (req, res) => {
    const template = templates.get(req.params.id)
    if (!template) return res.status(404).json({ error: t('That template no longer exists.') })
    res.json(template)
  })
  app.post('/api/templates', (req, res) => res.json(templates.save(req.body.name, req.body.draft ?? {})))
  app.patch('/api/templates/:id', (req, res) => (templates.rename(req.params.id, req.body.name), res.json(templates.list())))
  app.delete('/api/templates/:id', (req, res) => (templates.remove(req.params.id), res.json(templates.list())))

  // Drafts in windows of their own, by the ID each window has, while it is open: the window reads its draft here, and
  // hands what it sends to the main window, which sends it as its own composer does, with the time to undo it.
  const windows = new Map()
  app.post('/api/windows', (req, res) => {
    if (!desktop?.windows) return res.status(404).json({ error: t('Drafts open in windows of their own only in the app.') })
    const id = randomUUID()
    // With the ID it is kept by, by which what it leaves to do as it closes is done here.
    windows.set(id, { draft: { ...req.body.draft, kept: req.body.draft?.kept ?? randomUUID() }, error: req.body.error })
    desktop.windows.open(id)
    res.json({ id })
  })
  // Another main window, going where the dispatch: link `link` says: a conversation, a folder, the calendar, Tasks, People;
  // there it shows that alone. Without a link, the whole app.
  app.post('/api/windows/main', (req, res) => {
    if (!desktop?.windows?.view) return res.status(404).json({ error: t('New windows open only in the app.') })
    const id = randomUUID()
    const link = req.body.link && String(req.body.link)
    if (link) tell({ type: 'link', url: link }, id)
    desktop.windows.view(id, link)
    res.json({ id })
  })
  app.get('/api/windows/:id', (req, res) => {
    const opened = windows.get(req.params.id)
    if (!opened) return res.status(404).json({ error: t('This draft is no longer open here.') })
    res.json(opened)
  })
  // Closed, with the draft kept in Drafts, sent, or to be sent at `at`.
  app.post('/api/windows/:id/close', (req, res) => {
    windows.delete(req.params.id)
    desktop?.windows?.close(req.params.id)
    const { draft, at } = req.body
    if (draft) {
      desktop?.windows?.main?.()
      tell({ type: 'send', draft, ...(at && { at }) })
    } else broadcast({ type: 'drafts' })
    res.json({})
  })

  // The raw message, for "Show original".
  app.get('/api/source', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json({ source: await mail.source(getAccount(account), folder, uid) })
  })

  // A message to keep or take to another app, as an .eml file named after its subject.
  app.get('/api/eml', async (req, res) => {
    const { account, folder, uid } = req.query
    let source
    for await (const m of mail.sources(getAccount(account), folder, [Number(uid)])) source = m.source
    if (!source) return res.status(404).json({ error: t('This message is gone; it may have been moved.') })
    // The subject from the headers alone, which may be in another charset or encoded.
    const end = source.indexOf('\r\n\r\n')
    const headers = end === -1 ? source : source.subarray(0, end + 4)
    res.attachment(fileName((await simpleParser(headers)).subject, 'eml')).type('message/rfc822').send(source)
  })

  // Messages chosen to save as mbox, [{ accountId, folder, uid }], by the ID the window gave them: there may be more than
  // an address can carry. Kept an hour, for the download, or the Finder, to fetch by `selection`.
  const selections = new Map()
  app.post('/api/mbox', (req, res) => {
    const id = String(req.body.selection)
    selections.set(id, req.body.items)
    setTimeout(() => selections.delete(id), 60 * 60_000).unref()
    res.json({})
  })

  // Mail as an mbox file, which other mail apps import: a whole folder, or the messages of a `selection`, named `name`.
  // It is written as it is read, so that a large folder is never held at once.
  app.get('/api/mbox', async (req, res) => {
    const items = req.query.selection ? selections.get(req.query.selection) : [{ accountId: req.query.account, folder: req.query.folder }]
    if (!items) return res.status(404).json({ error: t('Those messages are no longer to be had. Save them again.') })
    const groups = Map.groupBy(items, (i) => JSON.stringify([i.accountId, i.folder]))
    res.attachment(fileName(req.query.name, 'mbox')).type('application/mbox')
    try {
      for (const [key, group] of groups) {
        const [accountId, folder] = JSON.parse(key)
        const uids = group.some((i) => i.uid === undefined) ? undefined : group.map((i) => Number(i.uid))
        for await (const m of mail.sources(getAccount(accountId), folder, uids)) {
          if (!res.write(mboxEntry(m.source, m.internalDate, m.flags))) await once(res, 'drain')
          if (res.destroyed) return
        }
      }
      res.end()
    } catch (error) {
      log.warn('export: could not write mbox', { error })
      // Once the file has begun, the download can only stop short, which says it did not finish.
      if (res.headersSent) res.destroy(error)
      else throw error
    }
  })

  // Mail from another app: an .eml, .emlx or mbox file, or Outlook's .pst or .olm named `name`, its content the request's
  // body, into `folder` (see importInto). What is taking long says how far it got, every 250 messages.
  app.post('/api/import', async (req, res) => {
    const { account: accountId, folder, name } = req.query
    const account = getAccount(accountId)
    try {
      const counts = await mail.importInto(account, folder, messagesIn(req), {
        name,
        onProgress: (imported) => imported % 250 === 0 && broadcast({ type: 'notice', text: t('Importing… {n} messages so far', { n: imported.toLocaleString(language()) }) }),
      })
      res.json(counts)
    } catch (error) {
      // A file that is not mail is the user's to change, not a failure.
      if (error.status !== 400) throw error
      res.status(400).json({ error: error.message })
    } finally {
      broadcast({ type: 'mail', accountId })
    }
  })

  app.get('/api/attachment', async (req, res) => {
    const { account, folder, uid, index } = req.query
    const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
    if (!attachment) return res.status(404).json({ error: t('No such attachment.') })
    res.attachment(attachmentName(attachment, Number(index))).type(attachment.contentType).send(attachment.content)
  })

  // Unsubscribes from the list a message came through; see unsubscribe.js for how.
  app.post('/api/unsubscribe', async (req, res) => {
    const { accountId, folder, uid } = req.body
    const account = getAccount(accountId)
    res.json(await unsubscribe(account, await mail.listHeaders(account, folder, uid)))
  })

  app.post('/api/flag', async (req, res) => {
    await byFolder(req.body.items, (source, folder, items) => source.setFlag(folder, items.map((item) => item.uid), req.body.flag, req.body.value))
    if (req.body.flag === 'seen' && req.body.value) withdrawRead(req.body.items)
    res.json({})
  })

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
  // With `conversations`, { items, ids, threadId } each, the messages of those the list has not loaded go too.
  app.post('/api/move', async (req, res) => res.json({ undo: await move([...req.body.items, ...(await restOf(req.body.conversations ?? []))], req.body.to) }))

  // Adds Gmail labels to conversations, { threadId, ids, subject } each, and takes others off, by their folders' paths.
  app.post('/api/labels', async (req, res) => {
    const account = getAccount(req.body.accountId)
    const conversations = (req.body.conversations ?? []).map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
    const change = { add: req.body.add ?? [], remove: req.body.remove ?? [] }
    await outbox.label(account, conversations, change, (req.body.conversations ?? []).map((c) => c.subject ?? ''))
    // The folders of the labels added have the conversations now, which their copies get by syncing.
    for (const path of change.add) if (cache.folder(account.id, path)) sync.soon(account, path)
    res.json({})
  })

  app.get('/api/muted', (req, res) => res.json(mute.list()))

  // Mutes conversations, { items, ids, threadId, subject } each, which marks them done; answers like /api/move. With
  // `list`, { accountId, id, name }, mutes the list they came through.
  app.post('/api/mute', async (req, res) => {
    if (!Array.isArray(req.body.threads)) throw misfit()
    res.json({ undo: await mute.mute(await withRest(req.body.threads), req.body.list) })
  })

  app.post('/api/unmute', (req, res) => {
    mute.unmute(req.body.threads ?? [], req.body.list)
    res.json({})
  })

  // This Mac's jobs, and those of the Dispatch server it is linked to.
  const allJobs = () => [...link.remoteJobs(), ...jobs()]
  app.get('/api/scheduled', (req, res) => res.json(schedule.list(allJobs())))

  app.get('/api/reminders', (req, res) => res.json(schedule.reminders(allJobs())))

  // Snoozes conversations, { items, ids, threadId } each, until `at`; answers like /api/move.
  app.post('/api/snooze', async (req, res) => {
    if (!isTime(req.body.at)) return res.status(400).json({ error: t('That is not a time.') })
    res.json({ undo: await schedule.snooze(await withRest(req.body.threads), req.body.at) })
  })

  // Sends a message at `at` instead of now; the draft it was saved as goes, as when it is sent.
  app.post('/api/schedule', async (req, res) => {
    const { draft, at } = req.body
    if (!isTime(at)) return res.status(400).json({ error: t('That is not a time.') })
    const { saved, kept: keptAs, ...message } = draft
    getAccount(message.accountId)
    const id = schedule.sendLater(message, at)
    kept.forget(keptAs)
    const copy = await newestCopy(keptAs, saved)
    if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
    res.json({ id })
  })

  // Takes a message off the schedule and returns it as a draft to write on.
  app.post('/api/unschedule', async (req, res) => {
    const draft = schedule.unschedule(req.body.id) ?? (await link.take(req.body.id))?.draft
    if (!draft) return res.status(404).json({ error: t('That message has been sent already.') })
    res.json(draft)
  })

  // Undoes moves: returns, for each message, its folder and its new UID there.
  app.post('/api/restore', async (req, res) => {
    if (!Array.isArray(req.body.moves)) throw misfit()
    const restored = []
    for (const move of req.body.moves) {
      // A snooze for the user alone moved nothing: calling it off brings the messages back where they are.
      if (move.here) {
        schedule.unsnoozeHere(move.here)
        restored.push(...move.messages.map((m) => ({ accountId: move.accountId, folder: move.to, was: m.was, uid: m.uid })))
        continue
      }
      const messages = await sourceOf(move.accountId).restore(move)
      schedule.forget(move.accountId, move.from, move.messages)
      link.forget(move.accountId, move.from, move.messages)
      restored.push(...messages.map((m) => ({ accountId: move.accountId, folder: move.to, ...m })))
    }
    res.json({ restored })
  })

  // Sends a message; with `after`, once Undo's seconds are up, so many milliseconds on, held by the schedule under `id`,
  // which /api/unschedule takes back, so that it goes though Dispatch quits meanwhile. Answers once it went, or is waiting
  // for its server.
  app.post('/api/send', async (req, res) => {
    const { id, after, ...draft } = req.body
    if (draft.remind && !isTime(draft.remind)) return res.status(400).json({ error: t('That is not a time.') })
    getAccount(draft.accountId)
    if (after === undefined) return res.json(await sendNow(draft))
    if (!(Number.isFinite(after) && after >= 0 && after <= 60_000) || typeof id !== 'string' || !id) return res.status(400).json({ error: t('That is not a time.') })
    // A demo's page runs DISPATCH_TIME_SCALE times as fast as this clock (scripts/demo/run.sh), and its seconds are the page's.
    const at = new Date(Date.now() + after / (Number(process.env.DISPATCH_TIME_SCALE) || 1)).toISOString()
    // The schedule has it now: what this Mac kept of it would only go to Drafts beside it, after a quit.
    kept.forget(draft.kept)
    const going = schedule.hold(id, draft, at)
    res.on('close', () => res.writableFinished || schedule.release(id))
    res.json(await going)
  })

  // What waits for servers that cannot be reached, and which accounts are offline; see outbox.js.
  // What waits for servers that cannot be reached, and which accounts are offline; see outbox.js.
  app.get('/api/outbox', (req, res) => res.json(outbox.list()))

  // Calls off something that waits; the copy goes back to how it was before it.
  app.post('/api/outbox/cancel', (req, res) => {
    if (!outbox.cancel(req.body.id)) return res.status(404).json({ error: t('That is done already.') })
    res.json({})
  })

  // Tries the offline accounts again now, rather than within half a minute.
  app.post('/api/outbox/retry', async (req, res) => {
    const accounts = listAccounts().filter((a) => outbox.holding(a.id))
    const results = await Promise.allSettled(accounts.map((a) => (outbox.waits(a.id) ? outbox.flush(a.id) : mail.reconnect(a))))
    res.json({ offline: accounts.filter((a, i) => results[i].status === 'rejected').map((a) => a.id) })
  })

  app.post('/api/unremind', async (req, res) => {
    if (!schedule.unremind(req.body.id) && !(await link.take(req.body.id))) return res.status(404).json({ error: t('That reminder has gone already.') })
    res.json({})
  })

  // The Dispatch server this Mac is linked to, for Settings: linking with its address and token, and unlinking, which
  // brings its jobs back here; with `anyway`, without it answering. See link.js.
  app.get('/api/server', (req, res) => res.json(link.status()))
  app.post('/api/server', async (req, res) => {
    try {
      res.json(await link.link(req.body.url, req.body.token))
    } catch (error) {
      res.status(400).json({ error: error.message })
    }
  })
  app.delete('/api/server', async (req, res) => {
    try {
      await link.unlink({ anyway: req.query.anyway === '1' })
      res.json(link.status())
    } catch (error) {
      res.status(502).json({ error: error.message })
    }
  })

  // The address people outside reach the server by, for booking time; '' takes it away, and every booking link with it.
  app.put('/api/server/public', async (req, res) => {
    try {
      res.json(await link.setPublic(req.body.address))
    } catch (error) {
      res.status(400).json({ error: error.message })
    }
  })

  // Settings → Booking, the user's own link, and the links for one message, made and kept on the server (booking.js);
  // `available` false while there is no server with a public address, or calendars are off, and nothing of it shows.
  app.get('/api/booking', (req, res) => {
    if (!link.bookable()) return res.json({ available: false })
    const { settings: own = {}, personal } = link.bookingSettings()
    // Each account's main calendar, which a link from its mail books into.
    const writable = calendars.writable()
    const main = Object.fromEntries(listAccounts().map((a) => [a.id, link.mainCalendar(a.id, writable)]).filter(([, id]) => id))
    res.json({ available: true, settings: { ...link.bookingDefaults(), ...own }, personal, url: `${link.publicAddress()}/book/${personal.id}`, main })
  })
  app.put('/api/booking', (req, res) => {
    const kept = link.bookingSettings()
    const { personal, ...own } = req.body ?? {}
    const open = typeof personal?.open === 'boolean' ? personal.open : kept.personal.open
    updateSettings({ booking: { settings: { ...kept.settings, ...own }, personal: { ...kept.personal, open } } })
    res.json({})
  })
  // A new link of the user's own: the old one stops working.
  app.post('/api/booking/renew', (req, res) => {
    const kept = link.bookingSettings()
    const name = kept.settings?.name || link.bookingDefaults().name
    updateSettings({ booking: { ...kept, personal: { id: booking.linkId(name), open: true } } })
    res.json({})
  })
  app.get('/api/booking/links', async (req, res) => res.json(await link.booking('GET', '/links')))
  app.post('/api/booking/links', async (req, res) => res.json(await link.booking('POST', '/links', req.body)))
  app.delete('/api/booking/links/:id', async (req, res) => res.json(await link.booking('DELETE', `/links/${encodeURIComponent(req.params.id)}`)))
  // The event whose invitation came back, as the reader asks again on showing it: the message may have been read ahead
  // of the calendar having the event, as when a booking's invitation bounces at once.
  app.post('/api/bounce/invitation', (req, res) => {
    if (!Array.isArray(req.body.recipients)) throw misfit()
    res.json(invitationOf(req.body, req.body.at))
  })
  // A booking cancelled from here, as its cancel link does, by the token in its event's notes: one whose invitation came
  // back, so the guests it couldn't reach (`untold`) aren't mailed again. The server says nothing of a cancelling the user
  // made, so the calendar is read again here.
  app.post('/api/booking/cancel', async (req, res) => {
    res.json(await link.booking('POST', `/cancel/${encodeURIComponent(String(req.body.token ?? ''))}`, { untold: req.body.untold ?? [] }))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
  })
  app.get('/api/booking/free', async (req, res) => {
    const calendar = req.query.calendar ? `&calendar=${encodeURIComponent(String(req.query.calendar))}` : ''
    res.json(await link.booking('GET', `/free?length=${Number(req.query.length) || 30}${calendar}`))
  })

  // What a Mac linked to this server hands it, as link.js there does: its accounts with their passwords or sign-ins, the
  // sign-in clients, muted conversations, Dispatch's own filters and jobs, which this server then runs as its own.
  app.get('/api/link', (req, res) => res.json({ dispatch: true, accounts: listAccounts().length, jobs: jobs().length }))
  app.put('/api/link/accounts/:id', async (req, res) => {
    const { account, secret } = req.body
    // A shared mailbox opens through the account in `via`, which is here already, and has no secret of its own. What the
    // server reads of every account at start (its IMAP and SMTP hosts) must be there: one without would stop it starting.
    const host = (s) => typeof s?.host === 'string' && s.host !== '' && Number.isInteger(s.port)
    const fits =
      /^[\w-]{1,100}$/.test(req.params.id) &&
      typeof account?.email === 'string' &&
      account.email !== '' &&
      typeof account.kind === 'string' &&
      host(account.imap) &&
      host(account.smtp) &&
      (account.via ? typeof account.via === 'string' && listAccounts().some((a) => a.id === account.via) && secret === undefined : typeof secret === 'string')
    if (!fits) return res.status(400).json({ error: t('An account comes with its address, kind and secret.') })
    const known = listAccounts().find((a) => a.id === req.params.id)
    if (known && known.email !== account.email) await forgetAccount(known.id)
    const saved = saveAccount({ ...account, id: req.params.id })
    if (!account.via) setSecret(saved.id, secret)
    // Signed in anew, its connections start again with what it was given.
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    synced.delete(saved.id)
    mailbox.forget(saved.id)
    watchAll()
    log.info('link: took an account', servers(saved))
    res.json({})
  })
  app.delete('/api/link/accounts/:id', async (req, res) => {
    if (listAccounts().some((a) => a.id === req.params.id)) await forgetAccount(req.params.id)
    res.json({})
  })
  app.put('/api/link/oauth', (req, res) => {
    saveOauthClients(req.body.clients ?? {})
    res.json({})
  })
  app.put('/api/link/muted', (req, res) => {
    saveMuted(Array.isArray(req.body.muted) ? req.body.muted : [])
    res.json({})
  })
  app.put('/api/link/rules', (req, res) => {
    saveLocalRules(req.body.rules ?? {})
    res.json({})
  })
  app.get('/api/link/jobs', (req, res) => res.json(jobs()))
  app.post('/api/link/jobs', (req, res) => res.json({ taken: schedule.take(Array.isArray(req.body.jobs) ? req.body.jobs : []) }))
  app.delete('/api/link/jobs/:id', (req, res) => {
    const job = schedule.give(req.params.id)
    if (!job) return res.status(404).json({ error: t('That has gone already, or is being sent.') })
    res.json({ job })
  })
  app.put('/api/link/calendars', (req, res) => {
    const { subscriptions, names, colors, hidden } = req.body.choices ?? {}
    saveCalendarChoices({ subscriptions: subscriptions ?? [], names: names ?? {}, colors: colors ?? {}, hidden: hidden ?? [] })
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
    res.json({})
  })
  app.put('/api/link/booking', (req, res) => {
    booking.configure(req.body)
    res.json({})
  })
  app.get('/api/link/booking/links', (req, res) => res.json(booking.openLinks()))
  app.post('/api/link/booking/links', (req, res) => {
    if (req.body.calendar && !calendars.writable().some((c) => c.id === req.body.calendar)) return res.status(400).json({ error: t('That calendar can’t be booked into from here.') })
    res.json(booking.makeLink(req.body))
  })
  app.delete('/api/link/booking/links/:id', (req, res) => (booking.closeLink(req.params.id), res.json({})))
  app.post('/api/link/booking/cancel/:token', async (req, res) => {
    try {
      const untold = [].concat(req.body.untold ?? []).map((a) => String(a).toLowerCase())
      res.json({ gone: (await booking.cancel(req.params.token, Date.now(), { untold, owner: true })).gone })
    } catch (error) {
      if (!error.refused) throw error
      res.status(404).json({ error: t('This booking has been cancelled already, or is over.') })
    }
  })
  app.get('/api/link/booking/free', (req, res) => res.json(booking.free(Number(req.query.length), Date.now(), req.query.calendar ? String(req.query.calendar) : undefined)))
  app.post('/api/link/forget', (req, res) => {
    schedule.forget(req.body.accountId, req.body.folder, req.body.items ?? [])
    res.json({})
  })

  app.get('/api/unread', async (req, res) => res.json(await unreadCounts()))

  // What Shortcuts' actions read (shortcuts.js): the accounts, how many are unread, as the Dock counts them or of one
  // account, and the newest messages a search finds, in all the accounts or one. An account is named by its address, name
  // or label, as in dispatch: links.
  const shortcutsAccount = (name) => {
    if (!name) return null
    const account = accountNamed(listAccounts(), String(name))
    if (!account) throw Object.assign(new Error(t('Dispatch has no account named {name}.', { name })), { status: 404 })
    return account
  }
  app.get('/api/shortcuts/accounts', (req, res) => res.json({ accounts: shortcutsAccountsOf(listAccounts()) }))
  app.get('/api/shortcuts/unread', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const counts = await unreadCounts()
    res.json({ unread: account ? (counts.accounts[account.id] ?? 0) : counts.total })
  })
  app.get('/api/shortcuts/find', async (req, res) => {
    const account = shortcutsAccount(req.query.account)
    const q = String(req.query.q ?? '').trim()
    if (!q) return res.status(400).json({ error: t('Say what to search for.') })
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100)
    const results = await perAccount('search', account ? [account] : listAccounts(), async (a) => ({ account: a, messages: (await sourceOf(a.id).search('INBOX', await withTaskMail(q), false)).messages }))
    res.json({ messages: shortcutsFound(results.filter((r) => r.messages), limit) })
  })

  // The feeds followed (see feeds.js), and following one by the address of the feed or of a page that names it.
  app.get('/api/feeds', (req, res) => res.json(feeds.list()))

  app.post('/api/feeds', async (req, res) => {
    const feed = await feeds.subscribe(req.body.url)
    broadcast({ type: 'mail', accountId: FEEDS })
    res.json(feed)
  })

  // A new name, `title`, or another folder, `folder`: a name, or '' for none; `articles`, whether its items show whole articles.
  app.patch('/api/feeds/:id', (req, res) => {
    if ('title' in req.body) feeds.rename(req.params.id, req.body.title)
    if ('folder' in req.body) feeds.moveToFolder(req.params.id, req.body.folder)
    if ('articles' in req.body) feeds.setArticles(req.params.id, Boolean(req.body.articles))
    res.json(feeds.list().find((f) => f.id === req.params.id) ?? {})
  })

  // The folders of feeds, made, renamed and deleted from the sidebar by name; deleting one leaves its feeds in none.
  app.post('/api/feeds/folders', (req, res) => res.json({ name: feeds.addFolder(req.body.name) }))
  app.post('/api/feeds/folders/rename', (req, res) => res.json({ name: feeds.renameFolder(String(req.body.from ?? ''), req.body.name) }))
  app.post('/api/feeds/folders/delete', (req, res) => {
    feeds.deleteFolder(String(req.body.name ?? ''))
    res.json({ ok: true })
  })

  // Marks all a folder of the feeds shows read, and returns the items, for undoing it.
  app.post('/api/feeds/read', (req, res) => res.json({ uids: feeds.markRead(String(req.body.path ?? 'INBOX')) }))

  app.delete('/api/feeds/:id', (req, res) => {
    feeds.unsubscribe(req.params.id)
    res.json({})
  })

  // The feeds as OPML, to take to another reader, and following the feeds of another reader's OPML, given as { text }.
  app.get('/api/feeds/opml', (req, res) => {
    res.attachment('Dispatch feeds.opml').type('text/x-opml').send(feeds.exportOpml())
  })

  app.post('/api/feeds/opml', async (req, res) => {
    const result = await feeds.importOpml(String(req.body.text ?? ''))
    if (result.added) broadcast({ type: 'mail', accountId: FEEDS })
    res.json(result)
  })

  // A feed's site's icon. It is only ever one of the images feeds.js knows, and is sent so that nothing reads it as more.
  app.get('/api/feeds/:id/icon', (req, res) => {
    const icon = feeds.icon(req.params.id)
    if (!icon) return res.status(404).end()
    res.set({ 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
    res.type(icon.type).send(icon.data)
  })

  // Fetches every feed now, or one, as Refresh asks.
  app.post('/api/feeds/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const ids = req.body.id ? [req.body.id] : feeds.list().map((f) => f.id)
    let shown = 0
    for (const id of ids) shown += await feeds.refresh(id)
    res.json({ new: shown })
  })

  // Shows an account's calendars, as showCalendars does, and no longer.
  app.post('/api/accounts/:id/calendar', async (req, res) =>
    res.json(shown(await showCalendars(getAccount(req.params.id), String(req.body.url ?? '').trim() || undefined))),
  )

  app.delete('/api/accounts/:id/calendar', (req, res) => {
    const { calendar: _, ...account } = getAccount(req.params.id)
    calendars.forget(account.id)
    tasks.forget(account.id)
    const saved = saveAccount({ ...account, calendar: null })
    broadcast({ type: 'calendar' })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // Tasks (see tasks.js): the lists and every task, and making, changing, deleting and fetching them. A task made from
  // mail carries `mail`, { messageId, accountId, subject, from, date }; one whose server alone knew its mail gets what the
  // copy of mail on this Mac has of it.
  const withMail = (task) => {
    if (!task?.mail || task.mail.subject) return task
    for (const account of listAccounts()) {
      const found = cache.withMessageId(account.id, task.mail.messageId)
      if (found) return { ...task, mail: { ...task.mail, accountId: account.id, subject: found.subject, from: found.from?.name || found.from?.address || null, date: found.date } }
    }
    return task
  }
  // `reminders`: whether Apple's Reminders can be shown here, on a Mac, and whether they are.
  app.get('/api/tasks', (req, res) =>
    res.json({ lists: tasks.lists(), tasks: tasks.all().map(withMail), reminders: { here: appleReminders.available(), shown: remindersShown() } }),
  )

  // Shows Apple's Reminders, once macOS has asked the user and they allowed it, and no longer. Refused, `privacy` says so:
  // macOS asks only once, and after that only System Settings allows it, which /api/tasks/reminders/privacy opens.
  app.post('/api/tasks/reminders', async (req, res) => {
    if (!appleReminders.available()) return res.status(400).json({ error: t('Apple’s Reminders show only on a Mac.') })
    if ((await appleReminders.ask()) !== 'full') {
      return res.status(403).json({ error: t('Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.'), privacy: true })
    }
    updateSettings({ reminders: true })
    log.info('tasks: Reminders shown')
    await tasks.showReminders(tasksOn())
    broadcast({ type: 'tasks' })
    res.json({ lists: tasks.lists() })
  })
  app.delete('/api/tasks/reminders', async (req, res) => {
    updateSettings({ reminders: false })
    await tasks.showReminders(false)
    broadcast({ type: 'tasks' })
    res.json({ lists: tasks.lists() })
  })
  app.post('/api/tasks/reminders/privacy', (req, res) => {
    openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders')
    res.json({})
  })

  app.post('/api/tasks', async (req, res) => {
    const { list, mail: from, ...fields } = req.body
    const mail = from?.messageId ? from : undefined
    const task = await tasks.create(String(list ?? tasks.firstList()), fields, { mail })
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.patch('/api/tasks/:id', async (req, res) => {
    const task = await tasks.change(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // A task's files: one added (filename, contentType and its bytes in base64), one taken away, and one to open or save.
  app.post('/api/tasks/:id/files', async (req, res) => {
    const task = await tasks.attach(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.delete('/api/tasks/:id/files/:file', async (req, res) => {
    const task = await tasks.detach(req.params.id, req.params.file)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.get('/api/tasks/files/:file', async (req, res) => {
    const file = await tasks.file(req.params.file)
    if (!file) return res.status(404).json({ error: t('That file is no longer there.') })
    res.attachment(file.name).type(file.type).send(file.content)
  })

  app.delete('/api/tasks/:id', async (req, res) => {
    const gone = await tasks.remove(req.params.id)
    broadcast({ type: 'tasks' })
    res.json({ gone })
  })

  // Takes back a delete: what DELETE answered with.
  app.post('/api/tasks/restore', async (req, res) => {
    if (!Array.isArray(req.body.gone) || !req.body.gone.length) return res.status(400).json({ error: t('There is nothing to make again.') })
    const task = await tasks.restore(req.body.gone)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // Shows a Google or Microsoft account's tasks, once it allows Dispatch them, and no longer; an IMAP account's come with
  // its calendars.
  app.post('/api/accounts/:id/tasks', async (req, res) => res.json(shown(await showTasks(getAccount(req.params.id)))))

  app.delete('/api/accounts/:id/tasks', (req, res) => {
    const { tasks: _, ...account } = getAccount(req.params.id)
    tasks.forget(account.id)
    const saved = saveAccount({ ...account, tasks: false })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // Shows or hides a list in the views, in Dispatch alone; one on this Mac also takes another name or color, and more are
  // made and deleted.
  app.patch('/api/tasks/lists/:id', (req, res) => {
    const list = tasks.changeList(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(list)
  })
  app.post('/api/tasks/lists', (req, res) => {
    const list = tasks.makeList(req.body)
    broadcast({ type: 'tasks' })
    res.json(list)
  })
  app.delete('/api/tasks/lists/:id', (req, res) => {
    const deleted = tasks.deleteList(req.params.id)
    broadcast({ type: 'tasks' })
    res.json({ deleted })
  })

  // Tasks put in another order among themselves, as ⌥↑ and ⌥↓ or dragging do.
  app.post('/api/tasks/order', (req, res) => {
    tasks.order(req.body.ids)
    broadcast({ type: 'tasks' })
    res.json({})
  })

  app.post('/api/tasks/refresh', async (req, res) => {
    const changed = await tasks.refreshNow()
    if (changed) broadcast({ type: 'tasks' })
    res.json({ changed })
  })

  // The calendars shown (see calendars.js), following one by its address, and naming, coloring and hiding them.
  app.get('/api/calendars', (req, res) => res.json(calendars.list()))

  app.post('/api/calendars', async (req, res) => {
    const calendar = await calendars.subscribe(req.body.url, { name: req.body.name })
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.patch('/api/calendars/:id', (req, res) => {
    const calendar = calendars.update(req.params.id, req.body)
    broadcast({ type: 'calendar' })
    res.json(calendar)
  })

  app.delete('/api/calendars/:id', (req, res) => {
    calendars.unsubscribe(req.params.id)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.post('/api/calendars/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const changed = req.body.id ? await calendars.fetchNow(req.body.id) : await calendars.refreshNow()
    if (changed) broadcast({ type: 'calendar' })
    res.json({ changed })
  })

  // What happens from `from` to `to` (ISO instants) in the calendars shown, one occurrence in full, and what clashes with a time.
  app.get('/api/occurrences', (req, res) => {
    const [from, to] = [Date.parse(req.query.from), Date.parse(req.query.to)]
    if (!(from < to)) return res.status(400).json({ error: t('That is not a span of time.') })
    res.json(calendars.between(from, to))
  })

  // The events a search finds, as the search field shows them above the mail it finds.
  app.get('/api/occurrences/search', (req, res) => res.json(calendarOn() ? calendars.search(String(req.query.q ?? '')) : []))

  app.get('/api/event', (req, res) => {
    const event = calendars.event(req.query.id)
    if (!event) return res.status(404).json({ error: t('That event is no longer in the calendar.') })
    res.json(event)
  })

  // The meeting a mail says was called off (see calledOff): { invite, calendars }, `calendars` whether the account's
  // calendars are shown, so that one not in them can say so.
  app.get('/api/called-off', async (req, res) => {
    const { account, uid, start, subject, topic, organizer, name, messageId } = req.query
    const known = listAccounts().find((a) => a.id === account)
    if (!known) return res.json({ invite: null, calendars: false })
    const invite = await calledOff(known, { uid, start, subject, topic, organizer, name, messageId })
    res.json({ invite, calendars: calendars.list().some((c) => c.source === known.id) })
  })

  app.get('/api/clashes', (req, res) => res.json(calendars.clashes(String(req.query.start), String(req.query.end), { uid: req.query.uid })))

  // Events made, changed, deleted and answered in the calendars Dispatch can write to; see calendars.js. A draft is as
  // events.js has it; `which` says whether a change to a repeating event is to this occurrence ('one'), this one and those
  // after it ('following'), or all of them.
  app.get('/api/calendars/writable', (req, res) => res.json(calendars.writable()))
  const WHICH = ['one', 'following', 'all']

  app.post('/api/event', async (req, res) => {
    const { calendar, ...fields } = req.body
    const { mail } = await calendars.create(calendar, draftOf(fields))
    await mailGuests(ownerOfCalendar(calendar), mail)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.patch('/api/event', async (req, res) => {
    const { id, which, ...fields } = req.body
    // Moved, an occurrence goes by another ID.
    const owner = ownerOfEvent(id)
    const { mail } = await calendars.change(id, draftOf(fields), { which: WHICH.includes(which) ? which : 'all' })
    await mailGuests(owner, mail)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.delete('/api/event', async (req, res) => {
    const { id, which } = req.query
    const owner = ownerOfEvent(id)
    const { mail } = await calendars.remove(String(id), { which: WHICH.includes(which) ? which : 'all' })
    await mailGuests(owner, mail)
    broadcast({ type: 'calendar' })
    res.json({})
  })

  app.post('/api/event/answer', async (req, res) => {
    const { id, answer } = req.body
    const owner = ownerOfEvent(id)
    const { mail } = await calendars.respond(id, answer)
    await mailGuests(owner, mail)
    broadcast({ type: 'calendar' })
    res.json({ answer })
  })

  const ownerOfCalendar = (id) => listAccounts().find((a) => a.id === calendars.list().find((c) => c.id === id)?.source) ?? null
  const ownerOfEvent = (id) => ownerOfCalendar(calendars.event(String(id))?.calendar)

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

  // People to suggest as recipients, the most written to first.
  // Accounts whose inbox is all in the copy suggest from all their mail there; the rest from their newest 500 messages, over IMAP.
  app.get('/api/contacts', async (req, res) => {
    const accounts = listAccounts()
    const own = new Set(accounts.map((a) => a.email))
    const copied = accounts.filter((a) => cache.folder(a.id, 'INBOX')?.complete)
    const people = new Map()
    const fetched = await perAccount('contacts', accounts.filter((a) => !copied.includes(a)), async (account) => ({ people: await mail.contacts(account) }))
    for (const result of [...(copied.length ? [{ people: await suggestionsOf(copied) }] : []), ...fetched]) {
      for (const person of result.people ?? []) {
        if (own.has(person.address)) continue
        const known = people.get(person.address)
        people.set(person.address, known ? { ...known, name: known.name || person.name, weight: known.weight + person.weight } : person)
      }
    }
    res.json([...people.values()].sort((a, b) => b.weight - a.weight))
  })

  // The picture of whoever has `address`: Google's, which the UI is sent on to, or Microsoft's, which needs the account's token
  // and so comes from here. Without one the UI keeps the initials.
  app.get('/api/picture', async (req, res) => {
    const picture = await pictures.pictureOf(String(req.query.address ?? ''))
    // Not finding one is kept for a while too, so that a list of people the server knows none of doesn't ask for each again.
    if (!picture) return res.status(404).set('cache-control', 'private, max-age=600').end()
    res.set('cache-control', 'private, max-age=3600')
    if (picture.url) res.redirect(picture.url)
    else res.type(picture.type).send(picture.data)
  })

  // Who someone is and what you have to do with each other, for the person panel; see person.js.
  app.get('/api/person', async (req, res) => {
    const address = String(req.query.address ?? '')
    if (!address.includes('@')) return res.status(400).json({ error: t('That is no address.') })
    res.json(await personOf(address))
  })

  // Blocking someone sends their mail to Trash in every account, by a filter; see block.js.
  app.post('/api/block', async (req, res) => res.json(await block(String(req.body.address ?? ''))))

  app.post('/api/unblock', async (req, res) => res.json(await unblock(String(req.body.address ?? ''))))

  // Everyone you have mail with, and your saved contacts, for Contacts; see person.js.
  app.get('/api/people', async (req, res) => res.json(await contactsOf()))

  // The groups kept among the contacts, Google's labels and CardDAV books' groups, to write to all at once; see groups.js.
  app.get('/api/groups', async (req, res) => res.json(await contactGroups()))

  // Addresses the mail server sends on to many, Microsoft's groups and distribution lists and directories' groups, and
  // who is in one where a directory says; see groups.js.
  app.get('/api/group-addresses', async (req, res) => res.json(await groupAddresses()))
  // A new contact group, and who is in one changed; see groups.js.
  app.post('/api/groups', async (req, res) => res.json({ id: await newGroup(req.body.place, req.body.name) }))
  app.post('/api/groups/members', async (req, res) => (await changeGroup(req.body.place, req.body.id, { add: req.body.add, remove: req.body.remove }), res.json({ changed: true })))
  app.get('/api/group-members', async (req, res) => res.json({ members: await groupMembers(req.query.address) }))

  // Save to contacts: adds someone to a Google or Microsoft account's contacts, or to a CardDAV address book; see save-contact.js.
  app.post('/api/contacts/save', async (req, res) => {
    const { accountId, bookId, address, name, organization } = req.body
    await saveContact(bookId ? { book: String(bookId) } : getAccount(accountId), { address, name, organization })
    res.json({ saved: true })
  })

  // Address books beside the accounts' contacts, CardDAV and LDAP, to add, read again and remove; see addressbooks.js.
  // What they hold shows through People, the person panel and the suggestions, as the accounts' contacts do.
  app.get('/api/address-books', (req, res) => res.json(addressBooks.list()))

  // The contacts that come with Google and Microsoft accounts, as the same sheet lists them: how many, or what went wrong,
  // or that the account hasn't allowed them; and reading an account's again.
  app.get('/api/account-contacts', async (req, res) => res.json(await pictures.accountContacts()))

  app.post('/api/account-contacts/:id/refresh', async (req, res) => res.json(await pictures.readContactsAgain(getAccount(req.params.id))))

  app.post('/api/address-books', async (req, res) => {
    const { kind, url, username, password, base, account } = req.body
    res.json(await addressBooks.add({ kind, url, username, password, base, account }))
  })

  app.post('/api/address-books/:id/refresh', async (req, res) => res.json(await addressBooks.refresh(req.params.id)))

  // An IMAP account's own, once removed, isn't read again on its own.
  app.delete('/api/address-books/:id', (req, res) => {
    const owner = addressBooks.list().find((b) => b.id === req.params.id)?.account
    addressBooks.remove(req.params.id)
    if (owner && listAccounts().some((a) => a.id === owner)) saveAccount({ ...getAccount(owner), contacts: null })
    res.json({})
  })

  // The people in the LDAP directories whose name or address has every word typed, for suggestions and People's filter.
  app.get('/api/directory', async (req, res) => {
    const text = String(req.query.q ?? '').trim()
    res.json(text.length < 2 ? [] : await addressBooks.search(text))
  })

  // `feeds` is whether feeds are on, as feedsOn() works it out where it was never set.
  // `calendar`, `tasks` and `people` are on unless turned off.
  // `ai` is Settings → AI as ai.js shows it, without the key.
  const shownSettings = () => ({ ...settings(), feeds: feedsOn(), calendar: settings().calendar !== false, tasks: settings().tasks !== false, people: settings().people !== false, ai: ai.state(), voice: voice.state() })
  app.get('/api/settings', (req, res) => res.json(shownSettings()))
  app.get('/api/link-safety', (req, res) => res.json(reputation().state()))
  app.post('/api/link-safety/refresh', async (req, res) => res.json(await reputation().refresh()))
  app.post('/api/link-safety/check', (req, res) => {
    const url = req.body.url
    res.json(settings().linkSafety === true && typeof url === 'string' && url.length <= 16_384 ? reputation().matchUrls([url]) : [])
  })

  // What the app offers beyond the browser: Quick Look, whether it opens mail links ('default'), could ('other'), or
  // cannot (null), whether it opens at login (null where it cannot), printing, PDFs and drafts in windows of their own,
  // opening pages in the browser behind it, the key mail dragged out to the Finder is fetched with, and whether a
  // keyring keeps the key secrets are encrypted with, which only Linux can be without, whether mail can go into Spotlight,
  // whether what is read is offered to Handoff, and the default browser's name (null where it isn't known).
  const mailApp = () => (desktop?.mailApp ? (desktop.mailApp.isDefault() ? 'default' : 'other') : null)
  app.get('/api/desktop', async (req, res) =>
    res.json({
      quickLook: Boolean(desktop?.quickLook),
      mailApp: mailApp(),
      login: desktop?.login ? desktop.login.on() : null,
      updates: desktop?.updates?.state(),
      print: Boolean(desktop?.print),
      pdf: Boolean(desktop?.pdf),
      windows: Boolean(desktop?.windows),
      open: Boolean(desktop?.open),
      saveAll: Boolean(desktop?.chooseFolder),
      filesKey,
      keyring: desktop?.keyring !== false,
      spotlight: spotlight.available(),
      handoff: Boolean(desktop?.reading),
      browser: (await desktop?.browser?.()) ?? null,
    }),
  )

  // Handoff: what the window in front reads, by its account and Message-ID, offered to the user's other devices with the
  // page that shows it in the account's webmail (handoff.js); or, reading nothing, nothing. A lookup that comes back after
  // the next was asked for is left.
  let handingOff = 0
  app.post('/api/reading', async (req, res) => {
    const turn = ++handingOff
    res.json({})
    if (!desktop?.reading) return
    const { accountId, messageId } = req.body
    const account = listAccounts().find((a) => a.id === accountId)
    if (!account || !messageId) return desktop.reading(null)
    const webpage = await webpageOf(account, messageId)
    if (turn === handingOff) desktop.reading({ ...activityOf(account, messageId), webpage })
  })

  app.post('/api/desktop/mail-app', (req, res) => {
    if (!desktop?.mailApp) return res.status(404).json({ error: t('Only the app can open mail links.') })
    desktop.mailApp.makeDefault()
    res.json({ mailApp: mailApp() })
  })

  app.post('/api/desktop/login', (req, res) => {
    if (!desktop?.login) return res.status(404).json({ error: t('Only the app can open at login.') })
    desktop.login.set(req.body.on === true)
    res.json({ login: desktop.login.on() })
  })

  // Settings → General and ⌘K: look for an update now ('check'), or restart into the one downloaded ('install').
  app.post('/api/desktop/updates', async (req, res) => {
    if (!desktop?.updates) return res.status(404).json({ error: t('Only the app updates itself.') })
    if (req.body.action === 'install') return res.json({ installing: desktop.updates.install(), updates: desktop.updates.state() })
    res.json({ updates: await desktop.updates.check({ manual: true }) })
  })

  // A web page opened in the browser, `behind` Dispatch, without bringing the browser forward, as a feed's item's page can.
  app.post('/api/open', (req, res) => {
    if (!desktop?.open) return res.status(404).json({ error: t('Only the app opens pages behind it.') })
    const url = String(req.body.url ?? '')
    if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: t('Only web pages open in the browser.') })
    desktop.open(url, { behind: req.body.behind === true })
    res.json({})
  })

  app.post('/api/quicklook', async (req, res) => {
    if (!desktop?.quickLook) return res.status(404).json({ error: t('Quick Look is only in the app on a Mac.') })
    const { account, folder, uid, index } = req.body
    const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
    if (!attachment) return res.status(404).json({ error: t('No such attachment.') })
    await desktop.quickLook(attachmentName(attachment, Number(index)), attachment.content)
    res.json({})
  })

  // Save all: every attachment of a message, written into the folder the Mac app asks the user for, with names that
  // clash numbered rather than written over. Cancelled, nothing is saved and `files` is empty.
  app.post('/api/attachments/save', async (req, res) => {
    if (!desktop?.chooseFolder) return res.status(404).json({ error: t('Saving all attachments at once is only in the app.') })
    const { account, folder, uid } = req.body
    // The files the reader lists, not the inline images of its HTML or an invitation's or a report's own parts.
    const attachments = await listedFiles(getAccount(account), await mail.message(getAccount(account), folder, uid))
    if (!attachments.length) return res.status(404).json({ error: t('This message has no attachments.') })
    const into = await desktop.chooseFolder()
    if (!into) return res.json({ files: [] })
    res.json({ folder: basename(into), files: await saveFiles(into, attachments) })
  })

  // A page to print, or to save as a PDF, as print.ts in the UI makes it.
  const page = (body) => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]
  app.post('/api/print', async (req, res) => {
    if (!desktop?.print) return res.status(404).json({ error: t('Printing is only in the app.') })
    await desktop.print(...page(req.body), String(req.body.title ?? 'Message'))
    res.json({})
  })
  app.post('/api/pdf', async (req, res) => {
    if (!desktop?.pdf) return res.status(404).json({ error: t('Saving as PDF is only in the app.') })
    res.type('application/pdf').send(await desktop.pdf(...page(req.body)))
  })

  /** What follows from settings that `changes` changed, once they are saved. */
  function settingsChanged(changes) {
    if (changes.appearance) desktop?.theme?.(changes.appearance.theme)
    if ('keys' in changes) desktop?.keys?.(changes.keys)
    if ('language' in changes) speak(changes.language)
    // Kept longer, the text and HTML of older mail come with the next syncs; shorter, what is older goes.
    if ('keepMail' in changes) (sync.trimMail(), listAccounts().forEach(sync.everything), spotlight.soon())
    if ('spotlight' in changes) spotlight.update()
    if ('feeds' in changes) fetchFeeds()
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('tasks' in changes || 'reminders' in changes) fetchTasks()
    // The splits of the inbox, which saved searches are, count apart, and the Dock leaves out the quiet ones'.
    if ('badge' in changes || 'searches' in changes) unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  }

  // Settings as a file to take to another Mac, and taking those of one, given as { text }; see settings-file.js. The feeds
  // in it, when any are followed (an OPML file without any isn't one), are followed as an OPML file's are, and the
  // calendars read again with the names and colours it gave them.
  app.get('/api/settings/file', (req, res) => {
    res.attachment('Dispatch settings.json').type('application/json').send(exportSettings({ opml: feeds.list().length ? feeds.exportOpml() : '' }))
  })
  app.post('/api/settings/file', async (req, res) => {
    const { opml, ...result } = importSettings(String(req.body.text ?? ''))
    const brought = settings()
    settingsChanged(Object.fromEntries(PORTABLE.filter((key) => key in brought).map((key) => [key, brought[key]])))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
    const followed = opml ? await feeds.importOpml(opml) : null
    if (followed?.added) broadcast({ type: 'mail', accountId: FEEDS })
    log.info('settings: imported a settings file', { settings: result.settings, templates: result.templates, missing: result.missing.length, feeds: followed?.added ?? 0 })
    res.json({ ...result, feeds: followed?.added ?? 0, shown: shownSettings() })
  })

  // Signatures that change go to Gmail as well; one it refuses stays in Dispatch, and the UI hears why.
  app.post('/api/settings', (req, res) => {
    const before = settings().signatures
    // Settings → AI changes through /api/ai, which keeps the key apart.
    const { ai: _, ...changes } = req.body
    updateSettings(changes)
    settingsChanged(req.body)
    res.json(shownSettings())
    if (!req.body.signatures) return
    for (const account of listAccounts().filter((a) => a.kind === 'google')) {
      identities.pushSignatures(account, before, req.body.signatures).then((error) => {
        if (!error) return
        const why = error.access ? t('Google hasn’t allowed Dispatch to change Gmail’s settings; the account’s settings ask again.') : error.message
        broadcast({ type: 'notice', text: t('{account}’s signature is saved in Dispatch, not in Gmail. {why}', { account: account.email, why }) })
      })
    }
  })

  // Settings → AI: the provider, its key, the model and what may be sent; see ai.js.
  app.put('/api/ai', (req, res) => res.json(ai.change(req.body)))

  // The models the key may use, which shows that it works, with their names and the families that stand for them.
  app.post('/api/ai/check', async (req, res) => {
    try {
      res.json({ models: await ai.models(), ...ai.catalog() })
    } catch (error) {
      res.status(400).json({ error: error.message })
    }
  })

  /**
   * Answers with what `work(stop, say)` says, a line of JSON each: { text } as the model writes, what else it `say`s, such
   * as the messages an answer comes from, and { error } if it fails on the way. Closing the request, as Esc does, stops it.
   */
  async function streamed(res, feature, work) {
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    res.type('application/x-ndjson')
    const say = (part) => res.write(`${JSON.stringify(part)}\n`)
    try {
      await work(stop.signal, say)
    } catch (error) {
      if (!stop.signal.aborted) (log.warn(`ai: could not ${feature}`, { error }), say({ error: error.message }))
    }
    res.end()
  }

  /** Answers that AI cannot be asked, in words, with the status the error carries: 409 where Settings → AI must change first. */
  const refuse = (res, error) => res.status(error.status ?? 400).json({ error: error.message })

  // Write with AI, ⌘J in the composer: the draft, or the part of it selected, as the model writes it; see write.js.
  app.post('/api/ai/write', async (req, res) => {
    const draft = req.body ?? {}
    let account
    try {
      account = getAccount(String(draft.accountId))
      ai.allow(account.id)
      // What a reply or forward quotes is the mail it answers: of an account left out, it is not sent from another.
      const left = new Set(ai.state().left)
      for (const id of [draft.inReplyTo, draft.forwarding]) {
        const holders = id ? cache.accountsWith(String(id)) : []
        if (holders.length && holders.every((holder) => left.has(holder))) ai.allow(holders[0])
      }
      // Without a quote in the draft, as with plain-text mail and no signature to tell it by, the reply is given the mail
      // it answers (or the forward the mail it passes on) from the copy on this Mac, in an account that may be read.
      const id = draft.inReplyTo || draft.forwarding
      if (id && !draft.quote && !draft.original) {
        const holder = cache.accountsWith(String(id)).find((a) => !left.has(a))
        const found = holder && cache.withMessageId(holder, String(id))
        if (found) draft.original = await textOf(sourceOf(holder), { accountId: holder, folder: found.folder, uid: found.uid }, 20_000).catch(() => '')
      }
    } catch (error) {
      return refuse(res, error)
    }
    const me = { name: account.name, email: draft.from || account.email }
    await streamed(res, 'write', async (signal, say) => {
      for await (const text of ai.ask({ ...writing(draft, me, ai.state().style), feature: 'write' }, signal)) say({ text })
    })
  })

  // A summary of a conversation, ⌘J while reading, or the answer to a question about it; see summary.js. A summary is
  // kept, and said again, `kept`, until the conversation has another message.
  app.post('/api/ai/summary', async (req, res) => {
    const { items = [], subject = '', question = '', before = [] } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to summarize.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((a) => a.id === items[0].accountId) ?? forAi()[0] ?? { email: '' }
    const key = keyOf(items)
    await streamed(res, 'summarize', async (signal, say) => {
      const kept = !question.trim() && cache.summaryOf(owner.id, key)
      if (kept) return say({ text: kept, kept: true })
      const messages = await Promise.all(items.map(async (m) => ({ ...m, text: await textOf(sourceOf(m.accountId), m).catch(() => m.snippet ?? '') })))
      let text = ''
      for await (const part of ai.ask({ ...summarizing({ subject, messages, question, before }, owner), feature: question.trim() ? 'ask about a conversation' : 'summarize', quick: !question.trim() }, signal)) {
        text += part
        say({ text: part })
      }
      if (!question.trim() && text.trim() && !signal.aborted) cache.saveSummary(owner.id, key, text.trim())
    })
  })

  // A message in the language the user reads, ⌘K → Translate this message: its own text, without what it quotes; see
  // translate.js.
  app.post('/api/ai/translate', async (req, res) => {
    const { item, subject = '', language = 'en' } = req.body ?? {}
    if (!item) return res.status(400).json({ error: t('There is no message to translate.') })
    try {
      ai.allow(String(item.accountId))
    } catch (error) {
      return refuse(res, error)
    }
    await streamed(res, 'translate', async (signal, say) => {
      const text = await textOf(sourceOf(item.accountId), item, TRANSLATE_LIMIT)
      if (!text.trim()) return say({ error: t('This message has no text to translate.') })
      for await (const part of ai.ask({ ...translating({ text, subject, language }), feature: 'translate', quick: true }, signal)) say({ text: part })
    })
  })

  // The tasks a conversation gives the user, ⌘J → Suggest tasks: [{ title, due }], for them to make or not; see summary.js.
  app.post('/api/ai/tasks', async (req, res) => {
    const { items = [], subject = '' } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to find tasks in.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((a) => a.id === items[0].accountId) ?? forAi()[0] ?? { email: '' }
    const messages = await Promise.all(items.map(async (m) => ({ ...m, text: await textOf(sourceOf(m.accountId), m).catch(() => m.snippet ?? '') })))
    const text = await ai.answer({ ...suggestingTasks({ subject, messages }, owner), feature: 'suggest tasks', quick: true, maxTokens: 1000 })
    res.json({ suggestions: tasksIn(text) })
  })

  // Ask your mail, ⌘J from the list: the searches the question became, the messages found ({ sources }), again with the
  // searches that followed from what those say ({ followed }), then the answer, naming them by number; see ask.js. Accounts
  // left out of AI are not searched.
  app.post('/api/ai/ask', async (req, res) => {
    const question = String(req.body?.question ?? '')
    if (!question.trim()) return res.status(400).json({ error: t('Ask something.') })
    try {
      ai.allow()
    } catch (error) {
      return refuse(res, error)
    }
    const accounts = forAi()
    const me = accounts[0] ?? { email: '' }
    const search = (query) => searchMail(accounts, query)
    const searchEvents = (query) => calendars.search(query, new Date(), { except: ai.state().left })
    const read = (list) => Promise.all(list.map(async (h) => ({ summary: h.summary, text: await textOf(sourceOf(h.summary.accountId), h.summary).catch(() => h.summary.snippet) })))
    await streamed(res, 'ask', async (signal, say) => {
      const queries = await searchesFor(question, accounts, { many: true, signal })
      const hits = await found(queries, search)
      // The events the same searches find, after the mail, as the answer numbers them.
      const events = calendarOn() ? eventsFound(queries, searchEvents) : []
      const followed = []
      const listed = () => [...hits.map((h) => ({ summary: h.summary, query: h.query })), ...events.map((e) => ({ event: e.event, query: e.query }))]
      say({ queries, sources: listed() })
      if (!hits.length && !events.length) return
      const messages = await read(hits)
      const sources = () => [...messages, ...events.map((e) => ({ event: calendars.event(e.event.id) ?? e.event }))]
      // What they say may point to more, such as a booking's code: searches that follow, while they find something new.
      const context = searchContext(accounts)
      for (let round = 0; round < FOLLOWS; round++) {
        const made = [...queries, ...followed]
        const more = followUps(await ai.answer({ ...following(question, made, sources(), { context }), quick: true, maxTokens: 4000, feature: 'ask: follow' }, signal), made)
        if (!more.length) break
        followed.push(...more)
        const newHits = await found(more, search, { before: hits, most: MORE })
        const newEvents = calendarOn() ? eventsFound(more, searchEvents, { before: events, most: MORE_EVENTS }) : []
        for (const query of more) log.aiTrace('followed', { query, messages: newHits.filter((h) => h.query === query).length, events: newEvents.filter((e) => e.query === query).length })
        if (!newHits.length && !newEvents.length) break
        hits.push(...newHits)
        events.push(...newEvents)
        messages.push(...(await read(newHits)))
        say({ queries, followed, sources: listed() })
      }
      log.aiTrace('answering from', { messages: hits.length, events: events.length })
      for await (const text of ai.ask({ ...answering(question, sources(), me), feature: 'ask' }, signal)) say({ text })
    })
  })

  /** The accounts AI may read, all but those left out in Settings → AI. */
  const forAi = () => {
    const left = new Set(ai.state().left)
    return listAccounts().filter((a) => !left.has(a.id))
  }

  /** The mail a search finds in `accounts`, every folder but Spam and Trash unless it says in:, newest first. */
  const searchMail = async (accounts, query) => {
    const expanded = await withTaskMail(query)
    return (await Promise.all(accounts.map((a) => sourceOf(a.id).search('INBOX', expanded, false).then((r) => r.messages ?? [], () => []))))
      .flat()
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  /**
   * What the model is told of the mail in `accounts` to search it (ask.js `contextOf`): whom they have most mail with,
   * from the copy on this Mac, but in Spam, Trash and Drafts; their own folders; the calendars shown; the saved searches.
   */
  function searchContext(accounts) {
    const own = new Set(accounts.map((a) => a.email.toLowerCase()))
    const people = new Map()
    const count = (p) => {
      const address = p?.address?.toLowerCase()
      if (!address || own.has(address)) return
      const known = people.get(address) ?? { name: '', address, count: 0 }
      if (!known.name && p.name?.trim()) known.name = p.name.trim()
      known.count++
      people.set(address, known)
    }
    const folders = []
    for (const account of accounts) {
      const listed = cache.folderList(account.id) ?? []
      folders.push(...listed.filter((f) => !f.role).map((f) => f.path))
      const skip = listed.filter((f) => ['spam', 'trash', 'drafts'].includes(f.role)).map((f) => f.path)
      for (const m of cache.correspondence(account.id, skip)) own.has(m.from?.address?.toLowerCase()) ? m.to.forEach(count) : count(m.from)
    }
    return contextOf({
      me: accounts.map((a) => ({ name: a.name, email: a.email })),
      people: [...people.values()].sort((a, b) => b.count - a.count),
      folders,
      calendars: calendarOn() ? calendars.list().filter((c) => !c.hidden && !ai.state().left.includes(c.source)).map((c) => c.name) : [],
      searches: (settings().searches ?? []).map((s) => ({ name: s.name, query: s.query })),
    })
  }

  /**
   * The searches for what someone wants, in two rounds with the quick model (see ask.js): searches to try, which run on
   * the mail of `accounts` and the calendars, and then, from what they found, the ones to keep: one, or with `many` up to three.
   */
  async function searchesFor(question, accounts, { many = false, signal } = {}) {
    const context = searchContext(accounts)
    // A few lines of searches, but models that think first (Claude 5's, Gemini's, OpenAI's reasoning ones) count their
    // thinking against this too, and with too little write nothing.
    const asked = { quick: true, maxTokens: 4000 }
    const tries = queriesIn(await ai.answer({ ...querying(question, { context, reading: understood(question).query }), ...asked, feature: many ? 'ask: search' : 'search' }, signal))
    log.aiTrace(many ? 'asked' : 'searched', { question })
    if (!tries.length) return []
    const tried = await Promise.all(tries.map(async (query) => ({ query, mail: await searchMail(accounts, query), events: calendarOn() ? calendars.search(query, new Date(), { except: ai.state().left }) : [] })))
    for (const { query, mail, events } of tried) log.aiTrace('tried', { query, messages: mail.length, events: events.length })
    const kept = queriesIn(await ai.answer({ ...refining(question, tried, { many, context }), ...asked, feature: many ? 'ask: search again' : 'search again' }, signal), many)
    const searches = kept.length ? kept : tries.slice(0, many ? 3 : 1)
    log.aiTrace('kept', { searches })
    return searches
  }

  // Search as you'd say it: `?` and words in the search field, as one search in Dispatch's words, which the model writes
  // from what searches it tries find (searchesFor). With AI off, or when its provider can't be reached, said.js reads the
  // words on this Mac instead.
  app.post('/api/ai/query', async (req, res) => {
    const text = String(req.body?.text ?? '')
    if (!ai.state().ready) return res.json({ query: understood(text).query, by: 'words' })
    try {
      const [query] = await searchesFor(text, forAi())
      res.json({ query: query ?? understood(text).query, by: 'ai' })
    } catch (error) {
      log.warn('ai: could not turn words into a search', { error })
      res.json({ query: understood(text).query, by: 'words' })
    }
  })

  // Dictation, ⌘D: Settings → Writing → Dictation, what it needs first, and the sessions that hear the page's audio; see
  // voice.js. GET asks Apple's recognition, where there is the helper for it, how it stands.
  app.get('/api/voice', async (req, res) => {
    await voice.appleStatus()
    res.json(voice.state())
  })
  app.put('/api/voice', (req, res) => res.json(voice.change(req.body)))

  // The speech provider's models, which shows that the key works.
  app.post('/api/voice/check', async (req, res) => {
    try {
      res.json({ models: await voice.providerModels() })
    } catch (error) {
      res.status(400).json({ error: error.message })
    }
  })

  // The microphone, which the system asks for the first time, where it asks; then, for Apple's recognition before
  // macOS 26 (SFSpeechRecognizer), speech recognition, which macOS asks for once too; SpeechAnalyzer needs no such
  // permission. Each 'granted', 'denied', 'restricted' or 'not-determined'.
  app.post('/api/voice/microphone', async (req, res) => {
    const microphone = desktop?.microphone ? await desktop.microphone() : 'granted'
    let recognition = null
    if (microphone === 'granted' && voice.state().engine === 'apple') {
      const status = await voice.appleStatus()
      if (status?.engine === 'recognizer') recognition = status.authorized === 'notDetermined' ? await voice.authorize() : status.authorized
    }
    res.json({ microphone, recognition })
  })

  // The system's settings for the microphone, or on a Mac for speech recognition, where it was refused.
  app.post('/api/voice/system-settings', (req, res) => {
    desktop?.microphoneSettings?.(req.body?.what === 'recognition' ? 'recognition' : 'microphone')
    res.json({})
  })

  // Removes one of Whisper's models from this computer, as Settings does.
  app.delete('/api/voice/models/:model', (req, res) => {
    whisper.remove(req.params.model)
    res.json(voice.state())
  })

  // Downloads Whisper's model ({ model }) or Apple's for a language ({ language }): { progress } lines, then { done }.
  app.post('/api/voice/download', async (req, res) => {
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    res.type('application/x-ndjson')
    const say = (part) => !res.writableEnded && res.write(`${JSON.stringify(part)}\n`)
    let last = 0
    try {
      await voice.download(req.body ?? {}, (progress) => progress - last >= 0.01 && say({ progress: (last = progress) }), stop.signal)
      say({ done: true })
    } catch (error) {
      if (!stop.signal.aborted) (log.warn('voice: could not download', { error }), say({ error: error.message }))
    }
    res.end()
  })

  // A session: { id, engine, language }, then what is heard, a line each ({ volatile }, { final }, { notice }, { error }),
  // and { stopped } once it ends. The page posts its audio to /api/voice/:id/audio as it comes, and /stop when it stops;
  // dropping this request drops the session.
  app.post('/api/voice/listen', async (req, res) => {
    const say = (part) => !res.writableEnded && res.write(`${JSON.stringify(part)}\n`)
    let started
    try {
      started = voice.listen(req.body ?? {}, say)
    } catch (error) {
      return res.status(error.status ?? 400).json({ error: error.message, ...(error.needs && { needs: error.needs }) })
    }
    res.type('application/x-ndjson')
    res.on('close', () => started.session.abort())
    say({ id: started.id, engine: started.engine, language: started.language })
    const reason = await started.session.ended
    say({ stopped: reason })
    res.end()
  })

  app.post('/api/voice/:id/audio', express.raw({ type: () => true, limit: '4mb' }), (req, res) => {
    const session = voice.sessionOf(req.params.id)
    if (!session) return res.status(404).json({ error: t('Dictation has stopped.') })
    if (Buffer.isBuffer(req.body) && req.body.length) session.write(req.body)
    res.json({})
  })

  app.post('/api/voice/:id/stop', (req, res) => {
    voice.sessionOf(req.params.id)?.end(req.body?.reason === 'silence' ? 'silence' : 'stopped')
    res.json({})
  })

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
    await schedule.leaving().catch((error) => log.error('schedule: could not send what was held, as Dispatch quit', { error }))
    await Promise.all([sync.stopAll(), mail.closeAll()])
  }
  return { url: `http://127.0.0.1:${listeningPort}/?token=${token}`, shortcutsKey, broadcast, tell, toWindow, move, mailAction, snoozeReminder, taskAction, close, holding: schedule.holding }
}

let written = { at: 0, addresses: new Set() }

/** Whom the user has written to, from the Sent folders of every account in the copy, worked out again after a sync changed it. */
/** The Keychain's identity with the certificate whose SHA-256 is `id`, with the chain its certificates make, as smime.js takes it. */
async function keychainIdentity(id) {
  const [found, others] = await Promise.all([keychain.identities(), keychain.certificates()])
  const leaf = found.find((der) => createHash('sha256').update(der).digest('hex') === id)
  if (!leaf) throw Object.assign(new Error(t('That certificate isn’t in the Keychain any more.')), { status: 404 })
  const problem = keychainProblem(leaf)
  if (problem) throw Object.assign(new Error(t('That certificate {problem}.', { problem })), { status: 400 })
  return { certificates: [leaf, ...chainFrom(leaf, others)], key: null, ...describeCertificate(leaf) }
}

function writtenTo() {
  if (!cache.isOpen()) return new Set()
  if (written.at) return written.addresses
  const places = listAccounts().flatMap((a) => (cache.folderList(a.id) ?? []).filter((f) => f.role === 'sent').map((f) => ({ account: a.id, path: f.path })))
  written = { at: Date.now(), addresses: cache.recipients(places) }
  return written.addresses
}

/** The most messages of an account that acting on everything a view or search has takes (/api/every). */
const EVERY = 10000

/** How recent mail that came while the inbox was not watched must be to be told of: ten minutes. */
const LATE_NEWS = 10 * 60_000

/** A job's time, which must be one Date can read, or it would never come due. */
/** The refusal for a request whose body is not what the app sends: a 400, in place of a TypeError's 500. */
const misfit = () => Object.assign(new Error(t('That isn’t something Dispatch can use.')), { status: 400 })

const isTime = (at) => typeof at === 'string' && !Number.isNaN(Date.parse(at))

/**
 * Runs `work` for every account, or source, at once; one that fails reports its error and leaves the others' results.
 * The UI asks again every minute, so an account that keeps failing the same way is logged when it starts and when it stops.
 */
function perAccount(what, accounts, work) {
  return Promise.all(
    accounts.map(async (account) => {
      const key = `${what} ${account.id}`
      try {
        const result = await work(account)
        if (log.recovered(key)) log.info(`${what}: working again`, { account: account.id })
        return result
      } catch (e) {
        log.failing(key, `${what}: failed`, { account: account.id, error: e })
        return { accountId: account.id, email: account.email, error: e.message }
      }
    }),
  )
}

/**
 * Saves a draft in its account's Drafts folder, in place of the version saved before (`saved`), and says where it is now.
 * A draft moved to another account by its From line leaves the old account's Drafts once it is safe in the new one's.
 */
async function saveToDrafts({ saved, kept: _, ...draft }) {
  const account = getAccount(draft.accountId)
  const raw = await smtp.compose(account, draft, { forDrafts: true })
  const location = await mail.saveDraft(account, raw, saved?.accountId === account.id ? saved : null)
  if (saved && saved.accountId !== account.id) await mail.discardDraft(getAccount(saved.accountId), saved).catch(couldNotDiscard(saved))
  // The copy of Drafts takes it, which tells the list the conversation it answers has a draft now.
  sync.soon(account, location.folder)
  return { accountId: account.id, ...location }
}

// The saves of each draft, by the ID it is kept by, one after another: each goes in place of the copy the one before made,
// though the composer that asked for it, or the window it was in, may have closed before hearing where that copy is.
const drafting = new Map() // kept ID → the newest save, resolving to where its copy is, or to nothing when it failed

/** Saves `draft` to Drafts once the saves of it before have gone, in place of the newest copy they made. */
function saveDraft(draft) {
  const id = draft.kept
  if (!id) return saveToDrafts(draft)
  const before = drafting.get(id)
  const save = (before ?? Promise.resolve(null)).then((newest) => saveToDrafts({ ...draft, saved: newest ?? draft.saved }))
  drafting.set(
    id,
    save.catch(() => before ?? null),
  )
  return save
}

/** Where the newest copy of a draft is, once the saves of it under way have gone: `saved`, unless one made another. */
async function newestCopy(id, saved) {
  const newest = id && (await drafting.get(id))
  if (id) drafting.delete(id)
  return newest ?? saved ?? null
}

/** Logs a saved draft that could not be deleted, which leaves a stale copy in Drafts. */
const couldNotDiscard = (saved) => (error) => log.warn('drafts: could not delete the saved draft', { account: saved.accountId, folder: saved.folder, error })

/** An account as the UI sees it, without its servers. */
// `calendar` is the address of the account's calendars, once they are shown; `tasks`, there once a Google or Microsoft
// account's tasks are.
// With the addresses its S/MIME certificate and its PGP key are for, and whether they sign new mail, which the composer
// starts from.
const shown = ({ id, kind, via, sendRefused, sendsOnBehalf, name, email, label, color, calendar, tasks }) => {
  const [smime, pgp] = [smimeInfo(id), pgpInfo(id)]
  return {
    id,
    kind,
    ...(via && { via }),
    ...(sendRefused && { sendRefused }),
    ...(sendsOnBehalf && { sendsOnBehalf }),
    name,
    email,
    label,
    color,
    calendar: calendar?.url ?? null,
    ...(tasks && { tasks: true }),
    smime: smime && { addresses: smime.addresses, sign: smime.sign },
    pgp: pgp && { addresses: pgp.addresses, sign: pgp.sign },
  }
}

const servers = (account) => ({ account: account.id, kind: account.kind, imap: `${account.imap?.host}:${account.imap?.port}`, smtp: `${account.smtp?.host}:${account.smtp?.port}` })

/** Conversations, { items, ids, threadId } each, with the messages the list had not loaded, from the folder of their first item. */
const withRest = (threads) => Promise.all(threads.map(async (t) => ({ ...t, items: [...t.items, ...(await restOf([t], () => [t.items[0].folder]))] })))

/** Runs `work` once per source and folder for the messages `items` names, and returns what each run returned. */
async function byFolder(items, work) {
  const results = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    results.push(await work(sourceOf(group[0].accountId), group[0].folder, group))
  }
  return results
}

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

