import type { JSX, RefObject } from 'react'
import type { Command } from '../components/Palette'
import type { ReaderControl } from '../mail/Reader'
import type { Images } from '../mail/reading'
import type { Thread } from '../mail/threads'
import { useNavigation } from './useNavigation'
import { outboxActions } from './outbox'
import type { Section } from './sections'
import type { SectionId } from '../../../server/sections.ts'
import { useSettingsActions } from './settings'
import { windowLinks } from './windows'
import { feedActions } from './feeds'
import { folderActions } from './folders'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { useBooking } from './useBooking'
import { useExtensions } from '../extensions/useExtensions'
import { useCalendar } from './useCalendar'
import { useCompose, type Answering } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useOpenedOut } from './useOpenedOut'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'
import { useTour } from './useTour'
import { useFileDrop } from './useFileDrop'
import { useRoom } from './useRoom'
import { useSidebar } from './useSidebar'
import type { Account } from '../../../server/api/accounts.js'
import type { Draft, Saved } from '../../../server/api/compose.js'
import type { Folder, Summary } from '../../../server/api/mail.js'
import type { Invite } from '../../../server/api/calendar.js'

/**
 * Everything App passes to `appCommands`, `AppOverlays`, `AppLayout` and `shortcut`: its hooks' results as returned,
 * plus values App derives itself. Each builder's own type picks what it reads.
 */
export type AppScope = {
  // Results of the hooks and helpers.
  data: ReturnType<typeof useData>
  screen: ReturnType<typeof useScreen>
  looking: ReturnType<typeof useView>
  list: ReturnType<typeof useList>
  composer: ReturnType<typeof useCompose>
  triage: ReturnType<typeof useTriage>
  files: ReturnType<typeof useMailFiles>
  saved: ReturnType<typeof useSearches>
  nav: ReturnType<typeof useNavigation>
  windows: ReturnType<typeof windowLinks>
  outboxOps: ReturnType<typeof outboxActions>
  settingsOps: ReturnType<typeof useSettingsActions>
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  people: ReturnType<typeof usePeople>
  booking: ReturnType<typeof useBooking>
  extensions: ReturnType<typeof useExtensions>
  feedOps: ReturnType<typeof feedActions>
  folderOps: ReturnType<typeof folderActions>
  tour: ReturnType<typeof useTour>
  fileDrop: ReturnType<typeof useFileDrop>
  /** The room under the toolbar, the sizes panels are dragged to, and what fits beside what. */
  space: Omit<ReturnType<typeof useRoom>, 'panels'> & ReturnType<ReturnType<typeof useRoom>['panels']>
  side: ReturnType<typeof useSidebar>
  // Derived by App.
  // Accounts once loaded; App renders nothing before.
  accounts: Account[]
  accountsOf: (ids: string[]) => Account[]
  answering: () => Answering | undefined
  arrived: boolean
  besideList: boolean
  dictating: boolean
  dismissWarning: (how: { messageId: string } | { sender: string }) => void
  elsewhere: boolean
  /** The folder shown, and of it the feed. */
  folderOfView: Folder | undefined
  feedOfView: Folder | undefined
  feedIcons: Map<string, string | null | undefined>
  fresh: { label: string; key: string; icon: JSX.Element; run: () => void }
  inContacts: boolean
  inFeeds: boolean
  /** The section shown, and all enabled sections in rail order. */
  section: SectionId
  sections: Section[]
  isFeed: (t: Thread) => boolean
  kb: (id: string) => '' | JSX.Element
  labelling: boolean
  listCommands: () => Command[]
  listed: Thread[]
  lone: boolean
  mailOnly: boolean
  marksRead: boolean
  open: (i: number, messageId?: string) => void
  openedOut: ReturnType<typeof useOpenedOut>
  openConversationLength: number
  openMail: (messageId: string, accountId?: string, split?: string) => void
  pane: 'below' | 'off' | 'right'
  peopleOn: boolean
  picked: number
  readOnOpen: (summary: Summary) => void
  reader: RefObject<ReaderControl | null>
  refresh: () => Promise<void>
  removeInvite: (invite: Invite) => void
  answeredInvite: () => void
  safetyVersion: number
  sendAndDone: (draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) => void
  showOriginal: () => void
  spamLabel: string
  startAt: { thread: string; message: string } | undefined
  subtitle: string
  title: string
  together: boolean
  images: Images
}
