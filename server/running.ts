import { findAccount, getAccount, listAccounts } from './accounts/accounts.ts'
import { onArrival } from './accounts/adding.ts'
import { onShown, showWhatIsAllowed } from './allowed.ts'
import { startArrivals } from './arrivals.ts'
import { linkBookedEvents, readBookings } from './bookings/booked.ts'
import { dropReplacedByGmail } from './calendar/links.ts'
import { startBooking } from './calendar/bookingapp.ts'
import * as calendars from './calendar/calendars.ts'
import * as writing from './calendar/writing.ts'
import { settlePlanSettings, startPlanSettings } from './calendar/planSettings.ts'
import { rescheduleSoon, startRescheduling } from './calendar/rescheduling.ts'
import { contactGroups } from './contacts/groups.ts'
import { mailChanged as groupsLearntAgain } from './contacts/groupAddresses.ts'
import * as contactLinks from './contacts/links.ts'
import { keepContactsCurrent } from './contacts/pictures.ts'
import { onSavedNamesChanged } from './contacts/saved-names.ts'
import * as peopleWriting from './contacts/writing.ts'
import * as fetching from './feeds/fetching.ts'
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
import { vipGroup, withGroups, withTasks } from './query.ts'
import { isOn, settings, updateSettings } from './settings.ts'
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
import type { SavedSearch, SettingsChange } from './api/settings.ts'
import type { Broadcast, ServerEvent, Tell } from './events.ts'
import { SECOND_MS, hereZone } from './text/dates.ts'
import { dayIn } from './text/zones.ts'

type Arrivals = Parameters<typeof startArrivals>[0]
type Reminders = Parameters<typeof startReminding>[0]

