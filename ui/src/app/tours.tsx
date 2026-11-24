import { Fragment, type ReactNode } from 'react'
import { t, tx } from '../i18n'
import { Kbd } from '../components/Kbd'
import { mac } from '../platform'
import { COMPOSING, EDITING } from '../../../server/keys.ts'
import type { TourStep } from '../components/Tour'
import { phrase } from '../../../server/text/i18n.ts'

/** Renders a shortcut's current key for tour text. */
type Kb = (id: string) => ReactNode
/** Renders a key that isn't a configurable shortcut (e.g. in the composer). */
const key = (keys: string) => <Kbd key={keys} keys={keys} />
/** Wraps a text's pieces in keyed fragments, since the same key can appear twice. */
const keyed = (pieces: ReactNode[]) => <>{pieces.map((piece, i) => <Fragment key={i}>{piece}</Fragment>)}</>
/** Selector for a rail section (or Settings), matched by its translated name. */
const railItem = (name: string) => `.section-rail-item[title^="${name}"]`

/**
 * The window tour, started with the first account's inbox: list, conversation, toolbar and hints, using the current
 * keys. The last step offers to make Dispatch the default mail app where it isn't.
 */
function windowTour({ kb, makeDefault }: { kb: Kb; makeDefault?: () => void }): TourStep[] {
  // Index of the selected row; -1 until the list has loaded and selected one.
  const selectedAt = () => [...document.querySelectorAll('.list .list-row')].findIndex((row) => row.hasAttribute('data-selected'))
  return [
    {
      target: '.list .list-row[data-selected]',
      title: t('Your inbox'),
      text: keyed(tx('Press {next} and {previous} to go down and up the list. Try it now.', { next: kb('next'), previous: kb('previous') })),
      optional: true,
      watch: () => {
        let from = selectedAt()
        return () => {
          const now = selectedAt()
          if (from < 0) from = now
          return now !== from
        }
      },
    },
    {
      target: '.list .list-row[data-selected]',
      title: t('Open a conversation'),
      text: keyed(tx('Press {key}, or click it, to read it.', { key: kb('open') })),
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    {
      target: '.reader',
      title: t('Back to the list'),
      text: keyed(tx('Press {key} to go back to the list.', { key: kb('back') })),
      optional: true,
      watch: () => () => !document.querySelector('.reader'),
    },
    {
      // Toolbar buttons are matched by their translated aria-labels.
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('Done with it'),
      text: keyed(tx('{done} moves a conversation to Done, and {undo} undoes it.', { done: kb('done'), undo: kb('undo') })),
      optional: true,
    },
    { target: `header button[aria-label="${t('Compose')}"]`, title: t('Write'), text: keyed(tx('{key} starts a new message, from anywhere.', { key: kb('compose') })) },
    {
      target: `header button[aria-label="${t('Commands')}"]`,
      title: t('Everything else'),
      text: keyed(tx('{key} finds any command or folder by its name.', { key: kb('palette') })),
      optional: true,
    },
    {
      target: '.hints',
      title: t('Keys at hand'),
      text: keyed(tx('The keys worth knowing stay down here, and {key} lists every one.', { key: kb('shortcuts') })),
      ...(makeDefault && { action: { label: t('Open mail links in Dispatch'), run: makeDefault } }),
    },
  ]
}

/**
 * The AI tour: asking all mail a question, a mail's summary, writing and search, and where AI is set up. With AI ready,
 * steps that ask for a key advance once it is pressed; otherwise the steps describe what AI would do, and the summary
 * step offers to set it up once a mail is open.
 */
function aiTour({ kb, aiReady, setUpAi: run }: { kb: Kb; aiReady: boolean; setUpAi: () => void }): TourStep[] {
  const setUpAi = { label: t('Set up AI'), run }
  return [
    {
      target: '.list',
      title: t('Ask your mail'),
      text: keyed(tx('In the list, {key} asks all your mail a question, like “when does my lease end?”.', { key: kb('ai') })),
      optional: true,
    },
    {
      target: '.list',
      title: t('Click any mail'),
      text: <>{t('Click any mail to read it.')}</>,
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    // Points at the subject; the whole conversation can be taller than the window.
    aiReady
      ? {
          target: '.reader h1',
          title: t('Sum it up'),
          text: keyed(tx('Press {key}: what it is about, where it stands, and what is asked of you.', { key: kb('ai') })),
          optional: true,
          watch: () => () => Boolean(document.querySelector('.ai-panel')),
        }
      : {
          target: '.reader h1',
          title: t('Sum it up'),
          text: keyed(tx('With AI, {key} sums it up and answers questions about it. Set it up to try it.', { key: kb('ai') })),
          optional: true,
          action: setUpAi,
        },
    ...(aiReady
      ? [
          {
            target: '.ai-panel',
            title: t('Ask about it'),
            text: <>{t('Ask about it below the summary. Suggest tasks finds what is asked of you.')}</>,
            optional: true,
          },
        ]
      : []),
    {
      target: `header button[aria-label="${t('Compose')}"]`,
      title: t('Write with AI'),
      text: keyed(tx('In a message, {key} writes from a line, or rewrites what you wrote: shorter, friendlier, in German.', { key: kb('ai') })),
    },
    {
      target: `header .search-field, header button[aria-label="${t('Search')}"]`,
      title: t('Search as you’d say it'),
      text: keyed(tx('Search with {key}, then type ? and what you want: “? invoices from last spring with a PDF”.', { key: kb('search') })),
      optional: true,
    },
    {
      target: railItem(t('Settings')),
      title: t('Settings → AI'),
      text: <>{t('The provider, its models, whose mail may be sent, and what this month has cost.')}</>,
      action: aiReady ? { label: t('AI settings'), run: setUpAi.run } : setUpAi,
    },
  ]
}

/** What any tour's steps are made from: the window as it is now, and what their buttons do. */
type TourArgs = Parameters<typeof windowTour>[0] &
  Parameters<typeof aiTour>[0] &
  Parameters<typeof planningTour>[0] &
  Parameters<typeof searchTour>[0] &
  Parameters<typeof peopleTour>[0] &
  Parameters<typeof yoursTour>[0]

/** Every tour, each started from ⌘K as its label says, with the words besides that find it there. */
export const TOURS = [
  { name: 'window', label: phrase('Tour: General'), steps: windowTour, words: 'window' },
  { name: 'triage', label: phrase('Tour: Triage'), steps: triageTour, words: 'pick select archive snooze mute undo bulk' },
  { name: 'writing', label: phrase('Tour: Writing'), steps: writingTour, words: 'compose composer send later remind template schreiben' },
  { name: 'planning', label: phrase('Tour: Calendar & Tasks'), steps: planningTour, words: 'calendar tasks event reminders kalender aufgaben' },
  { name: 'search', label: phrase('Tour: Search'), steps: searchTour, words: 'find search saved split suchen' },
  { name: 'people', label: phrase('Tour: People'), steps: peopleTour, words: 'contacts person address book kontakte' },
  { name: 'yours', label: phrase('Tour: Make it yours'), steps: yoursTour, words: 'settings appearance shortcuts theme layout customize' },
  { name: 'ai', label: phrase('Tour: AI'), steps: aiTour, words: 'ki summary write ask' },
] as const satisfies readonly { name: string; label: string; steps: (args: TourArgs) => TourStep[]; words: string }[]
export type TourName = (typeof TOURS)[number]['name']

/** Accessors for app state that steps read while they are watched, so they see current values rather than those at creation. */
export type Live = {
  /** Number of calendars events can be created in. */
  calendars: () => number
  /** Number of people People lists; null until loaded. */
  contacts: () => number | null
  /** People's current filter. */
  contactFilter: () => string
  /** The current search; '' for none. */
  search: () => string
  /** Number of saved searches. */
  searches: () => number
}

const rows = () => [...document.querySelectorAll('.list .list-row')]
const checked = () => document.querySelectorAll('.list .list-row[data-checked]').length
/** Watch that is done once `selector` has appeared and disappeared again (a sheet opened and closed, whatever was picked). */
const openedAndClosed = (selector: string) => () => {
  let opened = false
  return () => {
    if (document.querySelector(selector)) opened = true
    return opened && !document.querySelector(selector)
  }
}

// Conversation count before the triage tour marked some done (Undo brings them back). Kept outside the steps, which
// are rebuilt as the window changes.
let before = 0

/**
 * The inbox triage tour: select two conversations, mark them done and undo, snooze one, mute, and select the whole
 * list. Each step advances once it is done.
 */
function triageTour({ kb }: { kb: Kb }): TourStep[] {
  return [
    {
      target: '.list .list-row[data-selected]',
      title: t('Pick a few'),
      text: keyed(tx('{select} picks a conversation; {next} and {previous} pick the next or the one before. Pick two now.', { select: kb('select'), next: kb('select-next'), previous: kb('select-previous') })),
      optional: true,
      watch: () => () => checked() >= 2,
    },
    {
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('All at once'),
      text: keyed(tx('{done}, {delete}, {star}, {read} and {move} act on everything picked. Press {done} now.', { done: kb('done'), delete: kb('delete'), star: kb('star'), read: kb('read'), move: kb('move') })),
      optional: true,
      watch: () => {
        before = rows().length
        return () => rows().length < before
      },
    },
    {
      title: t('Take it back'),
      text: keyed(tx('{key} takes back the last Done, Delete, move or star. Press it now.', { key: kb('undo') })),
      watch: () => () => rows().length >= before,
    },
    {
      target: '.list .list-row[data-selected]',
      title: t('Not now'),
      text: keyed(tx('{key} snoozes a conversation until tomorrow, or a time you type, like “fri 3pm”. Press it now, then pick a time or {esc}.', { key: kb('snooze'), esc: key('Esc') })),
      optional: true,
      watch: openedAndClosed('.scrim.high .palette'),
    },
    {
      target: '.list .list-row[data-selected]',
      title: t('Quiet a thread'),
      text: keyed(tx('{key} mutes a conversation: it, and whatever comes for it later, goes to Done.', { key: kb('mute') })),
      optional: true,
    },
    {
      target: `header button[aria-label="${t('Select all')}"]`,
      title: t('The whole list'),
      text: keyed(tx('{key}, or this box, picks the whole list. Press it now; {esc} lets go.', { key: kb('select-all'), esc: key('Esc') })),
      optional: true,
      watch: () => () => rows().length > 0 && checked() === rows().length,
    },
  ]
}

/**
 * The writing tour, starting from opening the composer: formatting, Send and its neighbours, the signature, the
 * separate window, and discarding the practice message. Its composer steps render above the composer.
 */
function writingTour({ kb }: { kb: Kb }): TourStep[] {
  const inComposer = (selector: string) => `.composer:not(.windowed) ${selector}`
  return [
    {
      target: `header button[aria-label="${t('Compose')}"]`,
      title: t('Write a message'),
      text: keyed(tx('{key}, from anywhere, or Compose here starts a new message. Start one now.', { key: kb('compose') })),
      watch: () => () => Boolean(document.querySelector('.composer:not(.windowed)')),
    },
    {
      target: inComposer('.composer-text'),
      title: t('Write as it shows'),
      text: keyed(tx('Bold shows as bold, with no marks. Type a word, select it and press {bold}.', { bold: key(EDITING.bold) })),
      optional: true,
      over: true,
      watch: () => () => Boolean(document.querySelector(inComposer('.composer-text strong'))),
    },
    {
      target: inComposer('.composer-text'),
      title: t('Your signature'),
      text: <>{t('Your signature is already below, and follows the From line. Settings → Writing sets it.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer('.composer-foot .primary'),
      title: t('Send'),
      text: keyed(tx('{key} sends it, and {undo} takes it back for a few seconds after.', { key: key(COMPOSING.send), undo: kb('undo') })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Later')}"]`),
      title: t('Send later'),
      text: keyed(tx('{key} sends it at a time you pick, such as tomorrow morning or “mon 9am”.', { key: key(COMPOSING['send-later']) })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Remind')}"]`),
      title: t('Remind me'),
      text: keyed(tx('{key} brings the message back to your inbox if nobody answers by a time you pick.', { key: key(COMPOSING.remind) })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Attach')}"]`),
      title: t('Files'),
      text: <>{t('Attach files here, or drop them on the message. Say “see attached” without one, and Dispatch asks.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Template')}"]`),
      title: t('Templates'),
      text: <>{t('Save what you wrote as a template, then type ; and its name to start from it.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-head button[aria-label="${t('Open in its own window')}"]`),
      title: t('A window of its own'),
      text: keyed(tx('{key} moves the message to a window of its own, to read your mail beside it.', { key: key(COMPOSING['pop-out']) })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Discard')}"]`),
      title: t('Let it go'),
      text: keyed(tx('Discard this one, or press {esc} to close it and keep it in Drafts.', { esc: key('Esc') })),
      optional: true,
      over: true,
      watch: () => () => !document.querySelector('.composer:not(.windowed)'),
    },
  ]
}

/**
 * The calendar and tasks tour: opening each, adding a calendar if none can hold events yet, creating an event and a
 * task from one line, the day panel, and (on a Mac) Apple's Reminders. Steps that ask for something advance once it
 * is done; sections turned off in Settings → Sections are skipped.
 */
function planningTour({ kb, calendar, tasks, live, addCalendar, reminders }: { kb: Kb; calendar: boolean; tasks: boolean; live: Live; addCalendar: () => void; reminders: () => void }): TourStep[] {
  const view = () => document.querySelector('header .segmented [aria-pressed="true"]')?.textContent
  return [
    ...(calendar
      ? [
          {
            target: railItem(t('Calendar')),
            title: t('Your calendar'),
            text: keyed(tx('{key}, or Calendar here, opens your calendars. Open it now.', { key: kb('calendar') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.calendar')),
          },
          // Skipped immediately when a calendar for events already exists.
          {
            target: `nav[aria-label="${t('Calendar')}"] .sidebar-foot`,
            title: t('Add a calendar'),
            text: <>{t('There is no calendar to make events in yet. Add your account’s, then come back here.')}</>,
            optional: true,
            watch: () => () => live.calendars() > 0,
            action: { label: t('Add a calendar'), run: addCalendar },
          },
          {
            target: 'header .segmented',
            title: t('Day, week, month, agenda'),
            text: keyed(tx('{day}, {week}, {month} and {agenda} switch the view; {back}, {ahead} and {today} move through it. Switch the view now.', { day: kb('calendar-day'), week: kb('calendar-week'), month: kb('calendar-month'), agenda: kb('calendar-agenda'), back: kb('calendar-back'), ahead: kb('calendar-ahead'), today: kb('calendar-today') })),
            optional: true,
            watch: () => {
              const was = view()
              return () => view() !== was
            },
          },
          {
            target: `header button[aria-label="${t('New event')}"]`,
            title: t('An event from a line'),
            text: keyed(tx('{key}, from anywhere, makes an event from one line. Press it now.', { key: kb('new-event') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.quick-event')),
          },
          {
            target: '.quick-event',
            title: t('Say when'),
            text: keyed(tx('Type what and when, like “Lunch with Anna fri 12:30 at Café Rosa”, and press {enter}.', { enter: key('↵') })),
            optional: true,
            over: true,
            watch: () => () => !document.querySelector('.quick-event'),
          },
        ]
      : []),
    ...(tasks
      ? [
          {
            target: railItem(t('Tasks')),
            title: t('Your tasks'),
            text: keyed(tx('{key}, or Tasks here, shows what is due and every list. Open it now.', { key: kb('tasks') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.tasks-view')),
          },
          {
            target: 'header .section-head-title',
            title: t('A task from a line'),
            text: keyed(tx('{key}, from anywhere, makes a task from one line; {task} makes one from a conversation. Press {key} now.', { key: kb('new-task'), task: kb('task') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.quick-task')),
          },
          {
            target: '.quick-task',
            title: t('Say what and when'),
            text: keyed(tx('Type it, like “Send Anna the contract friday 10:00 !”, where ! makes it important. Then press {enter}.', { enter: key('↵') })),
            optional: true,
            over: true,
            watch: () => () => !document.querySelector('.quick-task'),
          },
        ]
      : []),
    ...(calendar
      ? [
          {
            title: t('The day beside your mail'),
            text: keyed(tx('In your mail, {key} shows today’s events and tasks beside it. Go back with {inbox} and press {key}.', { inbox: kb('inbox'), key: kb('day-panel') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.day-panel')),
          },
          ...(mac && tasks
            ? [
                {
                  target: '.day-panel',
                  title: t('Apple’s Reminders'),
                  text: <>{t('Your lists in Apple’s Reminders can show here and in Tasks too.')}</>,
                  action: { label: t('Show your Reminders'), run: reminders },
                },
              ]
            : []),
        ]
      : []),
  ]
}

/**
 * The search tour: typing Gmail-style search words with a person the field suggests, searching, saving the search,
 * asking in plain words, and splitting the inbox by a saved search. Steps advance once what they ask is done.
 */
function searchTour({ kb, aiReady, live, setUpAi, searches }: { kb: Kb; aiReady: boolean; live: Live; setUpAi: () => void; searches: () => void }): TourStep[] {
  const field = () => document.querySelector<HTMLInputElement>('header .search-field input')
  return [
    {
      target: `header .search-field, header button[aria-label="${t('Search')}"]`,
      title: t('Search everything'),
      text: keyed(tx('{key} searches all your accounts, but Spam and Trash. Press it now.', { key: kb('search') })),
      optional: true,
      watch: () => () => Boolean(document.activeElement?.closest('header .search-field')),
    },
    {
      target: 'header .search-field',
      title: t('Gmail’s words'),
      text: keyed(tx('from:, to:, subject:, has:attachment and is:unread work as in Gmail. Type from: and a few letters of a name; {tab} takes the address.', { tab: key('Tab') })),
      optional: true,
      watch: () => () => /\bfrom:\S*@/.test(field()?.value ?? ''),
    },
    {
      target: 'header .search-field',
      title: t('Search'),
      text: keyed(tx('Press {enter} to search.', { enter: key('↵') })),
      optional: true,
      watch: () => () => live.search() !== '',
    },
    // Shows the results, or the empty result, which can be saved too.
    {
      target: '.panes',
      title: t('Keep a search'),
      text: keyed(tx('{key} keeps this search by a name, below the field. Save it now.', { key: kb('save-search') })),
      optional: true,
      watch: () => {
        const saved = live.searches()
        return () => live.searches() > saved
      },
    },
    aiReady
      ? { target: 'header .search-field', title: t('As you’d say it'), text: <>{t('Type ? and what you want: “? the flight to Lisbon in May”.')}</>, optional: true }
      : {
          target: 'header .search-field',
          title: t('As you’d say it'),
          text: <>{t('With AI, ? and what you want finds it: “? the flight to Lisbon in May”.')}</>,
          optional: true,
          action: { label: t('Set up AI'), run: setUpAi },
        },
    {
      target: 'nav.splits, header .search-field',
      title: t('Split the inbox'),
      text: keyed(tx('A saved search can be a tab of its own in the inbox, like Team for from:@northwind.com. {inbox} and the keys after it switch tabs.', { inbox: kb('split-1') })),
      action: { label: t('Saved searches'), run: searches },
    },
  ]
}

/**
 * The people tour: the person panel beside a conversation, actions on a person, People, adding an address book if
 * People is empty, and finding someone. Steps advance once what they ask is done.
 */
function peopleTour({ kb, people, live, addressBooks }: { kb: Kb; people: boolean; live: Live; addressBooks: () => void }): TourStep[] {
  return [
    {
      target: '.list',
      title: t('Click any mail'),
      text: <>{t('Click any mail to read it.')}</>,
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    {
      target: 'aside.person',
      title: t('Who they are'),
      text: keyed(tx('Beside the conversation: who you’d answer, your mail with them and the files you sent. {key} shows or hides it.', { key: kb('person-panel') })),
      optional: true,
    },
    {
      target: 'aside.person .profile',
      title: t('What to do with them'),
      text: t('Click their picture to write to them, find your mail with them, save or block them. Try it now.'),
      optional: true,
      watch: () => () => Boolean(document.querySelector('.context-menu')),
    },
    ...(people
      ? [
          {
            target: railItem(t('People')),
            title: t('People'),
            text: keyed(tx('{key}, or People here, lists everyone you’ve written to. Open it now.', { key: kb('contacts') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.contacts')),
          },
          // Skipped immediately when People has someone; `ready` waits briefly for the list to load.
          {
            target: 'header .section-head-title',
            title: t('No one here yet'),
            text: <>{t('People fills up as you write to people. Add an address book to have your contacts here now.')}</>,
            optional: true,
            ready: () => live.contacts() !== null,
            watch: () => () => (live.contacts() ?? 0) > 0,
            action: { label: t('Address books'), run: addressBooks },
          },
          // Skipped while People is empty.
          {
            target: '.contacts .list',
            title: t('Search people'),
            text: keyed(tx('{key} searches people by name, address or organisation. Try it now.', { key: kb('people-search') })),
            optional: true,
            watch: () => () => live.contactFilter().trim() !== '',
          },
        ]
      : []),
  ]
}

/** Colors of the user's own folders in the sidebar, read from their icons. */
const folderColors = () => [...document.querySelectorAll<SVGElement>('nav .item.own svg')].map((icon) => icon.style.color).join()

/**
 * The "make it yours" tour: where mail opens, panel sizes, a folder's color (creating a folder first if there is none),
 * shortcuts and appearance.
 */
function yoursTour({ kb, beside, toggleBeside, newFolder, settings }: { kb: Kb; beside: boolean; toggleBeside: () => void; newFolder: () => void; settings: (section: 'shortcuts' | 'appearance') => void }): TourStep[] {
  const sash = () => document.querySelector('.sash')?.getBoundingClientRect().left
  return [
    {
      target: '.panes',
      title: t('Mail beside the list'),
      text: <>{t('A conversation opens in place of the list, to its right, or below it. Try another now.')}</>,
      action: { label: beside ? t('In place of the list') : t('To the right of the list'), run: toggleBeside },
      watch: () => {
        const was = Boolean(document.querySelector('.beside.split'))
        return () => Boolean(document.querySelector('.beside.split')) !== was
      },
    },
    {
      target: '.sash',
      title: t('Sizes'),
      text: <>{t('Drag this edge to resize the panel; double-click it to reset. Drag it now.')}</>,
      optional: true,
      watch: () => {
        const was = sash()
        return () => sash() !== was
      },
    },
    // Only the user's own folders take a color, not Inbox, Sent and other server-defined ones; skipped when one exists.
    {
      target: 'nav section',
      title: t('A folder of your own'),
      text: keyed(tx('Folders of your own can have a color. Make one now: {key} → New folder, or right-click your account.', { key: kb('palette') })),
      optional: true,
      watch: () => () => Boolean(document.querySelector('nav .item.own')),
      action: { label: t('New folder'), run: newFolder },
    },
    {
      target: 'nav .item.own',
      title: t('Folder colors'),
      text: keyed(tx('Right-click your folder → Color…, or {key} → Folder color. Color it now.', { key: kb('palette') })),
      optional: true,
      // Advances once a folder's color changes, not when its menu opens.
      watch: () => {
        const was = folderColors()
        return () => folderColors() !== was
      },
    },
    {
      target: railItem(t('Settings')),
      title: t('Your own keys'),
      text: <>{t('In Settings → Shortcuts, click a key to change it, or add a second.')}</>,
      action: { label: t('Shortcuts'), run: () => settings('shortcuts') },
    },
    {
      title: t('How it looks'),
      text: <>{t('Light or dark, text size and rows: Settings → Appearance.')}</>,
      action: { label: t('Appearance'), run: () => settings('appearance') },
    },
  ]
}
