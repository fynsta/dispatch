// German, one table per file it translates (de/App.ts for App.tsx and so on), keyed by the English shown.
import Access from './de/Access'
import About from './de/About'
import AddressBooks from './de/AddressBooks'
import Availability from './de/Availability'
import BookingSettings from './de/BookingSettings'
import Booked from './de/Booked'
import Bookings from './de/Bookings'
import Bounce from './de/Bounce'
import Code from './de/Code'
import clipboard from './de/clipboard'
import DatePicker from './de/DatePicker'
import Flights from './de/Flights'
import Hotels from './de/Hotels'
import Receipt from './de/Receipt'
import AccountSettings from './de/AccountSettings'
import Accounts from './de/Accounts'
import Ai from './de/Ai'
import App from './de/App'
import CalendarView from './de/CalendarView'
import badges from './de/badges'
import keyHints from './de/keyHints'
import Calendars from './de/Calendars'
import CalendarSidebar from './de/CalendarSidebar'
import Certificate from './de/Certificate'
import ComposeWindow from './de/ComposeWindow'
import Composer from './de/Composer'
import Contacts from './de/Contacts'
import ContactFacts from './de/ContactFacts'
import EditDetails from './de/EditDetails'
import EventKindIcon from './de/EventKindIcon'
import Dictation from './de/Dictation'
import Editor from './de/Editor'
import DayPanel from './de/DayPanel'
import Events from './de/Events'
import EventEditor from './de/EventEditor'
import GuestClocks from './de/GuestClocks'
import GuestTimes from './de/GuestTimes'
import QuickEvent from './de/QuickEvent'
import Feeds from './de/Feeds'
import Found from './de/Found'
import Identities from './de/Identities'
import Invite from './de/Invite'
import NewTime from './de/NewTime'
import meetingTimes from './de/meetingTimes'
import KeySettings from './de/KeySettings'
import Reading from './de/Reading'
import ExportMail from './de/ExportMail'
import ExtensionDialogs from './de/ExtensionDialogs'
import Extensions from './de/Extensions'
import extensionApi from './de/extensionApi'
import Mailbox from './de/Mailbox'
import MenuBar from './de/MenuBar'
import NudgeAsk from './de/NudgeAsk'
import MessageList from './de/MessageList'
import NewContact from './de/NewContact'
import DuplicateContacts from './de/DuplicateContacts'
import Palette from './de/Palette'
import PersonPanel from './de/PersonPanel'
import PgpKey from './de/PgpKey'
import Reader from './de/Reader'
import Recipients from './de/Recipients'
import SaveContact from './de/SaveContact'
import SearchField from './de/SearchField'
import SearchSettings from './de/SearchSettings'
import Rail from './de/Rail'
import Sash from './de/Sash'
import Settings from './de/Settings'
import Shortcuts from './de/Shortcuts'
import SheetSearch from './de/SheetSearch'
import Sidebar from './de/Sidebar'
import Source from './de/Source'
import FileViewer from './de/FileViewer'
import VideoPlayer from './de/VideoPlayer'
import Splits from './de/Splits'
import Subscribe from './de/Subscribe'
import Toolbar from './de/Toolbar'
import More from './de/More'
import TaskLists from './de/TaskLists'
import TasksView from './de/TasksView'
import Tour from './de/Tour'
import When from './de/When'
import Writing from './de/Writing'
import Api from './de/api'
import Calendar from './de/calendar'
import Zones from './de/zones'
import Drafts from './de/drafts'
import Folders from './de/folders'
import Keys from './de/keys'
import Links from './de/links'
import Print from './de/print'
import Tasks from './de/tasks'
import Times from './de/times'
import Searches from './de/searches'
import ServerSettings from './de/ServerSettings'
import Voice from './de/voice'

/** Each table by the file it translates; a text two of them have has the same German in both (see i18n.test.ts). */
export const TABLES: Record<string, Record<string, string>> = {
  AddressBooks: AddressBooks,
  Availability: Availability,
  BookingSettings: BookingSettings,
  Booked: Booked,
  Bookings: Bookings,
  Bounce: Bounce,
  Code: Code,
  clipboard: clipboard,
  DatePicker: DatePicker,
  Flights: Flights,
  Hotels: Hotels,
  Receipt: Receipt,
  Access: Access,
  About: About,
  AccountSettings: AccountSettings,
  Accounts: Accounts,
  Ai: Ai,
  App: App,
  CalendarView: CalendarView,
  badges: badges,
  keyHints: keyHints,
  Calendars: Calendars,
  CalendarSidebar: CalendarSidebar,
  Certificate: Certificate,
  ComposeWindow: ComposeWindow,
  Composer: Composer,
  Contacts: Contacts,
  ContactFacts: ContactFacts,
  EditDetails: EditDetails,
  EventKindIcon: EventKindIcon,
  NewContact: NewContact,
  DuplicateContacts: DuplicateContacts,
  Dictation: Dictation,
  Editor: Editor,
  DayPanel: DayPanel,
  Events: Events,
  EventEditor: EventEditor,
  GuestClocks: GuestClocks,
  GuestTimes: GuestTimes,
  QuickEvent: QuickEvent,
  Found: Found,
  Feeds: Feeds,
  Identities: Identities,
  Invite: Invite,
  NewTime: NewTime,
  meetingTimes: meetingTimes,
  KeySettings: KeySettings,
  Reading: Reading,
  ExportMail: ExportMail,
  ExtensionDialogs: ExtensionDialogs,
  Extensions: Extensions,
  extensionApi: extensionApi,
  Mailbox: Mailbox,
  MenuBar: MenuBar,
  NudgeAsk: NudgeAsk,
  MessageList: MessageList,
  Palette: Palette,
  PersonPanel: PersonPanel,
  PgpKey: PgpKey,
  Reader: Reader,
  Recipients: Recipients,
  SaveContact: SaveContact,
  SearchField: SearchField,
  SearchSettings: SearchSettings,
  ServerSettings: ServerSettings,
  Rail: Rail,
  Sash: Sash,
  Settings: Settings,
  Shortcuts: Shortcuts,
  SheetSearch: SheetSearch,
  Sidebar: Sidebar,
  Source: Source,
  FileViewer: FileViewer,
  VideoPlayer: VideoPlayer,
  Splits: Splits,
  Subscribe: Subscribe,
  Toolbar: Toolbar,
  More: More,
  TaskLists: TaskLists,
  TasksView: TasksView,
  Tour: Tour,
  When: When,
  Writing: Writing,
  api: Api,
  calendar: Calendar,
  zones: Zones,
  drafts: Drafts,
  folders: Folders,
  keys: Keys,
  links: Links,
  print: Print,
  tasks: Tasks,
  searches: Searches,
  times: Times,
  voice: Voice,
}

export const GERMAN: Record<string, string> = Object.assign({}, ...Object.values(TABLES))
