// ⌘K commands: everything the palette lists, depending on what is shown and what can be done to it.
import { accountName, FEEDS } from '../api'
import { named, type Command } from '../components/Palette'
import { TOURS } from '../components/Tour'
import { translatableOf } from '../ai/Translation'
import { t, tn } from '../i18n'
import { copyCode } from '../mail/Code'
import { folderName, hasRole, roleName } from '../mail/folders'
import { TOGETHER } from '../mail/Sidebar'
import { computer } from '../platform'
import { timeInSentence } from '../times'
import { offer, TASK_VIEWS, type ActionScope } from './actions'
import { withWords } from './commandWords'
import { SECTIONS } from './sections'
import type { AppScope } from './scope'
import { sectionOn } from '../../../server/sections.ts'
import type { ListOrder, Summary } from '../../../server/api/mail.js'

/** What the palette's commands read of App's scope: what the actions read, and what the commands of their own do. */
export type CommandsScope = ActionScope &
  Pick<
    AppScope,
    | 'listCommands' | 'feedOfView' | 'pane' | 'tour' | 'accounts' | 'together' | 'show'
    | 'feedOps' | 'settingsOps' | 'outboxOps' | 'booking' | 'extensions'
  > & {
    composer: Pick<AppScope['composer'], 'templates' | 'startFrom' | 'composing' | 'reportBug' | 'openKept' | 'editScheduled' | 'exposed' | 'askMoveToBcc'>
    data: Pick<AppScope['data'], 'saveSettings' | 'notify' | 'keptDrafts' | 'scheduled' | 'reminders' | 'folders'>
    screen: Pick<AppScope['screen'], 'openSettings'>
    windows: Pick<AppScope['windows'], 'commands'>
    calendar: Pick<AppScope['calendar'], 'commands'>
    tasks: Pick<AppScope['tasks'], 'doneHidden' | 'commands'>
    people: Pick<AppScope['people'], 'newGroup' | 'findDuplicates' | 'shownPerson' | 'personCommands'>
    list: Pick<AppScope['list'], 'oldestOnTop'>
    triage: Pick<AppScope['triage'], 'move'>
    looking: Pick<AppScope['looking'], 'setView'>
    saved: Pick<AppScope['saved'], 'commands'>
    folderOps: Pick<AppScope['folderOps'], 'commands'>
  }

/** All palette commands; those of the shown section's group come first. */
export function appCommands(scope: CommandsScope): Command[] {
  const all = [
    ...writingCommands(scope),
    ...planningCommands(scope),
    ...conversationCommands(scope),
    ...readingCommands(scope),
    ...feedAndAiCommands(scope),
    ...viewCommands(scope),
    ...settingsCommands(scope),
    ...scope.extensions.commands,
    ...helpCommands(scope),
    ...pendingCommands(scope),
    ...goToCommands(scope),
  ]
  const section = SECTIONS.find((s) => s.id === scope.section)!
  const own = section.id === 'mail' ? null : t(section.label)
  return withWords(own ? [...all.filter((c) => c.group === own), ...all.filter((c) => c.group !== own)] : all)
}

/** Compose, dictation, windows and templates. */
function writingCommands(scope: CommandsScope): Command[] {
  const { compose, templates, startFrom } = scope.composer
  const { desktop } = scope.data
  const { openSettings } = scope.screen
  const { commands: windowCommands } = scope.windows
  return [
    ...offer(scope, 'compose', 'forward-all'),
    ...(scope.dictating ? [{ id: 'dictate', label: t('Dictate a message'), group: t('Actions'), run: () => compose(true) }, ...offer(scope, 'dictate-reply')] : []),
    { id: 'voice-settings', label: t('Dictation settings'), group: t('Settings'), run: () => openSettings('writing') },
    ...offer(scope, 'compose-window', 'window-new', 'window-open'),
    ...(desktop.windows ? windowCommands() : []),
    ...templates.map((template) => ({ id: `template ${template.id}`, ...named('New message from ;{name}', { name: template.name }), group: t('Templates'), run: () => startFrom(template) })),
  ]
}

