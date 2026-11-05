import type { Dispatch, DragEvent, JSX, RefObject, SetStateAction } from 'react'
import type { Account, Draft, Folder, Invite, Saved, Settings, Sizes, Summary } from '../api'
import type { TourName } from '../components/Tour'
import type { Command } from '../components/Palette'
import type { ReaderControl } from '../mail/Reader'
import type { Images } from '../mail/reading'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { appNavigation } from './navigation'
import { outboxActions } from './outbox'
import type { Section, SectionId } from './sections'
import { settingsActions } from './settings'
import { windowLinks } from './windows'
import { feedActions } from './feeds'
import { folderActions } from './folders'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Live } from './tours'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose, type Answering } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useOpenedOut } from './useOpenedOut'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'

/**
 * Everything App passes to `appCommands`, `appOverlays`, `appLayout` and `shortcut`: its hooks' results as returned,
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
  nav: ReturnType<typeof appNavigation>
  windows: ReturnType<typeof windowLinks>
  outboxOps: ReturnType<typeof outboxActions>
  settingsOps: ReturnType<typeof settingsActions>
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  people: ReturnType<typeof usePeople>
  booking: ReturnType<typeof useBooking>
  feedOps: ReturnType<typeof feedActions>
  folderOps: ReturnType<typeof folderActions>
  // Derived by App.
  // Accounts once loaded; App renders nothing before.
  accounts: Account[]
  accountsOf: (ids: string[]) => Account[]
  answering: () => Answering | undefined
  arrived: boolean
  asking: boolean
  bccRequest: number
  besideList: boolean
  collapse: (id: string) => void
  cramped: boolean
  dictating: boolean
  dismissWarning: (how: { messageId: string } | { sender: string }) => void
  dropping: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void | false; onDrop: (e: DragEvent) => void }
  elsewhere: boolean
  exposed: boolean
  feedOfView: Folder | undefined
  feedIcons: Map<string, string | null | undefined>
  filesOver: 'compose' | 'import' | null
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
  listHeight: number
  listWidth: number
  listed: Thread[]
  lone: boolean
  mailOnly: boolean
  marksRead: boolean
  measureRoom: (el: HTMLDivElement | null) => void
  measured: boolean
  open: (i: number, messageId?: string) => void
  openedOut: ReturnType<typeof useOpenedOut>
  openConversationLength: number
  openMail: (messageId: string, accountId?: string, split?: string) => void
  pane: 'below' | 'off' | 'right'
  panelMax: number | undefined
  peopleOn: boolean
  picked: number
  readOnOpen: (summary: Summary) => void
  reader: RefObject<ReaderControl | null>
  refresh: () => Promise<void>
  removeInvite: (invite: Invite) => void
  answeredInvite: () => void
  room: { width: number; height: number }
  safetyVersion: number
  sash: (name: keyof Sizes, max?: number) => { min: number; max: number; onSize: (size: number | null) => void; onDone: (size: number | null) => void }
  sendAndDone: (draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) => void
  setBccRequest: Dispatch<SetStateAction<number>>
  setDragged: Dispatch<SetStateAction<Sizes>>
  setExposed: Dispatch<SetStateAction<boolean>>
  setTouring: Dispatch<SetStateAction<TourName | null>>
  show: (next: View) => void
  showOriginal: () => void
  sidebar: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]> }
  sizeOf: (name: keyof Sizes) => number
  spamLabel: string
  squeezed: boolean
  startAt: { thread: string; message: string } | undefined
  subtitle: string
  title: string
  together: boolean
  /** Hides or shows the sidebar: in a window opened at one place, there alone. */
  hideSidebar: (hidden: boolean) => void
  toggleSidebar: () => void
  touring: TourName | null
  tourLive: Live
  images: Images
  saveSidebar: (changes: NonNullable<Settings['sidebar']>) => void
}
