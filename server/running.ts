import { findAccount, getAccount, listAccounts } from './accounts/accounts.ts'
import { onShown, showWhatIsAllowed } from './allowed.ts'
import { startArrivals } from './arrivals.ts'
import { BIRTHDAYS } from './calendar/birthdays.ts'
import { linkBookedEvents, readBookings } from './bookings/booked.ts'
import { startBooking } from './calendar/bookingapp.ts'
import * as calendars from './calendar/calendars.ts'
import * as writing from './calendar/writing.ts'
import { contactGroups } from './contacts/groups.ts'
import { mailChanged as groupsLearntAgain } from './contacts/groupAddresses.ts'
import * as contactLinks from './contacts/links.ts'
import { keepContactsCurrent } from './contacts/pictures.ts'
import { onSavedNamesChanged } from './contacts/saved-names.ts'
import * as peopleWriting from './contacts/writing.ts'
import * as fetching from './feeds/fetching.ts'
// Adds the feeds to the mail sources.
import './feeds/source.ts'
import { FEEDS } from './mail/listed.ts'
import * as link from './link.ts'
import * as log from './log.ts'
import * as blocking from './mail/block.ts'
import * as mailFolders from './mail/folders.ts'
import { handable } from './mail/handedJobs.ts'
import * as kept from './mail/kept.ts'
import { foldersChanged } from './mail/folderpaths.ts'
import * as outbox from './mail/outbox.ts'
import { mailGuests, saveDraft, sendNow } from './mail/outgoing.ts'
import * as schedule from './mail/schedule.ts'
import * as sync from './mail/sync.ts'
import { trimMail, trimOriginals } from './mail/mailKeptSince.ts'
import { onOriginals } from './mail/syncBeyondHeaders.ts'
import { writtenChanged } from './mail/written.ts'
import * as reach from './net/reach.ts'
import { withGroups, withTasks } from './query.ts'
import { isOn, settings } from './settings.ts'
import { startReminding } from './system/reminding.ts'
import * as spotlight from './system/spotlight.ts'
import * as reading from './tasks/reading.ts'
import * as appleReminders from './tasks/reminders.ts'
import * as syncing from './tasks/syncing.ts'
import * as waiting from './tasks/waiting.ts'
import { t } from './text/words.ts'
import { draftName } from './mail/sending.ts'
import { reputation } from './trust/reputation.ts'
import { resumeEvery } from './queue.ts'
import type { SavedSearch, Settings } from './api/settings.js'
import type { Broadcast, ServerEvent, Tell } from './events.js'

type Arrivals = Parameters<typeof startArrivals>[0]
type Reminders = Parameters<typeof startReminding>[0]

/** startServer's callbacks (documented there), and how it sends to the windows. */
export type Running = Pick<Arrivals, 'onBadge' | 'onNewMail' | 'onRead'> &
  Pick<Reminders, 'onReminder' | 'onTaskReminder' | 'onTasksDue'> & {
    broadcast: Broadcast
    tell: Tell
    onAlert?: (text: string) => unknown
    /** A Dispatch server, which shows what the linked Mac shows. */
    bookingPages: boolean
    keepCache?: boolean
  }

/**
 * Starts what runs while the server does, an area at a time, and says what follows what between them. Returned is what
 * the routes and the app ask of it.
 */