/** Calendar, Tasks, People and booking commands, and Move to Bcc. */
function planningCommands(scope: CommandsScope): Command[] {
  const { calendar, tasks, people, booking } = scope
  const { composing, exposed, askMoveToBcc } = scope.composer
  const { openThread } = scope.list
  const { settings } = scope.data
  const { openSettings } = scope.screen
  const { turnSection } = scope.settingsOps
  const { mailOnly, reader, peopleOn } = scope
  return [
    ...(calendar.calendarOn
      ? [
          ...offer(scope, 'calendar-today', 'calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda', 'day-panel', 'new-event'),
          ...calendar.commands(tasks.tasksOn ? tasks.doneHidden : undefined),
          ...offer(scope, 'subscribe-calendar'),
        ]
      : [{ id: 'calendar-on', label: t('Turn on the calendar'), group: t('Calendar'), run: () => turnSection('calendar', true) }]),
    ...(tasks.tasksOn
      ? [
          ...offer(scope, 'new-task', 'task', ...TASK_VIEWS),
          ...tasks.commands(openThread && mailOnly && settings.ai?.ready ? () => void reader.current?.act('ai-tasks') : undefined),
        ]
      : [{ id: 'tasks-on', label: t('Turn on Tasks'), group: t('Tasks'), run: () => turnSection('tasks', true) }]),
    ...(peopleOn ? [] : [{ id: 'people-on', label: t('Turn on People'), group: t('People'), run: () => turnSection('people', true) }]),
    ...offer(scope, 'new-contact'),
    ...(peopleOn ? [{ id: 'new-group', label: t('New group'), group: t('People'), run: people.newGroup }] : []),
    ...(peopleOn ? [{ id: 'duplicates', label: t('Merge duplicate contacts'), group: t('People'), run: people.findDuplicates }] : []),
    { id: 'address-books', label: t('Address books'), group: t('People'), run: () => openSettings('address-books') },
    ...booking.commands(Boolean(composing)),
    ...(composing && exposed ? [{ id: 'move-to-bcc', label: t('Move to Bcc'), group: t('Actions'), run: askMoveToBcc }] : []),
  ]
}

/** Search, undo, and actions on the selected conversations: Done, star, reply, move, mute and so on. */
function conversationCommands(scope: CommandsScope): Command[] {
  const { targets } = scope.list
  const { move } = scope.triage
  const { viewRole } = scope.looking
  const { commands: searchCommands } = scope.saved
  const { mailOnly, listCommands } = scope
  return [
    ...offer(scope, 'search', 'save-search'),
    ...searchCommands(),
    ...offer(scope, 'undo', 'select-all', 'done', 'star', 'read', 'delete', 'reply', 'reply-all', 'forward', 'move', 'label', 'snooze'),
    ...(mailOnly && viewRole === 'snoozed'
      ? [{ id: 'unsnooze', label: t('Unsnooze'), group: t('Actions'), run: () => move(targets(), 'inbox', tn(targets().length, 'Moved to Inbox', '{n} moved to Inbox')) }]
      : []),
    ...offer(scope, 'unsubscribe', 'mute', 'reply-list'),
    ...(mailOnly ? listCommands() : []),
    ...offer(scope, 'source', 'spam'),
  ]
}

