import { CalendarDays, CircleCheck, Inbox, Rss, Users, type LucideIcon } from 'lucide-react'
import { FEEDS } from '../../../server/mail/listed.ts'
import { t } from '../i18n'
import { inOrder } from '../order'
import { byId, type Place } from '../../../server/keys.ts'
import type { View } from './view'
import { feedName, folderName, roleName } from '../mail/folders'
import type { Folder } from '../../../server/api/mail.js'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'
import { sectionOn, type SectionId } from '../../../server/sections.ts'

/** A hint in the window's key bar: a label with shortcut IDs from server/keys.ts, or a fixed key (`pressed`). */
export type Hint = { label: string; ids?: string[]; pressed?: string }

export type Section = {
  id: SectionId
  label: string
  icon: LucideIcon
  /** ID of the "go to" shortcut (G plus a key), as `goTo` names it. */
  shortcut: string
  /** Label of the palette command that opens it in a new window; absent when it has no link of its own. */
  inWindow?: string
  /** What is said when it is asked for while Settings → Sections has it off; Mail is always on. */
  off?: string
  hints: Hint[]
}

const hint = (label: string, ...ids: string[]): Hint => ({ label, ids })
const pressed = (label: string, key: string): Hint => ({ label, pressed: key })
// Every key bar starts with the palette and ends with the shortcuts sheet.
const COMMANDS = hint(phrase('Commands'), 'palette')
const SHORTCUTS = hint(phrase('Shortcuts'), 'shortcuts')

/** All sections in rail order. */
export const SECTIONS: Section[] = [
  {
    id: 'mail',
    label: phrase('Mail'),
    icon: Inbox,
    shortcut: 'mail',
    hints: [COMMANDS, hint(phrase('Compose'), 'compose'), hint(phrase('Done'), 'done'), hint(phrase('Snooze'), 'snooze'), hint(phrase('Select'), 'select'), hint(phrase('Undo'), 'undo'), hint(phrase('Search'), 'search'), SHORTCUTS],
  },
  {
    id: 'calendar',
    label: phrase('Calendar'),
    icon: CalendarDays,
    shortcut: 'calendar',
    inWindow: phrase('Calendar in a new window'),
    off: phrase('The calendar is off: Settings → Sections turns it on.'),
    hints: [
      COMMANDS,
      hint(phrase('Back, ahead'), 'calendar-back', 'calendar-ahead'),
      hint(phrase('Today'), 'calendar-today'),
      hint(phrase('Events'), 'calendar-next', 'calendar-previous'),
      hint(phrase('Day, week, month, agenda'), 'calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda'),
      hint(phrase('New event'), 'calendar-new'),
      SHORTCUTS,
    ],
  },
  {
    id: 'tasks',
    label: phrase('Tasks'),
    icon: CircleCheck,
    shortcut: 'tasks',
    inWindow: phrase('Tasks in a new window'),
    off: phrase('Tasks are off: Settings → Sections turns them on.'),
    hints: [
      COMMANDS,
      hint(phrase('New task'), 'task-new'),
      hint(phrase('Done'), 'task-done'),
      hint(phrase('Another day'), 'task-due'),
      hint(phrase('Star'), 'task-important'),
      hint(phrase('Select'), 'task-select'),
      hint(phrase('Actions'), 'task-menu'),
      pressed(phrase('Make a step'), 'Tab'),
      hint(phrase('Search'), 'task-find'),
      SHORTCUTS,
    ],
  },
  {
    id: 'people',
    label: phrase('People'),
    icon: Users,
    shortcut: 'contacts',
    inWindow: phrase('People in a new window'),
    off: phrase('People are off: Settings → Sections turns them on.'),
    hints: [COMMANDS, hint(phrase('New contact'), 'people-new'), hint(phrase('All mail'), 'people-open'), hint(phrase('Select'), 'people-select'), hint(phrase('Actions'), 'people-menu'), hint(phrase('Search'), 'people-search'), SHORTCUTS],
  },
  {
    id: 'feeds',
    label: phrase('Feeds'),
    icon: Rss,
    shortcut: 'feeds',
    inWindow: phrase('Feeds in a new window'),
    off: phrase('Feeds are off: Settings → Sections turns them on.'),
    // Feeds use Mail's keys; Done marks an item read.
    hints: [COMMANDS, hint(phrase('Subscribe'), 'compose'), hint(phrase('Mark read'), 'done'), hint(phrase('Star'), 'star'), hint(phrase('Open its page'), 'browser'), hint(phrase('Select'), 'select'), hint(phrase('Undo'), 'undo'), hint(phrase('Search'), 'search'), SHORTCUTS],
  },
]

