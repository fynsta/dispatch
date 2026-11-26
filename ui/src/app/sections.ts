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

export type Section = {
  id: SectionId
  label: string
  icon: LucideIcon
  shortcut: string
  inWindow?: string
  off?: string
}

export const SECTIONS: Section[] = [
  {
    id: 'mail',
    label: phrase('Mail'),
    icon: Inbox,
    shortcut: 'mail',
  },
  {
    id: 'calendar',
    label: phrase('Calendar'),
    icon: CalendarDays,
    shortcut: 'calendar',
    inWindow: phrase('Calendar in a new window'),
    off: phrase('The calendar is off. Turn it on in Settings → Sections.'),
  },
  {
    id: 'tasks',
    label: phrase('Tasks'),
    icon: CircleCheck,
    shortcut: 'tasks',
    inWindow: phrase('Tasks in a new window'),
    off: phrase('Tasks are off. Turn them on in Settings → Sections.'),
  },
  {
    id: 'people',
    label: phrase('People'),
    icon: Users,
    shortcut: 'contacts',
    inWindow: phrase('People in a new window'),
    off: phrase('People are off. Turn them on in Settings → Sections.'),
  },
  {
    id: 'feeds',
    label: phrase('Feeds'),
    icon: Rss,
    shortcut: 'feeds',
    inWindow: phrase('Feeds in a new window'),
    off: phrase('Feeds are off. Turn them on in Settings → Sections.'),
  },
]

export type ListId = Extract<SectionId, 'mail' | 'feeds'>

export const listOf = (section: SectionId): ListId => (section === 'feeds' ? 'feeds' : 'mail')

const CONTACTS = 'contacts'
export const PEOPLE: View = { account: CONTACTS }

export const sectionOf = (view: View): SectionId => (view.account === CONTACTS ? 'people' : view.account === FEEDS ? 'feeds' : 'mail')

export const mailAccountOf = (view: View) => (sectionOf(view) === 'mail' ? view.account : undefined)

export function listTitle({ searching, inContacts, inFeeds, folder, label, role, split }: { searching: boolean; inContacts: boolean; inFeeds: boolean; folder?: Folder; label?: string; role?: string; split?: string }) {
  if (searching) return t('Search')
  if (inContacts) return t('People')
  if (folder) return inFeeds ? feedName(folder) : folderName(folder)
  if (label) return label
  if (inFeeds) return t('All feeds')
  return role ? roleName(role) : (split ?? t('Inbox'))
}

export function windowTitle(id: SectionId, place = '') {
  const section = t(SECTIONS.find((s) => s.id === id)!.label)
  return place && place !== section ? `${section} – ${place}` : section
}

const LINKED: Record<SectionId, View | 'calendar' | 'tasks'> = { mail: {}, calendar: 'calendar', tasks: 'tasks', people: PEOPLE, feeds: { account: FEEDS } }

export const placeOf = (id: SectionId) => LINKED[id]

const keyPlace = (section: SectionId, reading: boolean): Place =>
  section === 'calendar' || section === 'tasks' ? section : reading ? 'reading' : section === 'people' ? 'people' : 'list'

export function placesHere(section: SectionId, reading: boolean, besideList: boolean): Place[] {
  const place = keyPlace(section, reading)
  return place === 'reading' && besideList ? [place, 'list'] : [place]
}

export const offNotice = (id: SectionId) => t(SECTIONS.find((s) => s.id === id)!.off!)

export function turnedOffFor(id: string, settings: Settings): SectionId | undefined {
  const needs = byId.get(id)?.section
  return needs && !sectionOn(settings, needs) ? needs : undefined
}

const inRailOrder = (settings: Settings) => inOrder(SECTIONS, (s) => s.id, settings.sectionOrder)

export const sectionOrder = (settings: Settings): SectionId[] => inRailOrder(settings).map((s) => s.id)

export const sectionsOn = (settings: Settings): Section[] => inRailOrder(settings).filter((s) => sectionOn(settings, s.id))