/** Commands for the open conversation: find, print, save, export, import, and the list order. */
function readingCommands(scope: CommandsScope): Command[] {
  const { openThread, oldestOnTop } = scope.list
  const { print } = scope.files
  const { saveSettings, desktop, bodies, notify } = scope.data
  const { mailOnly, inContacts, inFeeds, openConversationLength, reader } = scope
  // The one-time code of the focused message, else of the newest message in the conversation that has one.
  const code = () => {
    const codeOf = (m?: Summary) => (m && m.accountId !== FEEDS ? bodies.ready(m)?.code : undefined)
    return codeOf(reader.current?.focused()) ?? reader.current?.printable().messages.map(codeOf).findLast(Boolean)
  }
  return [
    ...offer(scope, 'find-in', 'print'),
    ...(openThread && desktop.print && openConversationLength > 1 ? [{ id: 'print-message', label: t('Print this message'), group: t('Actions'), run: () => print('print', true) }] : []),
    ...offer(scope, 'save-pdf'),
    ...(openThread && desktop.pdf && openConversationLength > 1 ? [{ id: 'save-pdf-message', label: t('Save this message as PDF'), group: t('Actions'), run: () => print('pdf', true) }] : []),
    ...offer(scope, 'save-eml'),
    ...(mailOnly && openThread && code()
      ? [{ id: 'copy-code', label: t('Copy code'), group: t('Actions'), run: () => void copyCode(code()!).then((copied) => copied && notify(t('Copied the code'))) }]
      : []),
    ...offer(scope, 'save-attachments', 'save-mbox', 'import-mail', 'export-folder', 'browser', 'refresh'),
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
  ]
}

/** Feed and AI commands; while either is off, only the command that turns it on is listed. */
function feedAndAiCommands(scope: CommandsScope): Command[] {
  const { openThread } = scope.list
  const { settings } = scope.data
  const { openSettings, setOverlay } = scope.screen
  const { turnSection } = scope.settingsOps
  const { feedOps } = scope
  const { isFeed, feedOfView, reader } = scope
  return [
    // With feeds off, only "Turn on feeds" is listed.
    ...(sectionOn(settings, 'feeds')
      ? [
          { id: 'subscribe', label: t('Subscribe to a feed'), group: t('Feeds'), run: () => setOverlay({ name: 'subscribe' }) },
          { id: 'new-feed-folder', label: t('New folder of feeds'), group: t('Feeds'), run: feedOps.newFeedFolder },
          { id: 'manage-feeds', label: t('Feed settings'), group: t('Feeds'), run: () => openSettings('feeds') },
          ...feedOps.commands(),
        ]
      : [{ id: 'feeds-on', label: t('Turn on feeds'), group: t('Feeds'), run: () => turnSection('feeds', true) }]),
    // With AI off, only "Turn on AI" is listed (below).
    ...offer(scope, 'ai'),
    ...(openThread && translatableOf(settings).translates()
      ? [{ id: 'translate', label: isFeed(openThread) ? t('Translate this item') : t('Translate this conversation'), group: t('Actions'), run: () => reader.current?.act('translate') }]
      : []),
    settings.ai?.on
      ? { id: 'ai-settings', label: t('AI settings'), group: t('Settings'), run: () => openSettings('ai') }
      : { id: 'ai-on', label: t('Turn on AI'), group: t('Settings'), run: () => openSettings('ai') },
    ...(feedOfView ? [{ id: 'unfollow', ...named('Unsubscribe from {feed}', { feed: feedOfView.name }), group: t('Feeds'), run: () => feedOps.confirmUnfollow([feedOfView.path]) }] : []),
  ]
}

/** Sidebar and person panel commands. */
function viewCommands(scope: CommandsScope): Command[] {
  const { shownPerson, personCommands } = scope.people
  return [...offer(scope, 'sidebar', 'person-panel'), ...(shownPerson ? personCommands(shownPerson) : [])]
}

