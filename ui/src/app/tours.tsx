import { Fragment, type ReactNode } from 'react'
import { t, tx } from '../i18n'
import { shown } from '../keys'
import { computer, mac } from '../platform'
import type { TourStep } from '../Tour'

/** A shortcut's key, as a tour's text shows it. */
type Kb = (id: string) => ReactNode
/** A key that is no shortcut's, such as the composer's, as a tour's text shows it. */
const key = (keys: string) => <kbd key={keys}>{shown(keys)}</kbd>
/** A text with keys in it, each piece keyed by its place, as a text may show the same key twice. */
const keyed = (pieces: ReactNode[]) => <>{pieces.map((piece, i) => <Fragment key={i}>{piece}</Fragment>)}</>
/** A sidebar item, found by its name in the language shown. */
const sidebarItem = (name: string) => `nav .item[title^="${name}"]`

/**
 * The tour of the window, which the first account's inbox starts with: the list, a conversation, the toolbar and the
 * hints, with the keys as they are set; the last step offers to make Dispatch the mail app, where it isn't.
 */
export function windowTour({ kb, makeDefault }: { kb: Kb; makeDefault?: () => void }): TourStep[] {
  // Which row is selected, by its place in the list; -1 before the list has loaded and picked one.
  const selectedAt = () => [...document.querySelectorAll('.list .row')].findIndex((row) => row.hasAttribute('data-selected'))
  return [
    {
      target: '.list .row[data-selected]',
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
      target: '.list .row[data-selected]',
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
      // The toolbar's buttons are found by their names, in the language shown.
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('Done with it'),
      text: keyed(tx('{done} takes a conversation out of the inbox into Done. Nothing is deleted, and {undo} undoes it.', { done: kb('done'), undo: kb('undo') })),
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
 * The tour of AI: asking all the mail, a clicked mail's summary, writing and search, and where it is set up. With AI
 * ready, each step that asks for a key goes on once it is pressed; before, the steps say what AI would do, and the
 * summary's offers to set it up, once a mail is open.
 */
export function aiTour({ kb, aiReady, setUp }: { kb: Kb; aiReady: boolean; setUp: () => void }): TourStep[] {
  const setUpAi = { label: t('Set up AI'), run: setUp }
  return [
    {
      target: '.list',
      title: t('Ask your mail'),
      text: keyed(tx('In the list, {key} asks all your mail a question, like “when does my lease end?”. The answer names its sources.', { key: kb('ai') })),
      optional: true,
    },
    {
      target: '.list',
      title: t('Click any mail'),
      text: <>{t('Click any mail to read it.')}</>,
      optional: true,
      watch: () => () => Boolean(document.querySelector('.reader')),
    },
    // The subject is pointed at, not the whole conversation, which is taller than the window.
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
          text: keyed(computer(tx('With AI, {key} sums it up, and takes questions about it. It uses your own key or a model on this Mac, and only what you ask about is sent. Set it up to try it.', { key: kb('ai') }))),
          optional: true,
          action: setUpAi,
        },
    ...(aiReady
      ? [
          {
            target: '.ai-panel',
            title: t('Ask about it'),
            text: <>{t('Ask about the conversation below the summary. Suggest tasks finds what it asks of you.')}</>,
            optional: true,
          },
        ]
      : []),
    {
      target: `header button[aria-label="${t('Compose')}"]`,
      title: t('Write with AI'),
      text: keyed(tx('In a message, {key} writes from a line of what it should say, or rewrites what you wrote: shorter, friendlier, in German. You read it before it goes.', { key: kb('ai') })),
    },
    {
      target: `header .search, header button[aria-label="${t('Search')}"]`,
      title: t('Search as you’d say it'),
      text: keyed(tx('Search with {key}, then type ? and what you want: “? invoices from last spring with a PDF”.', { key: kb('search') })),
      optional: true,
    },
    {
      target: `nav .item[title^="${t('Settings')}"]`,
      title: t('Settings → AI'),
      text: <>{t('The provider, its models, whose mail may be sent, and what this month has cost.')}</>,
      action: aiReady ? { label: t('AI settings'), run: setUpAi.run } : setUpAi,
    },
  ]
}

/** What the tours ask about the app as each step is watched, read when asked rather than when the steps were made. */
export type Live = {
  /** How many calendars events can be made in. */
  calendars: () => number
  /** How many people People lists, or null before they have come. */
  contacts: () => number | null
  /** What People is filtered by. */
  contactFilter: () => string
  /** The search shown, '' for none. */
  search: () => string
  /** How many searches are saved. */
  searches: () => number
}

const rows = () => [...document.querySelectorAll('.list .row')]
const checked = () => document.querySelectorAll('.list .row[data-checked]').length
/** Done once `selector` has shown and gone again: a sheet opened and closed, whatever was picked in it. */
const openedAndClosed = (selector: string) => () => {
  let opened = false
  return () => {
    if (document.querySelector(selector)) opened = true
    return opened && !document.querySelector(selector)
  }
}

/**
 * The tour of getting through the inbox, on its own mail: picking two conversations, marking them done and undoing it,
 * snoozing one, muting, and picking the whole list. Each step goes on once it is done.
 */
// How many conversations the list had before the triage tour marked them done, which Undo brings back: kept apart from
// the steps, which are made again as the window changes.
let before = 0

export function triageTour({ kb }: { kb: Kb }): TourStep[] {
  return [
    {
      target: '.list .row[data-selected]',
      title: t('Pick a few'),
      text: keyed(tx('{select} picks a conversation, and {next} and {previous} pick the next and the one before too. Pick two now.', { select: kb('select'), next: kb('select-next'), previous: kb('select-previous') })),
      optional: true,
      watch: () => () => checked() >= 2,
    },
    {
      target: `header button[aria-label="${t('Done')}"]`,
      title: t('All at once'),
      text: keyed(tx('{done}, {delete}, {star}, {read} and {move} act on everything picked. Press {done} now: both go to Done.', { done: kb('done'), delete: kb('delete'), star: kb('star'), read: kb('read'), move: kb('move') })),
      optional: true,
      watch: () => {
        before = rows().length
        return () => rows().length < before
      },
    },
    {
      title: t('Take it back'),
      text: keyed(tx('Nothing is deleted, and {key} takes back the last Done, Delete, move or star. Press it now to bring them back.', { key: kb('undo') })),
      watch: () => () => rows().length >= before,
    },
    {
      target: '.list .row[data-selected]',
      title: t('Not now'),
      text: keyed(tx('{key} snoozes a conversation until later today, tomorrow, next week or a time you type, like “fri 3pm”. Press it now, then pick a time or press {esc}.', { key: kb('snooze'), esc: key('Esc') })),
      optional: true,
      watch: openedAndClosed('.scrim.high .palette'),
    },
    {
      target: '.list .row[data-selected]',
      title: t('Quiet a thread'),
      text: keyed(tx('{key} mutes a conversation: it goes to Done, and whatever comes for it later goes there too, read.', { key: kb('mute') })),
      optional: true,
    },
    {
      target: `header button[aria-label="${t('Select all')}"]`,
      title: t('The whole list'),
      text: keyed(tx('{key}, or this box, picks every conversation in the list. Press it now, and {esc} lets go again.', { key: kb('select-all'), esc: key('Esc') })),
      optional: true,
      watch: () => () => rows().length > 0 && checked() === rows().length,
    },
  ]
}

/**
 * The tour of writing a message, from opening the composer: formatting, Send and what goes beside it, the signature, a
 * window of its own, and discarding the message written to try it. Its steps about the composer show above it.
 */
export function writingTour({ kb }: { kb: Kb }): TourStep[] {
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
      text: keyed(tx('Bold shows bold and a list as a list, with no marks to see. Type a word, select it and press {bold}.', { bold: key('⌘B') })),
      optional: true,
      over: true,
      watch: () => () => Boolean(document.querySelector(inComposer('.composer-text strong'))),
    },
    {
      target: inComposer('.composer-text'),
      title: t('Your signature'),
      text: <>{t('Your signature is already below what you write, and changes with the From line. Settings → Writing sets it, and snippets: ; and a snippet’s name puts it in.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer('.composer-foot .primary'),
      title: t('Send'),
      text: keyed(tx('{key} sends it, and {undo} takes it back for a few seconds after.', { key: key('⌘↵'), undo: kb('undo') })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Later')}"]`),
      title: t('Send later'),
      text: keyed(tx('{key} sends it at a time you pick, such as tomorrow morning or “mon 9am”.', { key: key('⌘⇧↵') })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Remind')}"]`),
      title: t('Remind me'),
      text: keyed(tx('{key} brings the message back to the top of your inbox if nobody has answered it by a time you pick.', { key: key('⌘⇧H') })),
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Attach')}"]`),
      title: t('Files'),
      text: <>{t('Attach files here, or drop them on the message. If it says “see attached” and nothing is, Dispatch asks before it sends.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-foot button[aria-label="${t('Template')}"]`),
      title: t('Templates'),
      text: <>{t('Save what you wrote as a template, and start another message from it by typing ; and its name.')}</>,
      optional: true,
      over: true,
    },
    {
      target: inComposer(`.composer-head button[aria-label="${t('Open in its own window')}"]`),
      title: t('A window of its own'),
      text: keyed(tx('{key} moves the message to a window of its own, to read your mail beside it.', { key: key('⌘⇧O') })),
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
 * The tour of the calendar and tasks: opening each, adding a calendar where there is none to make events in yet, making
 * an event and a task from one line, and the day beside the mail; on a Mac, Apple's Reminders. Each step that asks for
 * something goes on once it is done. What Settings → Views turned off is left out.
 */
export function planningTour({ kb, calendar, tasks, live, addCalendar, reminders }: { kb: Kb; calendar: boolean; tasks: boolean; live: Live; addCalendar: () => void; reminders: () => void }): TourStep[] {
  const view = () => document.querySelector('.calendar-head .segmented [aria-pressed="true"]')?.textContent
  return [
    ...(calendar
      ? [
          {
            target: sidebarItem(t('Calendar')),
            title: t('Your calendar'),
            text: keyed(tx('{key}, or Calendar here, shows your calendars in place of the list. Open it now.', { key: kb('calendar') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.calendar')),
          },
          // Goes on at once where there is a calendar to make events in.
          {
            target: `.calendar-head button[aria-label="${t('Manage calendars')}"]`,
            title: t('Add a calendar'),
            text: <>{t('There is no calendar to make events in yet. Add your account’s, from Google, Microsoft or its CalDAV server, and come back here.')}</>,
            optional: true,
            watch: () => () => live.calendars() > 0,
            action: { label: t('Add a calendar'), run: addCalendar },
          },
          {
            target: '.calendar-head .segmented',
            title: t('Day, week, month, agenda'),
            text: keyed(tx('{day}, {week}, {month} and {agenda} switch the view, {back} and {ahead} go back and ahead, and {today} comes back to today. Switch the view now.', { day: kb('calendar-day'), week: kb('calendar-week'), month: kb('calendar-month'), agenda: kb('calendar-agenda'), back: kb('calendar-back'), ahead: kb('calendar-ahead'), today: kb('calendar-today') })),
            optional: true,
            watch: () => {
              const was = view()
              return () => view() !== was
            },
          },
          {
            target: `.calendar-head button[aria-label="${t('New event')}"]`,
            title: t('An event from a line'),
            text: keyed(tx('{key}, from anywhere, makes an event from one line, read as you type. Press it now.', { key: kb('new-event') })),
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
            target: sidebarItem(t('Tasks')),
            title: t('Your tasks'),
            text: keyed(tx('{key}, or Tasks here, shows what is due today, what comes later, and every list. Open it now.', { key: kb('tasks') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.tasks-view')),
          },
          {
            target: '.tasks-head',
            title: t('A task from a line'),
            text: keyed(tx('{key}, from anywhere, makes a task from one line, and {task} on a conversation makes one from it. Press {key} now.', { key: kb('new-task'), task: kb('task') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.quick-task')),
          },
          {
            target: '.quick-task',
            title: t('Say what and when'),
            text: keyed(tx('Type it, like “Send Anna the contract friday 10:00 !”: due on Friday at ten, and important. Then press {enter}.', { enter: key('↵') })),
            optional: true,
            over: true,
            watch: () => () => !document.querySelector('.quick-task'),
          },
        ]
      : []),
    {
      title: t('The day beside your mail'),
      text: keyed(tx('Back in your mail, with {inbox}, {key} shows today at the right, with its events and tasks. Go back and press {key}.', { inbox: kb('inbox'), key: kb('day-panel') })),
      optional: true,
      watch: () => () => Boolean(document.querySelector('.day-panel')),
    },
    ...(mac && tasks
      ? [
          {
            target: '.day-panel',
            title: t('Apple’s Reminders'),
            text: <>{t('Your lists in Apple’s Reminders can show here and in Tasks too, beside your accounts’.')}</>,
            action: { label: t('Show your Reminders'), run: reminders },
          },
        ]
      : []),
  ]
}

/**
 * The tour of search, typed in: Gmail's words with a person the field suggests, searching, saving the search, searching
 * as you'd say it, and splitting the inbox by a saved search. Each step that asks for something goes on once it is done.
 */
export function searchTour({ kb, aiReady, live, setUpAi, searches }: { kb: Kb; aiReady: boolean; live: Live; setUpAi: () => void; searches: () => void }): TourStep[] {
  const field = () => document.querySelector<HTMLInputElement>('header .search input')
  return [
    {
      target: `header .search, header button[aria-label="${t('Search')}"]`,
      title: t('Search everything'),
      text: keyed(tx('{key} searches every folder of every account, but Spam and Trash. Press it now.', { key: kb('search') })),
      optional: true,
      watch: () => () => Boolean(document.activeElement?.closest('header .search')),
    },
    {
      target: 'header .search',
      title: t('Gmail’s words'),
      text: keyed(tx('from:, to:, subject:, has:attachment and is:unread work as in Gmail, in every account. Type from: and the first letters of someone who writes to you, and {tab} takes the address suggested.', { tab: key('Tab') })),
      optional: true,
      watch: () => () => /\bfrom:\S*@/.test(field()?.value ?? ''),
    },
    {
      target: 'header .search',
      title: t('Search'),
      text: keyed(tx('Press {enter} to search.', { enter: key('↵') })),
      optional: true,
      watch: () => () => live.search() !== '',
    },
    // What it found shows here, or that it found nothing, which can be kept as well.
    {
      target: '.panes',
      title: t('Keep a search'),
      text: keyed(tx('This is what it found. {key} keeps the search by a name, below the field and in {palette}. Save it now.', { key: kb('save-search'), palette: kb('palette') })),
      optional: true,
      watch: () => {
        const saved = live.searches()
        return () => live.searches() > saved
      },
    },
    aiReady
      ? { target: 'header .search', title: t('As you’d say it'), text: <>{t('Type ? and what you want: “? the flight to Lisbon in May”.')}</>, optional: true }
      : {
          target: 'header .search',
          title: t('As you’d say it'),
          text: <>{t('With AI, ? and what you want finds it: “? the flight to Lisbon in May”.')}</>,
          optional: true,
          action: { label: t('Set up AI'), run: setUpAi },
        },
    {
      target: 'nav.splits, header .search',
      title: t('Split the inbox'),
      text: keyed(tx('A saved search can split the inbox into a tab of its own, like Team for from:@northwind.com. {inbox} is Inbox, and the keys after it the tabs.', { inbox: kb('split-1') })),
      action: { label: t('Saved searches'), run: searches },
    },
  ]
}

/**
 * The tour of people: the person panel beside a conversation, what to do with someone, People, adding an address book
 * where People has no one yet, and finding someone. Each step that asks for something goes on once it is done.
 */
export function peopleTour({ kb, people, live, addressBooks }: { kb: Kb; people: boolean; live: Live; addressBooks: () => void }): TourStep[] {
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
      text: keyed(tx('Beside the conversation: the person you’d answer, how much mail you have with each other, and the files you sent. {key} shows or hides it.', { key: kb('person-panel') })),
      optional: true,
    },
    {
      target: 'aside.person .profile',
      title: t('What to do with them'),
      text: keyed(tx('A click on their picture, or {key}, shows what you can do with them: write to them, find all your mail, save them to your contacts, or block them. Try it now.', { key: kb('person-menu') })),
      optional: true,
      watch: () => () => Boolean(document.querySelector('.context-menu')),
    },
    ...(people
      ? [
          {
            target: sidebarItem(t('People')),
            title: t('People'),
            text: keyed(tx('{key}, or People here, lists everyone you have written to, in every account. Open it now.', { key: kb('contacts') })),
            optional: true,
            watch: () => () => Boolean(document.querySelector('.contacts')),
          },
          // Goes on at once where People has someone; it waits a moment for them to come.
          {
            target: '.contacts-head',
            title: t('No one here yet'),
            text: <>{t('People fills up as you write to people. Add an address book, iCloud’s, Fastmail’s or your company’s, to have your contacts here now.')}</>,
            optional: true,
            ready: () => live.contacts() !== null,
            watch: () => () => (live.contacts() ?? 0) > 0,
            action: { label: t('Address books'), run: addressBooks },
          },
          // Left out while People has no one to find.
          {
            target: '.contacts .list',
            title: t('Find someone'),
            text: keyed(tx('{key} finds someone by name, address or organisation. Press it and type a name now.', { key: kb('search') })),
            optional: true,
            watch: () => () => live.contactFilter().trim() !== '',
          },
        ]
      : []),
  ]
}

/**
 * The tour of making Dispatch yours: where mail opens, the panels' sizes, a folder's color, making a folder of your own
 * first where there is none, shortcuts and how it looks.
 */
/** The colors of the folders of your own in the sidebar, as their icons show them. */
const folderColors = () => [...document.querySelectorAll<SVGElement>('nav .item.own svg')].map((icon) => icon.style.color).join()

export function yoursTour({ kb, beside, toggleBeside, newFolder, settings }: { kb: Kb; beside: boolean; toggleBeside: () => void; newFolder: () => void; settings: (section: 'shortcuts' | 'appearance') => void }): TourStep[] {
  const sash = () => document.querySelector('.sash')?.getBoundingClientRect().left
  return [
    {
      target: '.panes',
      title: t('Mail beside the list'),
      text: <>{t('A conversation opens in place of the list, to its right, or below it, with the list beside it. Try another now.')}</>,
      action: { label: beside ? t('In place of the list') : t('To the right of the list'), run: toggleBeside },
      watch: () => {
        const was = Boolean(document.querySelector('.beside.split'))
        return () => Boolean(document.querySelector('.beside.split')) !== was
      },
    },
    {
      target: '.sash',
      title: t('Sizes'),
      text: <>{t('Drag this edge to make the panel wider or narrower; a double-click gives it its standard size again. Drag it now.')}</>,
      optional: true,
      watch: () => {
        const was = sash()
        return () => sash() !== was
      },
    },
    // Only folders of your own take a color, not Inbox, Sent or the others the server keeps; goes on at once with one.
    {
      target: 'nav section',
      title: t('A folder of your own'),
      text: keyed(tx('Folders of your own can have a color, unlike Inbox or Sent. Make one now: {key} → New folder, or a right-click on your account.', { key: kb('palette') })),
      optional: true,
      watch: () => () => Boolean(document.querySelector('nav .item.own')),
      action: { label: t('New folder'), run: newFolder },
    },
    {
      target: 'nav .item.own',
      title: t('Folder colors'),
      text: keyed(tx('Right-click your folder, pick Color… and a color, or {key} → Folder color. Color it now.', { key: kb('palette') })),
      optional: true,
      // Goes on once a folder has its color, not as its menu opens.
      watch: () => {
        const was = folderColors()
        return () => folderColors() !== was
      },
    },
    {
      target: sidebarItem(t('Settings')),
      title: t('Your own keys'),
      text: <>{t('Settings → Shortcuts lists every shortcut: click a key and press another, or add a second.')}</>,
      action: { label: t('Shortcuts'), run: () => settings('shortcuts') },
    },
    {
      title: t('How it looks'),
      text: <>{t('Light or dark, the text’s size, and one-line rows or roomy ones with pictures: Settings → Appearance.')}</>,
      action: { label: t('Appearance'), run: () => settings('appearance') },
    },
  ]
}