/** The sections with a list of mail of their own. */
export type ListId = Extract<SectionId, 'mail' | 'feeds'>

/** The list a section shows and searches: Feeds their own, every other section Mail's. */
export const listOf = (section: SectionId): ListId => (section === 'feeds' ? 'feeds' : 'mail')

/** The account People's view is given, which is no account's. */
const CONTACTS = 'contacts'
/** People's view: the window shows People whenever it is shown. */
export const PEOPLE: View = { account: CONTACTS }

/** The section a view belongs to, by its account. */
export const sectionOf = (view: View): SectionId => (view.account === CONTACTS ? 'people' : view.account === FEEDS ? 'feeds' : 'mail')

/** The mail account a view is of; undefined for all accounts, the feeds and People. */
export const mailAccountOf = (view: View) => (sectionOf(view) === 'mail' ? view.account : undefined)

/** What the list shown is called: the search, People, its folder or feed, All feeds, a role across accounts, or the inbox or its split. */
export function listTitle({ searching, inContacts, inFeeds, folder, role, split }: { searching: boolean; inContacts: boolean; inFeeds: boolean; folder?: Folder; role?: string; split?: string }) {
  if (searching) return t('Search')
  if (inContacts) return t('People')
  if (folder) return inFeeds ? feedName(folder) : folderName(folder)
  if (inFeeds) return t('All feeds')
  return role ? roleName(role) : (split ?? t('Inbox'))
}

/** A window's title: its section, then the place in it that is shown ("Feeds – Unread"), or the section alone. */
export function windowTitle(id: SectionId, place = '') {
  const section = t(SECTIONS.find((s) => s.id === id)!.label)
  return place && place !== section ? `${section} – ${place}` : section
}

const LINKED: Record<SectionId, View | 'calendar' | 'tasks'> = { mail: {}, calendar: 'calendar', tasks: 'tasks', people: PEOPLE, feeds: { account: FEEDS } }

/** The view a section opens at, in the form `linkOf` takes. */
export const placeOf = (id: SectionId) => LINKED[id]

/** Where keys pressed in `section` work: a section's own place, or the mail list or a conversation being `reading`. */
const keyPlace = (section: SectionId, reading: boolean): Place =>
  section === 'calendar' || section === 'tasks' ? section : reading ? 'reading' : section === 'people' ? 'people' : 'list'

/** The places whose keys work now, first first: with the list `besideList` a conversation being read, the list's too. */
export function placesHere(section: SectionId, reading: boolean, besideList: boolean): Place[] {
  const place = keyPlace(section, reading)
  return place === 'reading' && besideList ? [place, 'list'] : [place]
}

/** What is said when a section turned off is asked for, by a link or a key: where to turn it on. */
export const offNotice = (id: SectionId) => t(SECTIONS.find((s) => s.id === id)!.off!)

/** The section turned off in `settings` that shortcut `id` is for, if any. */
export function turnedOffFor(id: string, settings: Settings): SectionId | undefined {
  const needs = byId.get(id)?.section
  return needs && !sectionOn(settings, needs) ? needs : undefined
}

const inRailOrder = (settings: Settings) => inOrder(SECTIONS, (s) => s.id, settings.sectionOrder)

/** Every section's ID in the rail's order, as dragged there; those not dragged yet keep theirs at the end. */
export const sectionOrder = (settings: Settings): SectionId[] => inRailOrder(settings).map((s) => s.id)

/** The sections that are on, in the rail's order. */
export const sectionsOn = (settings: Settings): Section[] => inRailOrder(settings).filter((s) => sectionOn(settings, s.id))