export type Running = Pick<Arrivals, 'onBadge' | 'onNewMail' | 'onRead'> &
  Pick<Reminders, 'onReminder' | 'onTaskReminder' | 'onTasksDue'> & {
    broadcast: Broadcast
    tell: Tell
    onAlert?: (text: string) => unknown
    bookingPages: boolean
    keepCache?: boolean
  }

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

  const relay = (event: ServerEvent) => {
    if (event.type === 'mail') mailChanged(event.accountId)
    else broadcast(event)
    if (event.type === 'notice' && event.alert) onAlert?.(event.text)
  }
  const notice = (text: string, alert?: boolean) => relay({ type: 'notice', text, ...(alert && { alert }) })

  const tidyBookings = () => {
    linkBookedEvents().catch((error) => log.warn('calendars: could not link events to their mail', { error }))
    dropReplacedByGmail().catch((error) => log.warn('calendars: could not drop events Gmail made again', { error }))
  }
  const calendarChanged = () => (broadcast({ type: 'calendar' }), tidyBookings(), settlePlanSettings())

  const fetchedOrLogged = (fetched: Promise<boolean>, account?: string) => fetched.catch((error) => log.warn('calendars: could not fetch', { account, error }))
  const calendarNews = (id?: string) => isOn('calendar') && fetchedOrLogged(calendars.refreshNow(id), id)
  const birthdayNews = () => isOn('calendar') && fetchedOrLogged(calendars.refreshBirthdays())

  const fetchFeeds = () => (isOn('feeds') ? fetching.start(() => broadcast({ type: 'mail', accountId: FEEDS })) : fetching.stop())
  const fetchReputation = () => reputation().start(settings().linkSafety, () => broadcast({ type: 'link-safety' }))
  const fetchCalendars = () => (isOn('calendar') ? (calendars.start(), tidyBookings()) : calendars.stop())

  const fetchTasks = () => {
    if (isOn('tasks')) syncing.start()
    else syncing.stop()
    syncing.showReminders(isOn('tasks') && appleReminders.shown()).catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
  }

  const restart = (changes: SettingsChange) => {
    if ('keepMail' in changes) (trimMail(), listAccounts().forEach(sync.everything), spotlight.soon())
    if ('keepOriginals' in changes) (trimOriginals(), listAccounts().forEach(sync.everything))
    if ('spotlight' in changes) spotlight.update()
    if ('feeds' in changes) (fetchFeeds(), broadcast({ type: 'folders', accountId: FEEDS }), broadcast({ type: 'mail', accountId: FEEDS }))
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('planCalendar' in changes) updateSettings({ planMovesFrom: new Date().toISOString() })
    else if ('planMoves' in changes) updateSettings({ planMovesFrom: dayIn(Date.now(), hereZone()) })
    if (['calendar', 'planCalendar', 'planMoves', 'planMoveHours'].some((key) => key in changes)) rescheduleSoon()
    if ('planCalendar' in changes || 'planBatches' in changes) broadcast({ type: 'plan' })
    if (['calendar', 'planCalendar', 'planBatches'].some((key) => key in changes)) settlePlanSettings()
    if ('tasks' in changes) fetchTasks()
    if ('badge' in changes || 'searches' in changes || 'notifications' in changes) arrivals.recount()
  }

  const withTaskMail = async (query: string) =>
    withGroups(withTasks(query, isOn('tasks') ? reading.mailWithTasks() : []), [...(await contactGroups().catch(() => [])), vipGroup(settings().notifications.vips)])
  const withSplitMail = (searches: SavedSearch[]) => Promise.all(searches.map(async (search) => (search.split && search.query ? { ...search, query: await withTaskMail(search.query) } : search)))

  function startCalendar() {
    calendars.onCalendarsChanged({ changed: calendarChanged })
    fetchCalendars()
    writing.onWrite({ changed: (event) => (broadcast(event), settlePlanSettings()), notice, mailGuests })
    startRescheduling((text) => notice(text, true))
    startPlanSettings()
    startBooking({ broadcast })
  }

  function startPeople() {
    peopleWriting.onWrite({ changed: (event) => (broadcast(event), birthdayNews()), notice })
    peopleWriting.resume()
    contactLinks.start()
    blocking.check()
  }

  function startTasks() {
    waiting.onWrite({ notice, changed: (renamed) => broadcast({ type: 'tasks', ...(renamed && { renamed }) }) })
    fetchTasks()
  }

  function startMail() {
    if (keepCache) {
      sync.start((accountId) => {
        writtenChanged()
        groupsLearntAgain()
        mailChanged(accountId)
        spotlight.soon()
      })
      onOriginals((account, path, uids) => isOn('calendar') && void readBookings(account, path, uids))
      spotlight.soon(5 * SECOND_MS)
    }
    watchAll()
    onArrival({ watch: watchAll })
    mailFolders.onFoldersChanged((accountId) => broadcast({ type: 'folders', accountId }))
    onSavedNamesChanged(() => listAccounts().forEach((account) => broadcast({ type: 'mail', accountId: account.id })))
    if (isOn('people')) keepContactsCurrent()

    kept.start(saveDraft, (saved) => {
      broadcast({ type: 'kept' })
      const name = draftName(saved.draft)
      tell({ type: 'notice', text: saved.quit ? t('{name} was still open when Dispatch quit. It is in Drafts.', { name }) : t('{name} is in Drafts now.', { name }) })
    })

    schedule.start((event) => (relay(event), event.type === 'scheduled' && link.soon()), { leave: (job) => link.linked() && handable(job), send: sendNow })
    link.start((event) => (relay(event), event.type === 'notice' && event.booking && calendarNews()))

    outbox.start((event) => {
      if (event.type === 'folders' && 'moved' in event) {
        const { moved } = event
        Promise.resolve()
          .then(() => foldersChanged(getAccount(event.accountId), moved))
          .catch((error) => log.warn('mailbox: could not follow a folder changed offline', { account: event.accountId, error }))
        return
      }
      if (event.type === 'refused') {
        const account = findAccount(event.accountId)
        if (!account) return
        if (event.relist) mailFolders.listFolders(account).catch(() => {})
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