export function startRunning({ broadcast, tell, onAlert, onBadge, onNewMail, onRead, onReminder, onTaskReminder, onTasksDue, bookingPages, keepCache }: Running) {
  const arrivals = startArrivals({
    broadcast,
    onNewMail,
    onRead,
    onBadge,
    withSplitMail: (searches) => withSplitMail(searches),
    calendarNews: (accountId) => calendarNews(accountId),
    showWhatIsAllowed: (account) => bookingPages || showWhatIsAllowed(account),
  })
  const { mailChanged, watchAll } = arrivals

  /** Sends the windows what an area tells: changed mail is counted again, and an alert reaches the app as well. */
  const relay = (event: ServerEvent) => {
    if (event.type === 'mail') mailChanged(event.accountId)
    else broadcast(event)
    if (event.type === 'notice' && event.alert) onAlert?.(event.text)
  }
  const notice = (text: string, alert?: boolean) => relay({ type: 'notice', text, ...(alert && { alert }) })

  const linkBookings = () => void linkBookedEvents().catch((error) => log.warn('calendars: could not link events to their mail', { error }))
  const calendarChanged = () => (broadcast({ type: 'calendar' }), linkBookings())

  /** Fetches `id`'s calendars now (all of them without one), and tells the windows if that changed any. */
  const calendarNews = (id?: string, options?: { list: boolean }) =>
    isOn('calendar') &&
    calendars
      .refreshNow(id, options)
      .then((changed) => changed && calendarChanged())
      .catch((error) => log.warn('calendars: could not fetch', { account: id, error }))

  // Each `fetch…` starts or stops an area's fetching as Settings has it now.

  // Feeds' items appear as mail without notifications.
  const fetchFeeds = () => (isOn('feeds') ? fetching.start(() => broadcast({ type: 'mail', accountId: FEEDS })) : fetching.stop())
  const fetchReputation = () => reputation().start(settings().linkSafety === true, () => broadcast({ type: 'link-safety' }))
  const fetchCalendars = () => (isOn('calendar') ? (calendars.start(calendarChanged), linkBookings()) : calendars.stop())

  const fetchTasks = () => {
    // `renamed`: temporary IDs of tasks created in the copy first, mapped to the IDs their servers assigned.
    if (isOn('tasks')) syncing.start((renamed) => broadcast({ type: 'tasks', ...(renamed && { renamed }) }))
    else syncing.stop()
    syncing.showReminders(isOn('tasks') && appleReminders.shown()).catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
  }

  const restart = (changes: Partial<Settings>) => {
    // Keeping mail longer fetches the text and HTML of older mail on the next syncs; shorter deletes the older mail.
    if ('keepMail' in changes) (trimMail(), listAccounts().forEach(sync.everything), spotlight.soon())
    if ('keepOriginals' in changes) (trimOriginals(), listAccounts().forEach(sync.everything))
    if ('spotlight' in changes) spotlight.update()
    // Feeds' folders and unread counts are listed only while feeds are on.
    if ('feeds' in changes) (fetchFeeds(), broadcast({ type: 'folders', accountId: FEEDS }), broadcast({ type: 'mail', accountId: FEEDS }))
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('tasks' in changes) fetchTasks()
    // Inbox splits are saved searches and are counted separately; the Dock count leaves out the quiet ones, and accounts left out of notifications.
    if ('badge' in changes || 'searches' in changes || 'notifications' in changes) arrivals.recount()
  }

  // Expands has:task into the Message-IDs of mail that open tasks came from (finds nothing with Tasks off), and a contact
  // group's name in from:, to:, cc:, bcc: or with: into its members.
  const withTaskMail = async (query: string) => withGroups(withTasks(query, isOn('tasks') ? reading.mailWithTasks() : []), await contactGroups().catch(() => []))
  // Saved searches with their split queries expanded, which the copy's lists and counts need just like search does.
  const withSplitMail = (searches: SavedSearch[] = []) => Promise.all(searches.map(async (search) => (search.split && search.query ? { ...search, query: await withTaskMail(search.query) } : search)))

  function startCalendar() {
    fetchCalendars()
    // The server an event's change reaches then has the guests mailed.
    writing.onWrite({ changed: broadcast, notice, mailGuests })
    startBooking({ broadcast })
  }

  function startPeople() {
    // A changed birthday shows in the calendar at once.
    peopleWriting.onWrite({ changed: (event) => (broadcast(event), calendarNews(BIRTHDAYS, { list: true })), notice })
    peopleWriting.resume()
    contactLinks.start()
    blocking.check()
  }

  function startTasks() {
    waiting.onWrite({ notice })
    fetchTasks()
  }

  function startMail() {
    // A sync may have brought in sent mail, so whom the user wrote to is worked out again.
    if (keepCache) {
      sync.start((accountId) => {
        writtenChanged()
        groupsLearntAgain()
        mailChanged(accountId)
        spotlight.soon()
      })
      onOriginals((account, path, uids) => isOn('calendar') && void readBookings(account, path, uids))
      spotlight.soon(5_000)
    }
    watchAll()
    mailFolders.onFoldersChanged((accountId) => broadcast({ type: 'folders', accountId }))
    onSavedNamesChanged(() => listAccounts().forEach((account) => broadcast({ type: 'mail', accountId: account.id })))
    if (isOn('people')) keepContactsCurrent()

    // Locally kept drafts that Drafts rejected, or that were open when Dispatch quit, are saved to Drafts once possible.
    kept.start(saveDraft, (saved) => {
      broadcast({ type: 'kept' })
      const name = draftName(saved.draft)
      // A draft left open at quit was still being written; mail held for undo belongs to the schedule and is sent.
      tell({ type: 'notice', text: saved.quit ? t('{name}, still open when Dispatch quit, is in Drafts, not sent.', { name }) : t('{name} is in Drafts now.', { name }) })
    })

    // When linked to a Dispatch server, jobs it can run wait here until handed over (link.ts).
    schedule.start((event) => (relay(event), event.type === 'scheduled' && link.soon()), { leave: (job) => link.linked() && handable(job), send: sendNow })
    // What the linked server tells is told as if this Mac had: a booking made or cancelled there shows in the calendar at once.
    link.start((event) => (relay(event), event.type === 'notice' && event.booking && calendarNews()))

    outbox.start((event) => {
      // A folder rename or delete has reached the server: filters follow it.
      if (event.type === 'folders' && 'moved' in event) {
        const { moved } = event
        Promise.resolve()
          .then(() => foldersChanged(getAccount(event.accountId), moved))
          .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
        return
      }
      // The server refused a queued change or it was cancelled: resync the folders named and, if asked, the folder list.
      if (event.type === 'refused') {
        const account = findAccount(event.accountId)
        if (!account) return
        if (event.relist) mailFolders.folders(account).catch(() => {})
        for (const path of event.folders) sync.soon(account, path, { heard: true })
        return
      }
      relay(event)
    })
    reach.onChange((accountId, up) => up && (schedule.resume(accountId), resumeEvery()))
  }

  onShown({ changed: broadcast })
  fetchFeeds()
  fetchReputation()
  startCalendar()
  startPeople()
  startTasks()
  const { snoozeReminder } = startReminding({ onReminder, onTaskReminder, onTasksDue })
  startMail()

  return { ...arrivals, calendarNews, snoozeReminder, restart, withSplitMail, withTaskMail }
}
