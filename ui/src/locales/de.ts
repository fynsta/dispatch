import Access from './de/Access'
import Common from './de/common'
import About from './de/About'
import AddressBooks from './de/AddressBooks'
import AddToCalendar from './de/AddToCalendar'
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
import CalendarStatistics from './de/CalendarStatistics'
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
import results from './de/results'
import Identities from './de/Identities'
import Invite from './de/Invite'
import NewTime from './de/NewTime'
import KeySettings from './de/KeySettings'
import Reading from './de/Reading'
import ExportMail from './de/ExportMail'
import ExtensionDialogs from './de/ExtensionDialogs'
import Extensions from './de/Extensions'
import extensionApi from './de/extensionApi'
import Mailbox from './de/Mailbox'
import MenuBar from './de/MenuBar'
import nudgeAsk from './de/nudgeAsk'
import MessageList from './de/MessageList'
import NewContact from './de/NewContact'
import DuplicateContacts from './de/DuplicateContacts'
import Palette from './de/Palette'
import PersonPanel from './de/PersonPanel'
import PgpKey from './de/PgpKey'
import Reader from './de/Reader'
import Recipients from './de/Recipients'
import SearchField from './de/SearchField'
import SearchSettings from './de/SearchSettings'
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
import Query from './de/query'
import ServerSettings from './de/ServerSettings'
import Voice from './de/voice'

export const TABLES: Record<string, Record<string, string>> = {
  common: Common,
  AddressBooks: AddressBooks,
  AddToCalendar: AddToCalendar,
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
  CalendarStatistics: CalendarStatistics,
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
  results: results,
  Feeds: Feeds,
  Identities: Identities,
  Invite: Invite,
  NewTime: NewTime,
  KeySettings: KeySettings,
  Reading: Reading,
  ExportMail: ExportMail,
  ExtensionDialogs: ExtensionDialogs,
  Extensions: Extensions,
  extensionApi: extensionApi,
  Mailbox: Mailbox,
  MenuBar: MenuBar,
  nudgeAsk: nudgeAsk,
  MessageList: MessageList,
  Palette: Palette,
  PersonPanel: PersonPanel,
  PgpKey: PgpKey,
  Reader: Reader,
  Recipients: Recipients,
  SearchField: SearchField,
  SearchSettings: SearchSettings,
  ServerSettings: ServerSettings,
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
  query: Query,
  times: Times,
  voice: Voice,
}

export const GERMAN: Record<string, string> = Object.assign({}, ...Object.values(TABLES))
