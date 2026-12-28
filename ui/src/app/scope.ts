import type { JSX, RefObject } from 'react'
import type { Answering, ReaderControl } from '../mail/Reader'
import type { Images } from '../mail/reading'
import type { Trashed } from '../mail/useTrashed'
import type { Thread } from '../mail/threads'
import type { Entry } from '../list/entries'
import { useNavigation } from './useNavigation'
import { useHistory } from './useHistory'
import { useResults } from './useResults'
import type { FoundWhileTyping } from '../search/SearchField'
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
import { useCompose } from './useCompose'
import { useLargeFiles } from './useLargeFiles'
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
import type { Account } from '../../../server/api/accounts.ts'
import type { Draft, Saved } from '../../../server/api/compose.ts'
import type { Folder } from '../../../server/api/mail.ts'

export type AppScope = {
  data: ReturnType<typeof useData>
  screen: ReturnType<typeof useScreen>
  looking: ReturnType<typeof useView>
  list: ReturnType<typeof useList>
  composer: ReturnType<typeof useCompose>
  triage: ReturnType<typeof useTriage>
  files: ReturnType<typeof useMailFiles>
  largeFiles: ReturnType<typeof useLargeFiles>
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
  space: Omit<ReturnType<typeof useRoom>, 'panels'> & ReturnType<ReturnType<typeof useRoom>['panels']>
  side: ReturnType<typeof useSidebar>
  history: ReturnType<typeof useHistory>
  results: ReturnType<typeof useResults>
  foundWhileTyping: FoundWhileTyping
  accounts: Account[]
  answering: () => Answering | undefined
  arrived: boolean
  besideList: boolean
  dictating: boolean
  elsewhere: boolean
  folderOfView: Folder | undefined
  feedIcons: Map<string, string | null | undefined>
  inContacts: boolean
  inFeeds: boolean
  section: SectionId
  sections: Section[]
  kb: (id: string) => '' | JSX.Element
  labelling: boolean
  lone: boolean
  mailOnly: boolean
  open: (i: number, messageId?: string) => void
  openEntry: (entry: Entry) => void
  openedOut: ReturnType<typeof useOpenedOut>
  openConversationLength: number
  openMail: (messageId: string, accountId?: string, split?: string) => void
  pane: 'below' | 'off' | 'right'
  peopleOn: boolean
  picked: number
  reader: RefObject<ReaderControl | null>
  refresh: () => Promise<void>
  safetyVersion: number
  recheckSafety: () => void
  mailVersion: number
  sendAndDone: (draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) => void
  showOriginal: () => void
  startAt: { thread: string; message: string } | undefined
  subtitle: string
  title: string
  together: boolean
  trashed: Trashed
  images: Images
}
