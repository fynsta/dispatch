import { CalendarDays, CircleCheck, Inbox, Rss, Users, type LucideIcon } from 'lucide-react'
import { CONTACTS, FEEDS, type Settings } from '../api'
import { phrase } from '../i18n'
import type { View } from '../mail/Sidebar'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'

/**
 * What a section shows on its place in the rail: how many things there want looking at, or a dot where it is no number,
 * red where something is wrong, and what that is in words, for the tip and for VoiceOver.
 */
export type Badge = { count?: number; dot?: boolean; alert?: boolean; label: string }

/** A hint at the window's foot: what its keys do, and the shortcuts they are, by their IDs in server/keys.ts, or a key as it is pressed. */
export type Hint = { label: string; ids?: string[]; pressed?: string }

export type Section = {
  id: SectionId
  label: string
  icon: LucideIcon
  /** The shortcut that goes to it, G and a key, which `goTo` takes by the same name. */
  shortcut: string
  /** The palette's command for it in a new window; none where it has no link of its own. */
  inWindow?: string
  hints: Hint[]
}

const hint = (label: string, ...ids: string[]): Hint => ({ label, ids })
const pressed = (label: string, key: string): Hint => ({ label, pressed: key })
// Every section's key bar starts with the palette and ends with the shortcuts.
const COMMANDS = hint(phrase('Commands'), 'palette')
const SHORTCUTS = hint(phrase('Shortcuts'), 'shortcuts')

/** The parts of the window, in the rail's order: each with its own sidebar, head and keys. */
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
    // Feeds go by Mail's keys; Done marks an item read.
    hints: [COMMANDS, hint(phrase('Subscribe'), 'compose'), hint(phrase('Mark read'), 'done'), hint(phrase('Star'), 'star'), hint(phrase('Open its page'), 'browser'), hint(phrase('Select'), 'select'), hint(phrase('Undo'), 'undo'), hint(phrase('Search'), 'search'), SHORTCUTS],
  },
]

/** The section shown: the calendar or Tasks, which show over the list, or else the list's own. */
export function sectionOf(calendarOpen: boolean, tasksOpen: boolean, view: View): SectionId {
  if (calendarOpen) return 'calendar'
  if (tasksOpen) return 'tasks'
  if (view.account === CONTACTS) return 'people'
  if (view.account === FEEDS) return 'feeds'
  return 'mail'
}

/** Where a section opens, as its link names it. */
export const placeOf = (id: SectionId): View | 'calendar' | 'tasks' =>
  id === 'calendar' || id === 'tasks' ? id : id === 'people' ? { account: CONTACTS } : id === 'feeds' ? { account: FEEDS } : {}

/** People are on unless turned off in Settings → Views; feeds only once turned on. */
export const showsPeople = (settings: Settings) => settings.people !== false
export const showsFeeds = (settings: Settings) => settings.feeds === true

/** The sections turned on: Mail always, the others as Settings say; the calendar and Tasks once there is one to show. */
export function sectionsOn(settings: Settings, calendar: boolean, tasks: boolean): Section[] {
  const shown: Record<SectionId, boolean> = { mail: true, calendar, tasks, people: showsPeople(settings), feeds: showsFeeds(settings) }
  return SECTIONS.filter((s) => shown[s.id])
}
