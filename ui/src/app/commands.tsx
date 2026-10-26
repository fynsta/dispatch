// ⌘K’s commands: every one the palette lists, by what is shown and what can be done to it, as App hands them its state.
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { accountName, CONTACTS, FEEDS, mboxUrl, type Account, type Folder, type KeptDraft, type ListOrder, type Person, type Reminder, type Scheduled, type Settings, type Summary } from '../api'
import { withWords } from '../commandWords'
import { named, type Command } from '../components/Palette'
import { TOURS, type TourName } from '../components/Tour'
import { t, tn } from '../i18n'
import type { Bodies } from '../mail/bodies'
import { copyCode } from '../mail/Code'
import { folderName, roleName } from '../mail/folders'
import type { ReaderControl } from '../mail/Reader'
import { TOGETHER, type View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { computer } from '../platform'
import type { Section } from '../settings/Settings'
import { feedActions } from './feeds'
import { folderActions } from './folders'
import { timeOf, type Desktop, type Overlay } from './shared'
import { SIDEBAR_RAIL } from './sizes'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose, type Answering } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useMailList } from './useMailList'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'

/** The commands for what shows and what is picked, each with its group, keys and what it does. */
export function appCommands(scope: CommandScope): Command[] {
  const {
    calendar, tasks, people, booking, searchCommands, feedOps, folderOps, compose, forwardAll, reply,
    composeInWindow, templates, startFrom, composing, openKept, editScheduled, openThread, current, targets,
    pickAll, oldestOnTop, isDoneless, markDone, star, toggleRead, remove, chooseFolder, chooseLabels, snooze, move,
    unsubscribe, isMuted, toggleMute, spam, openInBrowser, print, saveEml, withFiles, saveAttachments, saveMbox,
    importFolder, importInput, download, k, mailOnly, dictating, isFeed, answering, openSettings, windowCommands,
    calendarOn, tasksOn, elsewhere, peopleOn, inContacts, openSearch, undoLast, inFeeds, labelling, viewRole,
    listCommands, showOriginal, openConversationLength, refresh, saveSettings, feedOfView, sidebar, toggleSidebar,
    rail, personThread, personVisible, shownPerson, pane, updateDispatch, makeDefaultMailApp, together, show,
    desktop, settings, exposed, setBccRequest, bodies, setOverlay, setTouring, keptDrafts, scheduled, reminders,
    setView, folders, accounts, reader, waitingCommands, cancelReminder, notify
  } = scope
  // The one-time code of the message read, or else the newest in the conversation that brings one.
  const code = () => {
    const of = (m?: Summary) => (m && m.accountId !== FEEDS ? bodies.ready(m)?.code : undefined)
    return of(reader.current?.focused()) ?? reader.current?.printable().messages.map(of).findLast(Boolean)
  }
  return withWords([
    { id: 'compose', label: t('Compose'), group: t('Actions'), keys: k('compose'), run: () => compose() },
    ...(openThread && mailOnly ? [{ id: 'forward-all', label: t('Forward the whole conversation'), group: t('Actions'), keys: k('forward-all'), run: forwardAll }] : []),
    ...(dictating
      ? [
          { id: 'dictate', label: t('Dictate a message'), group: t('Actions'), run: () => compose(true) },
          ...(openThread && !isFeed(openThread) ? [{ id: 'dictate-reply', label: t('Dictate a reply'), group: t('Actions'), keys: k('dictate-reply'), run: () => reply('reply', true, answering()) }] : []),
        ]
      : []),
    { id: 'voice-settings', label: t('Dictation settings'), group: t('Settings'), run: () => openSettings('writing') },
    ...(desktop.windows ? [{ id: 'compose-window', label: t('Compose in its own window'), group: t('Actions'), keys: k('compose-window'), run: composeInWindow }] : []),
    ...(desktop.windows ? windowCommands() : []),
    ...templates.map((template) => ({ id: `template ${template.id}`, ...named('New message from ;{name}', { name: template.name }), group: t('Templates'), run: () => startFrom(template) })),
    ...(calendarOn ? calendar.commands(openThread?.id) : [{ id: 'calendar-on', label: t('Turn on the calendar'), group: t('Calendar'), run: () => openSettings('views') }]),
    ...(tasksOn
      ? tasks.commands({
          fromConversation: !elsewhere && mailOnly && current ? () => void tasks.taskFrom(targets()[0]) : undefined,
          suggest: openThread && mailOnly && settings.ai?.ready ? () => void reader.current?.act('ai-tasks') : undefined,
        })
      : [{ id: 'tasks-on', label: t('Turn on Tasks'), group: t('Tasks'), run: () => openSettings('views') }]),
    ...(peopleOn ? [] : [{ id: 'people-on', label: t('Turn on People'), group: t('People'), run: () => openSettings('views') }]),
    ...(peopleOn ? [{ id: 'new-contact', label: t('New contact'), group: t('People'), keys: inContacts && !openThread ? k('compose') : undefined, run: people.newContact }] : []),
    ...(peopleOn ? [{ id: 'new-group', label: t('New group'), group: t('People'), run: people.newGroup }] : []),
    { id: 'address-books', label: t('Address books'), group: t('People'), run: () => openSettings('address-books') },
    ...booking.commands(Boolean(composing)),
    ...(composing && exposed ? [{ id: 'move-to-bcc', label: t('Move to Bcc'), group: t('Actions'), run: () => setBccRequest((n) => n + 1) }] : []),
    { id: 'search', label: t('Search'), group: t('Actions'), keys: k('search'), run: openSearch },
    ...searchCommands(),
    { id: 'undo', label: t('Undo'), group: t('Actions'), keys: k('undo'), run: undoLast },
    { id: 'select-all', label: t('Select all'), group: t('Actions'), keys: k('select-all'), run: () => pickAll() },
    // What E, S, ⇧U and # do to the conversations under the cursor or picked, as the row's menu has them.
    ...(current && (mailOnly || inFeeds)
      ? [
          ...(mailOnly && !targets().every(isDoneless) ? [{ id: 'done', label: t('Done'), group: t('Actions'), keys: k('done'), run: () => markDone(targets()) }] : []),
          { id: 'star', label: targets().some((t) => !t.starred) ? t('Star') : t('Unstar'), group: t('Actions'), keys: k('star'), run: () => star(targets()) },
          { id: 'read', label: targets().some((t) => !t.seen) ? t('Mark read') : t('Mark unread'), group: t('Actions'), keys: k('read'), run: () => toggleRead(targets()) },
          { id: 'delete', label: t('Delete'), group: t('Actions'), keys: k('delete'), run: () => remove(targets(), tn(targets().length, 'Deleted', '{n} deleted')) },
        ]
      : []),
    // Answering what is shown: the conversation read, or the one under the cursor.
    ...(mailOnly && current
      ? [
          { id: 'reply', label: t('Reply'), group: t('Actions'), keys: k('reply'), run: () => reply('reply', false, answering()) },
          { id: 'reply-all', label: t('Reply all'), group: t('Actions'), keys: k('reply-all'), run: () => reply('all', false, answering()) },
          { id: 'forward', label: t('Forward'), group: t('Actions'), keys: k('forward'), run: () => reply('forward', false, answering()) },
        ]
      : []),
    ...(mailOnly
      ? [
          { id: 'move', label: t('Move to folder'), group: t('Actions'), keys: k('move'), run: () => chooseFolder(targets()) },
          ...(labelling ? [{ id: 'label', label: t('Label'), group: t('Actions'), keys: k('label'), run: () => chooseLabels(targets()) }] : []),
          { id: 'snooze', label: viewRole === 'snoozed' ? t('Snooze until another time') : t('Snooze'), group: t('Actions'), keys: k('snooze'), run: () => snooze(targets()) },
          ...(viewRole === 'snoozed'
            ? [{ id: 'unsnooze', label: t('Unsnooze'), group: t('Actions'), run: () => move(targets(), 'inbox', tn(targets().length, 'Moved to Inbox', '{n} moved to Inbox')) }]
            : []),
          { id: 'unsubscribe', label: t('Unsubscribe'), group: t('Actions'), keys: k('unsubscribe'), run: () => unsubscribe(targets()) },
          { id: 'mute', label: current && targets().every(isMuted) ? t('Unmute') : t('Mute'), group: t('Actions'), keys: k('mute'), run: () => toggleMute(targets()) },
          ...listCommands(),
          ...(current ? [{ id: 'source', label: t('Show original'), group: t('Actions'), keys: k('source'), run: showOriginal }] : []),
          { id: 'spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), group: t('Actions'), keys: k('spam'), run: () => spam(targets()) },
        ]
      : []),
    ...(openThread ? [{ id: 'find-in', label: t('Find in the conversation'), group: t('Actions'), keys: k('find-in'), run: () => reader.current?.act('find') }] : []),
    ...(openThread && desktop.print
      ? [
          { id: 'print', label: t('Print'), group: t('Actions'), keys: k('print'), run: () => print('print') },
          ...(openConversationLength > 1 ? [{ id: 'print-message', label: t('Print this message'), group: t('Actions'), run: () => print('print', true) }] : []),
        ]
      : []),
    ...(openThread && desktop.pdf
      ? [
          { id: 'save-pdf', label: t('Save as PDF'), group: t('Actions'), keys: k('save-pdf'), run: () => print('pdf') },
          ...(openConversationLength > 1 ? [{ id: 'save-pdf-message', label: t('Save this message as PDF'), group: t('Actions'), run: () => print('pdf', true) }] : []),
        ]
      : []),
    ...(mailOnly && openThread
      ? [{ id: 'save-eml', label: openConversationLength > 1 ? t('Save this message as .eml') : t('Save as .eml'), group: t('Actions'), keys: k('save-eml'), run: saveEml }]
      : []),
    ...(mailOnly && openThread && code()
      ? [{ id: 'copy-code', label: t('Copy code'), group: t('Actions'), run: () => void copyCode(code()!).then((copied) => copied && notify(t('Copied the code'))) }]
      : []),
    ...(mailOnly && openThread && withFiles()
      ? [
          {
            id: 'save-attachments',
            label: tn(bodies.ready(withFiles()!)?.attachments.length ?? 0, 'Save the attachment', 'Save all {n} attachments'),
            group: t('Actions'),
            keys: k('save-attachments'),
            run: () => saveAttachments(),
          },
        ]
      : []),
    ...(mailOnly && targets().length
      ? [
          {
            id: 'save-mbox',
            label: targets().length > 1 ? t('Save {n} conversations as mbox', { n: targets().length }) : t('Save conversation as mbox'),
            group: t('Actions'),
            keys: k('save-mbox'),
            run: () => saveMbox(targets()),
          },
        ]
      : []),
    ...(importFolder()
      ? [
          { id: 'import-mail', ...named('Import mail into {folder}', { folder: importFolder()!.name }), group: t('Folders'), keys: k('import-mail'), run: () => importInput.current?.click() },
          {
            id: 'export-folder',
            ...named('Export {folder} as mbox', { folder: importFolder()!.name }),
            group: t('Folders'),
            keys: k('export-folder'),
            run: () => download(mboxUrl({ account: importFolder()!.account, folder: importFolder()!.folder.path, name: importFolder()!.name })),
          },
        ]
      : []),
    ...(targets().some((thread) => thread.latest.link || thread.messages.some((m) => m.action ?? bodies.ready(m)?.action)) ? [{ id: 'browser', label: t('Open in the browser'), group: t('Actions'), keys: k('browser'), run: () => openInBrowser(targets()) }] : []),
    { id: 'refresh', label: t('Refresh'), group: t('Actions'), keys: k('refresh'), run: refresh },
    ...(inContacts
      ? []
      : [
          {
            id: 'list-order',
            label: inFeeds ? (oldestOnTop ? t('Show feeds newest first') : t('Show feeds oldest first')) : oldestOnTop ? t('Show mail newest first') : t('Show mail oldest first'),
            group: t('Actions'),
            run: () => {
              const order: ListOrder = oldestOnTop ? 'newest' : 'oldest'
              saveSettings(inFeeds ? { feedOrder: order } : { listOrder: order })
            },
          },
        ]),
    // Off, the feeds' commands give way to the one that turns them on.
    ...(settings.feeds
      ? [
          { id: 'subscribe', label: t('Subscribe to a feed'), group: t('Feeds'), run: () => setOverlay({ name: 'subscribe' }) },
          { id: 'new-feed-folder', label: t('New folder of feeds'), group: t('Feeds'), run: feedOps.newFeedFolder },
          { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
          ...feedOps.commands(),
        ]
      : [{ id: 'feeds-on', label: t('Turn on feeds'), group: t('Feeds'), run: () => openSettings('feeds') }]),
    // Off, AI's commands give way to the one that turns it on.
    ...(settings.ai?.ready
      ? openThread && !isFeed(openThread)
        ? [
            { id: 'ai', label: t('Summarize this conversation'), group: t('Actions'), keys: k('ai'), run: () => reader.current?.act('ai') },
            { id: 'translate', label: t('Translate this message'), group: t('Actions'), run: () => reader.current?.act('translate') },
          ]
        : [
            ...(openThread ? [{ id: 'translate', label: t('Translate this item'), group: t('Actions'), run: () => reader.current?.act('translate') }] : []),
            { id: 'ai', label: t('Ask your mail'), group: t('Actions'), keys: k('ai'), run: () => setOverlay({ name: 'ask' }) },
          ]
      : []),
    settings.ai?.on
      ? { id: 'ai-settings', label: t('AI settings'), group: t('Settings'), run: () => openSettings('ai') }
      : { id: 'ai-on', label: t('Turn on AI'), group: t('Settings'), run: () => openSettings('ai') },
    ...(feedOfView ? [{ id: 'unfollow', ...named('Unsubscribe from {feed}', { feed: feedOfView.name }), group: t('Feeds'), run: () => feedOps.confirmUnfollow([feedOfView.path]) }] : []),
    { id: 'sidebar', label: sidebar.hidden ? t('Show sidebar') : t('Hide sidebar'), group: t('Actions'), keys: k('sidebar'), run: toggleSidebar },
    {
      id: 'sidebar-rail',
      label: rail ? t('Show the sidebar in full') : t('Show the sidebar as icons'),
      group: t('Actions'),
      run: () => saveSettings({ sidebar: { ...sidebar, hidden: false }, sizes: { ...settings.sizes, sidebar: rail ? undefined : SIDEBAR_RAIL } }),
    },
    ...(personThread ? [{ id: 'person-panel', label: personVisible ? t('Hide person panel') : t('Show person panel'), group: t('Actions'), keys: k('person-panel'), run: people.togglePerson }] : []),
    ...(shownPerson ? people.personCommands(shownPerson) : []),
    { id: 'settings', label: t('Settings'), group: t('Settings'), keys: k('settings'), run: () => openSettings('general') },
    { id: 'appearance', label: t('Appearance'), group: t('Settings'), run: () => openSettings('appearance') },
    { id: 'language', label: t('Language'), group: t('Settings'), run: () => openSettings('general') },
    { id: 'notifications', label: t('Notifications'), group: t('Settings'), run: () => openSettings('notifications') },
    { id: 'saved-searches', label: t('Saved searches'), group: t('Settings'), run: () => openSettings('searches') },
    ...(
      [
        ['off', t('Open mail in place of the list')],
        ['right', t('Open mail to the right of the list')],
        ['below', t('Open mail below the list')],
      ] as const
    )
      .filter(([where]) => where !== pane)
      .map(([where, label]) => ({
        id: `reading-pane-${where}`,
        label,
        group: t('Settings'),
        run: () => saveSettings({ appearance: { ...settings.appearance, readingPane: where } }),
      })),
    { id: 'shortcut-settings', label: t('Change keyboard shortcuts'), group: t('Settings'), run: () => openSettings('shortcuts') },
    ...(desktop.updates
      ? [
          desktop.updates.status === 'ready'
            ? { id: 'update-install', label: t('Restart to update Dispatch'), group: t('Settings'), run: () => updateDispatch('install') }
            : { id: 'update-check', label: t('Check for updates'), group: t('Settings'), run: () => updateDispatch('check') },
        ]
      : []),
    ...(desktop.mailApp === 'other' ? [{ id: 'mail-app', label: t('Make Dispatch the default mail app'), group: t('Settings'), run: makeDefaultMailApp }] : []),
    {
      id: 'account-settings',
      label: t('Account settings'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('Settings for…'), ([a]) => openSettings('accounts', { name: 'settings', id: a.id })),
    },
    { id: 'accounts', label: t('Accounts'), group: t('Settings'), run: () => openSettings('accounts') },
    { id: 'add-account', label: t('Add account'), group: t('Settings'), run: () => openSettings('accounts', { name: 'email' }) },
    { id: 'writing', label: t('Signatures, snippets and templates'), group: t('Settings'), run: () => openSettings('writing') },
    { id: 'identities', label: t('Send-as addresses'), group: t('Settings'), run: () => openSettings('identities') },
    {
      id: 'autoreply',
      label: t('Auto-reply'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('Auto-reply for…'), (list) => setOverlay({ name: 'autoreply', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    { id: 'filters', label: t('Filters'), group: t('Settings'), run: () => setOverlay({ name: 'filters' }) },
    {
      id: 'new-filter',
      label: t('New filter'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('New filter for…'), (list) => setOverlay({ name: 'new-filter', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    ...folderOps.commands(),
    { id: 'shortcuts', label: t('Keyboard shortcuts'), group: t('Help'), keys: k('shortcuts'), run: () => setOverlay({ name: 'shortcuts' }) },
    { id: 'about', label: t('About Dispatch'), group: t('Help'), run: () => setOverlay({ name: 'about' }) },
    ...TOURS.map(([tour, label]) => ({ id: tour === 'window' ? 'tour' : `tour-${tour}`, label: t(label), group: t('Help'), run: () => setTouring(tour) })),
    ...waitingCommands(),
    ...keptDrafts.map((d) => ({
      id: `kept:${d.id}`,
      ...(d.to
        ? named('Open {subject} to {to}', { subject: d.subject || t('(no subject)'), to: d.to.replace(/[\s,]+$/, '') })
        : named('Open {subject}', { subject: d.subject || t('(no subject)') })),
      group: computer(d.error ? t('Kept on this Mac, not in Drafts yet: {error}', { error: d.error }) : t('Kept on this Mac, on its way to Drafts')),
      run: () => openKept(d.id),
    })),
    ...scheduled.sends
      .filter((s) => !s.soon)
      .map((s) => ({
        id: `send:${s.id}`,
        ...named('Edit {subject} to {to}', { subject: s.subject || t('(no subject)'), to: s.to.replace(/[\s,]+$/, '') }),
        group: s.error ? t('Not sent yet: {error}', { error: s.error }) : t('Scheduled for {time}', { time: timeOf(new Date(s.at)) }),
        run: () => editScheduled(s.id),
      })),
    ...reminders.map((r) => ({
      id: `remind:${r.id}`,
      ...named('Stop waiting for a reply to {subject}', { subject: r.subject || t('(no subject)') }),
      group: t('Back {time} if nobody answers', { time: timeOf(new Date(r.at)) }),
      run: () => cancelReminder(r.id),
    })),
    { id: 'inbox', label: t('Inbox'), group: t('All accounts'), keys: k('inbox'), run: () => setView({}) },
    ...(together
      ? TOGETHER.filter((role) => role !== 'inbox' && accounts.some((a) => folders[a.id]?.some((f) => f.role === role))).map((role) => ({
          id: `all:${role}`,
          label: roleName(role),
          group: t('All accounts'),
          run: () => show({ role }),
        }))
      : []),
    ...(peopleOn ? [{ id: 'contacts', label: t('People'), group: t('All accounts'), keys: k('contacts'), run: () => show({ account: CONTACTS }) }] : []),
    ...accounts.flatMap((a) => [
      ...(folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: folderName(f),
        group: accountName(a),
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
      // Starred, where the host has no folder for it: the account's starred mail, as G S shows it.
      ...(folders[a.id] && !folders[a.id].some((f) => f.role === 'starred')
        ? [{ id: `${a.id}:role:starred`, label: roleName('starred'), group: accountName(a), run: () => show({ account: a.id, role: 'starred' }) }]
        : []),
    ]),
    ...(folders[FEEDS] ?? []).map((f) => ({
      id: `${FEEDS}:${f.path}`,
      label: f.name,
      group: t('Feeds'),
      run: () => setView(f.role === 'inbox' ? { account: FEEDS } : { account: FEEDS, folder: f.path }),
    })),
  ])
}

/** What the commands take of App: what its hooks give, as they give it, and its own state and doings. */
export type CommandScope = Pick<ReturnType<typeof useCompose>, 'compose' | 'forwardAll' | 'reply' | 'composeInWindow' | 'templates' | 'startFrom' | 'composing' | 'openKept' | 'editScheduled'> &
  Pick<ReturnType<typeof useMailList>, 'openThread' | 'current' | 'targets' | 'pickAll' | 'oldestOnTop'> &
  Pick<ReturnType<typeof useTriage>, 'isDoneless' | 'markDone' | 'star' | 'toggleRead' | 'remove' | 'chooseFolder' | 'chooseLabels' | 'snooze' | 'move' | 'unsubscribe' | 'isMuted' | 'toggleMute' | 'spam' | 'openInBrowser'> &
  Pick<ReturnType<typeof useMailFiles>, 'print' | 'saveEml' | 'withFiles' | 'saveAttachments' | 'saveMbox' | 'importFolder' | 'importInput' | 'download'> &
  {
  // useSearches' `commands`, as App names it.
  searchCommands: ReturnType<typeof useSearches>['commands']
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  people: ReturnType<typeof usePeople>
  booking: ReturnType<typeof useBooking>
  feedOps: ReturnType<typeof feedActions>
  folderOps: ReturnType<typeof folderActions>
  k: (id: string) => string
  mailOnly: boolean
  dictating: boolean
  isFeed: (t: Thread) => boolean
  answering: () => Answering | undefined
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings'; }>['start']) => void
  windowCommands: () => Command[]
  calendarOn: boolean
  tasksOn: boolean
  elsewhere: boolean
  peopleOn: boolean
  inContacts: boolean
  openSearch: () => void
  undoLast: () => Promise<void>
  inFeeds: boolean
  labelling: boolean
  viewRole: string | null
  listCommands: () => Command[]
  showOriginal: () => void
  openConversationLength: number
  refresh: () => Promise<void>
  saveSettings: (changes: Partial<Settings>) => void
  feedOfView: Folder | undefined
  sidebar: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]>; addDismissed?: boolean; }
  toggleSidebar: () => void | true
  rail: boolean
  personThread: Thread | null
  personVisible: boolean
  shownPerson: Person | undefined
  pane: "below" | "off" | "right"
  updateDispatch: (action: 'check' | 'install') => Promise<void>
  makeDefaultMailApp: () => Promise<void>
  together: boolean
  show: (next: View) => void
  desktop: Desktop
  settings: Settings
  exposed: boolean
  setBccRequest: Dispatch<SetStateAction<number>>
  bodies: Bodies
  setOverlay: Dispatch<SetStateAction<Overlay>>
  setTouring: Dispatch<SetStateAction<TourName | null>>
  keptDrafts: KeptDraft[]
  scheduled: Scheduled
  reminders: Reminder[]
  setView: Dispatch<SetStateAction<View>>
  folders: Record<string, Folder[]>
  accounts: Account[]
  reader: RefObject<ReaderControl | null>
  waitingCommands: () => (Command & { accountId?: string; })[]
  cancelReminder: (id: string) => void
  notify: (text: string) => void
}
