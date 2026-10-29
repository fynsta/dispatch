import { CalendarDays, CircleCheck, Inbox, Rss, Users, type LucideIcon } from 'lucide-react'
import { CONTACTS, FEEDS, type Settings } from '../api'
import { phrase } from '../i18n'
import type { View } from '../mail/Sidebar'

export type SectionId = 'mail' | 'calendar' | 'tasks' | 'people' | 'feeds'

export type Section = {
  id: SectionId
  label: string
  icon: LucideIcon
  /** The shortcut that goes to it, G and a key, which `goTo` takes by the same name. */
  shortcut: string
  /** The palette's command for it in a new window; none where it has no link of its own. */
  inWindow?: string
}

/** The parts of the window, in the rail's order: each with its own sidebar, head and keys. */
export const SECTIONS: Section[] = [
  { id: 'mail', label: phrase('Mail'), icon: Inbox, shortcut: 'inbox' },
  { id: 'calendar', label: phrase('Calendar'), icon: CalendarDays, shortcut: 'calendar', inWindow: phrase('Calendar in a new window') },
  { id: 'tasks', label: phrase('Tasks'), icon: CircleCheck, shortcut: 'tasks', inWindow: phrase('Tasks in a new window') },
  { id: 'people', label: phrase('People'), icon: Users, shortcut: 'contacts', inWindow: phrase('People in a new window') },
  { id: 'feeds', label: phrase('Feeds'), icon: Rss, shortcut: 'feeds' },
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
