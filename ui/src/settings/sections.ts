import type { LucideIcon } from 'lucide-react'
import { accountsSection } from './Accounts'
import { advancedSection } from './Advanced'
import { aiSection } from './Ai'
import { appearanceSection } from './Appearance'
import { extensionsSection } from './Extensions'
import { feedsSection } from './Feeds'
import { generalSection } from './General'
import { identitiesSection } from './Identities'
import { shortcutsSection } from './KeySettings'
import { notificationsSection } from './Notifications'
import { readingSection } from './Reading'
import { searchesSection } from './SearchSettings'
import { serverSection } from './ServerSettings'
import { writingSection } from './Writing'
import { bookingSection } from '../calendar/BookingSettings'
import { calendarsSection } from '../calendar/Calendars'
import { addressBooksSection } from '../people/AddressBooks'
import { tasksSection } from '../tasks/TaskLists'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

export type Section = 'general' | 'reading' | 'notifications' | 'appearance' | 'shortcuts' | 'accounts' | 'calendars' | 'booking' | 'tasks' | 'address-books' | 'writing' | 'identities' | 'feeds' | 'searches' | 'ai' | 'extensions' | 'server' | 'advanced'

/**
 * A setting Search settings finds, by its label and by `also` (search words the label doesn't show), only `when` its
 * section shows it. `label` is also the text scrolled to in the section.
 */
export type Findable = { label: string; also?: string; when?: (settings: Settings) => boolean }

/** A section of Settings, as each declares itself beside what it shows. */
export type SectionEntry = { id: Section; label: string; icon: LucideIcon; find: Findable[] }

/** The sections in the order the window lists them, under headings (the first group has none). */
export const GROUPS: { heading?: string; sections: SectionEntry[] }[] = [
  { sections: [generalSection, accountsSection, appearanceSection, notificationsSection, shortcutsSection] },
  { heading: phrase('Mail'), sections: [readingSection, writingSection, identitiesSection, searchesSection] },
  { heading: phrase('Sections'), sections: [calendarsSection, bookingSection, tasksSection, addressBooksSection, feedsSection] },
  { heading: phrase('More'), sections: [aiSection, extensionsSection, serverSection, advancedSection] },
]

export const SECTIONS = GROUPS.flatMap((g) => g.sections)
