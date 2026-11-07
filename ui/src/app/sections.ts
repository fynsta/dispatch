import { CalendarDays, CircleCheck, Inbox, Rss, Users, type LucideIcon } from 'lucide-react'
import { CONTACTS, FEEDS } from '../api'
import { t } from '../i18n'
import type { View } from '../mail/Sidebar'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'

/** Rail badge: `count` of items needing attention, or a `dot` when there is no number; `alert` draws it red; `label` is the tooltip and VoiceOver text. */
export type Badge = { count?: number; dot?: boolean; alert?: boolean; label: string }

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
    shortcut: 'inbox',
    hints: [COMMANDS, hint(phrase('Compose'), 'compose'), hint(phrase('Done'), 'done'), hint(phrase('Snooze'), 'snooze'), hint(phrase('Select'), 'select'), hint(phrase('Undo'), 'undo'), hint(phrase('Search'), 'search'), SHORTCUTS],
  },
  {
    id: 'calendar',
    label: phrase('Calendar'),
    icon: CalendarDays,
    shortcut: 'calendar',
    inWindow: phrase('Calendar in a new window'),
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
    hints: [COMMANDS, hint(phrase('New contact'), 'people-new'), hint(phrase('All mail'), 'people-open'), hint(phrase('Select'), 'people-select'), hint(phrase('Actions'), 'people-menu'), hint(phrase('Search'), 'people-search'), SHORTCUTS],
  },
  {
    id: 'feeds',
    label: phrase('Feeds'),
    icon: Rss,
    shortcut: 'feeds',
    inWindow: phrase('Feeds in a new window'),
    // Feeds use Mail's keys; Done marks an item read.
    hints: [COMMANDS, hint(phrase('Subscribe'), 'compose'), hint(phrase('Mark read'), 'done'), hint(phrase('Star'), 'star'), hint(phrase('Open its page'), 'browser'), hint(phrase('Select'), 'select'), hint(phrase('Undo'), 'undo'), hint(phrase('Search'), 'search'), SHORTCUTS],
  },
]

/** The sections shown in place of the list. */
export type Apart = Extract<SectionId, 'calendar' | 'tasks'>

/** The section shown. The calendar or Tasks (`apart`) replace the list; otherwise the view's account decides. */
export function sectionOf(apart: Apart | null, view: View): SectionId {
  if (apart) return apart
  if (view.account === CONTACTS) return 'people'
  if (view.account === FEEDS) return 'feeds'
  return 'mail'
}

/** A window's title: its section, then the place in it that is shown ("Feeds – Unread"), or the section alone. */
export function windowTitle(id: SectionId, place = '') {
  const section = t(SECTIONS.find((s) => s.id === id)!.label)
  return place && place !== section ? `${section} – ${place}` : section
}

/** The view a section opens at, in the form `linkOf` takes. */
export const placeOf = (id: SectionId): View | 'calendar' | 'tasks' =>
  id === 'calendar' || id === 'tasks' ? id : id === 'people' ? { account: CONTACTS } : id === 'feeds' ? { account: FEEDS } : {}

/** People are on unless turned off in Settings → Views; feeds only once turned on. */
export const showsPeople = (settings: Settings) => settings.people !== false
export const showsFeeds = (settings: Settings) => settings.feeds === true

/** Sections that are on: Mail always, People and Feeds per Settings, the calendar and Tasks once they have something to show. */
export function sectionsOn(settings: Settings, calendar: boolean, tasks: boolean): Section[] {
  const shown: Record<SectionId, boolean> = { mail: true, calendar, tasks, people: showsPeople(settings), feeds: showsFeeds(settings) }
  return SECTIONS.filter((s) => shown[s.id])
}