/** Settings, account and filter commands, plus folder commands. */
function settingsCommands(scope: CommandsScope): Command[] {
  const { folderOps } = scope
  const { saveSettings, desktop, settings } = scope.data
  const { openSettings, setOverlay } = scope.screen
  const { updateDispatch, makeDefaultMailApp } = scope.settingsOps
  const { pane } = scope
  return [
    ...offer(scope, 'settings'),
    { id: 'appearance', label: t('Appearance'), group: t('Settings'), run: () => openSettings('appearance') },
    { id: 'language', label: t('Language'), group: t('Settings'), run: () => openSettings('general') },
    { id: 'notifications', label: t('Notifications'), group: t('Settings'), run: () => openSettings('notifications') },
    { id: 'saved-searches', label: t('Saved searches'), group: t('Settings'), run: () => openSettings('searches') },
    ...(desktop.saveAll ? [{ id: 'export-mail', label: t('Export mail and backup'), group: t('Settings'), run: () => openSettings('advanced', { name: 'export' }) }] : []),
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
    { id: 'extension-settings', label: t('Extensions'), group: t('Settings'), run: () => openSettings('extensions') },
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
    ...offer(scope, 'autoreply', 'filters'),
    {
      id: 'new-filter',
      label: t('New filter'),
      group: t('Settings'),
      run: () => folderOps.chooseAccounts(t('New filter for…'), (list) => setOverlay({ name: 'new-filter', accountIds: list.map((a) => a.id) }), { all: true }),
    },
    ...offer(scope, 'new-folder'),
    ...folderOps.commands(),
  ]
}

/** Shortcuts sheet, About, bug report and tours. */
function helpCommands(scope: CommandsScope): Command[] {
  const { setOverlay } = scope.screen
  const { setTouring } = scope.tour
  return [
    ...offer(scope, 'shortcuts'),
    { id: 'about', label: t('About Dispatch'), group: t('Help'), run: () => setOverlay({ name: 'about' }) },
    { id: 'report-bug', label: t('Report a bug'), group: t('Help'), run: scope.composer.reportBug },
    ...TOURS.map(([tour, label]) => ({ id: tour === 'window' ? 'tour' : `tour-${tour}`, label: t(label), group: t('Help'), run: () => setTouring(tour) })),
  ]
}

/** Pending items: unsent mail, kept drafts, scheduled sends and reply reminders. */
function pendingCommands(scope: CommandsScope): Command[] {
  const { openKept, editScheduled } = scope.composer
  const { keptDrafts, scheduled, reminders } = scope.data
  const { waitingCommands, cancelReminder } = scope.outboxOps
  return [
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
        group: s.error ? t('Not sent yet: {error}', { error: s.error }) : t('Scheduled for {time}', { time: timeInSentence(new Date(s.at)) }),
        run: () => editScheduled(s.id),
      })),
    ...reminders.map((r) => ({
      id: `remind:${r.id}`,
      ...named('Stop waiting for a reply to {subject}', { subject: r.subject || t('(no subject)') }),
      group: t('Back {time} if nobody answers', { time: timeInSentence(new Date(r.at)) }),
      run: () => cancelReminder(r.id),
    })),
  ]
}

/** Go to commands: the combined inbox, sections, every account's folders, and feeds. */
function goToCommands(scope: CommandsScope): Command[] {
  const { folders } = scope.data
  const { setView } = scope.looking
  const { accounts, together, show } = scope
  return [
    { id: 'all:inbox', label: t('Inbox'), group: t('All accounts'), run: () => setView({}) },
    ...(together
      ? TOGETHER.filter((role) => role !== 'inbox' && accounts.some((a) => hasRole(a, folders[a.id], role))).map((role) => ({
          id: `all:${role}`,
          label: roleName(role),
          group: t('All accounts'),
          run: () => show({ role }),
        }))
      : []),
    ...offer(scope, ...scope.sections.filter((s) => s.id !== 'mail').map((s) => s.shortcut)),
    ...accounts.flatMap((a) => [
      ...(folders[a.id] ?? []).map((f) => ({
        id: `${a.id}:${f.path}`,
        label: folderName(f),
        group: accountName(a),
        run: () => setView(f.role === 'inbox' ? { account: a.id } : { account: a.id, folder: f.path }),
      })),
      // When the host has no starred folder: the account's starred mail wherever it is (what G S shows).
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
  ]
}
