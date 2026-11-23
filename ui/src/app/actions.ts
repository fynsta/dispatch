// What a shortcut of server/keys.ts does, by its ID: when it can, what it is called and what it runs. Keys
// (`shortcut`), the palette (`offer`) and the menu bar (`runPressed`, as keys) all look it up here.
import { byId, lookup, SHORTCUTS } from '../../../server/keys.ts'
import { named, type Command } from '../components/Palette'
import { t, tn } from '../i18n'
import { TASK_MODES, type TaskMode } from '../tasks/tasks'
import { keyPlace } from './sections'
import type { AppScope } from './scope'
import { phrase } from '../../../server/text/i18n.ts'
import { displayName } from '../../../server/text/addresses.ts'
import type { SectionId } from '../../../server/sections.ts'
import { isFeed } from '../mail/threadFacts'
import type { Thread } from '../mail/threads'
import type { Acting } from './useTriage'

/** What the actions read of App's scope. */
export type ActionScope = Pick<
  AppScope,
  | 'mailOnly' | 'inFeeds' | 'inContacts' | 'answering' | 'showOriginal' | 'dictating' | 'lone'
  | 'besideList' | 'reader' | 'refresh' | 'side' | 'peopleOn' | 'section' | 'sections'
  | 'openConversationLength'
> & {
  composer: Pick<AppScope['composer'], 'compose' | 'forwardAll' | 'reply' | 'composeInWindow'>
  list: Pick<AppScope['list'], 'current' | 'openThread' | 'targets' | 'pickAll'>
  triage: Pick<AppScope['triage'], 'acting' | 'mailingListOf'>
  data: Pick<AppScope['data'], 'keymap' | 'desktop' | 'settings' | 'bodies'>
  screen: Pick<AppScope['screen'], 'undoLast' | 'setOverlay'>
  looking: Pick<AppScope['looking'], 'viewRole' | 'search' | 'searchText'>
  saved: Pick<AppScope['saved'], 'saveSearch' | 'shownSaved'>
  nav: Pick<AppScope['nav'], 'openSearch' | 'goTo'>
  files: Pick<AppScope['files'], 'print' | 'savePdf' | 'saveEml' | 'withFiles' | 'saveAttachments' | 'saveMbox' | 'importFolder' | 'pickImport' | 'exportFolder'>
  windows: Pick<AppScope['windows'], 'newWindow' | 'openHereInWindow' | 'linkHere' | 'openHereLabel'>
  calendar: Pick<AppScope['calendar'], 'calendarOn' | 'dayShown' | 'toggleDay' | 'dialogs' | 'calendarView'>
  tasks: Pick<AppScope['tasks'], 'tasksOn' | 'actions' | 'tasksView'>
  people: Pick<AppScope['people'], 'newContact' | 'personThread' | 'personVisible' | 'togglePerson' | 'actContacts' | 'markedPeople' | 'shownGroup'>
  folderOps: Pick<AppScope['folderOps'], 'newFolder' | 'chooseAccounts'>
}

type Action = {
  /** The palette's group, in English. */
  group: string
  label: (s: ActionScope) => string | Pick<Command, 'label' | 'shown'>
  /** Whether it can run now: the palette lists it and buttons are enabled. */
  available: (s: ActionScope) => boolean
  /** Whether its key and the menu bar run it, where that differs from `available`: mostly wider, for an action that says why it can't. */
  pressable?: (s: ActionScope) => boolean
  /** Returns false when it turned out to have nothing to do, so the key goes on as if unbound. */
  run: (s: ActionScope) => unknown
}

const ACTIONS = phrase('Actions')
const CALENDAR = phrase('Calendar')
const TASKS = phrase('Tasks')

const mailOn = (s: ActionScope) => s.mailOnly && Boolean(s.list.current)
const targets = (s: ActionScope) => s.list.targets()
const always = () => true

type OnConversations = {
  label: (list: Thread[], a: Acting) => string | Pick<Command, 'label' | 'shown'>
  available: (list: Thread[], a: Acting) => boolean
  run: (list: Thread[], a: Acting) => unknown
}

const mail = (list: Thread[]) => !list.some(isFeed)
const movableMail = (list: Thread[], a: Acting) => mail(list) && a.triage.mayMove(list)

/** What may be done to conversations, by shortcut ID: the palette, the header and the row menu all take them from here. */
const ON_CONVERSATIONS = {
  read: {
    label: (list) => (list.some((thread) => !thread.seen) ? t('Mark read') : t('Mark unread')),
    available: (list, a) => a.triage.mayMark(list, 'seen'),
    run: (list, a) => a.triage.toggleRead(list),
  },
  star: {
    label: (list) => (list.some((thread) => !thread.starred) ? t('Star') : t('Unstar')),
    available: (list, a) => a.triage.mayMark(list, 'starred'),
    run: (list, a) => a.triage.star(list),
  },
  done: { label: () => t('Done'), available: (list, a) => mail(list) && !list.every(a.triage.isDoneless), run: (list, a) => a.triage.markDone(list) },
  move: { label: () => t('Move to folder…'), available: movableMail, run: (list, a) => a.triage.chooseFolder(list) },
  label: {
    label: () => t('Label…'),
    available: (list, a) => movableMail(list, a) && list.every((thread) => a.triage.isGmail(thread.accountId)),
    run: (list, a) => a.triage.chooseLabels(list),
  },
  snooze: {
    label: (list, a) => (a.triage.snoozesHere(list) ? t('Snooze for me…') : a.viewRole === 'snoozed' ? t('Snooze until another time…') : t('Snooze…')),
    available: (list, a) => mail(list) && (a.triage.snoozesHere(list) || (a.triage.mayMove(list) && !list.some(a.triage.goesForGood))),
    run: (list, a) => a.triage.snooze(list),
  },
  mute: {
    label: (list, a) => (list.every(a.triage.isMuted) ? t('Unmute') : t('Mute')),
    available: (list, a) => movableMail(list, a) && !a.triage.isShared(list),
    run: (list, a) => a.triage.toggleMute(list),
  },
  'mute-list': {
    label: (list, a) => a.triage.muteListLabel(list[0]),
    available: (list, a) => list.length === 1 && movableMail(list, a) && !a.triage.isShared(list) && Boolean(a.triage.mailingListOf(list[0])),
    run: (list, a) => a.triage.toggleMuteList(list[0]),
  },
  task: {
    label: () => t('Task from this conversation…'),
    available: (list, a) => Boolean(a.taskFrom) && list.length === 1 && mail(list),
    run: (list, a) => a.taskFrom?.(list[0], a.triage.markDone) ?? false,
  },
  browser: { label: () => t('Open in the browser'), available: (list, a) => list.some(a.triage.opensPage), run: (list, a) => a.triage.openInBrowser(list) },
  unsubscribe: { label: () => t('Unsubscribe'), available: movableMail, run: (list, a) => a.triage.unsubscribe(list) },
  unsnooze: {
    label: () => t('Unsnooze'),
    available: (list, a) => a.viewRole === 'snoozed' && movableMail(list, a),
    run: (list, a) => a.triage.move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox')),
  },
  spam: {
    label: (_, a) => (a.viewRole === 'spam' ? t('Not spam') : t('Mark as spam')),
    available: movableMail,
    run: (list, a) => a.triage.spam(list),
  },
  delete: {
    label: () => t('Delete'),
    available: (list, a) => a.triage.mayMove(list),
    run: (list, a) => a.triage.remove(list, tn(list.length, 'Deleted', '{n} deleted')),
  },
} satisfies Record<string, OnConversations>
export type ConversationActionId = keyof typeof ON_CONVERSATIONS

const availableOn = (id: ConversationActionId, list: Thread[], a: Acting) => list.length > 0 && ON_CONVERSATIONS[id].available(list, a)

/** Conversation action `id` on `list`, as the header, the row's buttons and its menu show it. */
export function onConversations(id: ConversationActionId, list: Thread[], a: Acting) {
  const said = ON_CONVERSATIONS[id].label(list, a)
  return { ...(typeof said === 'string' ? { label: said } : said), available: availableOn(id, list, a), run: () => void ON_CONVERSATIONS[id].run(list, a) }
}

/** Whether a key held down runs shortcut `id` once only, rather than again for each repeat. */
export const runsOnce = (id: string) => id in ON_CONVERSATIONS || ONCE_ELSEWHERE.has(id)
const ONCE_ELSEWHERE = new Set(['undo', 'task-done', 'task-important', 'task-delete', 'calendar-delete', 'people-remove'])

/** A conversation action in the palette, on the conversations picked, else the open one or the one under the cursor; its key says why where it can't. */
const onTargets = (id: ConversationActionId, group: string = ACTIONS): Action => ({
  group,
  label: (s) => ON_CONVERSATIONS[id].label(targets(s), s.triage.acting),
  available: (s) => (s.mailOnly || s.section === 'feeds') && availableOn(id, targets(s), s.triage.acting),
  pressable: always,
  run: (s) => ON_CONVERSATIONS[id].run(targets(s), s.triage.acting),
})

/** The calendar, Tasks or People, when shortcut `id` works there alone. */
function ownPlace(id: string) {
  const places = byId.get(id)?.places
  return places?.length === 1 && ['calendar', 'tasks', 'people'].includes(places[0]) ? places[0] : undefined
}

/** Whether shortcut `id` is one the calendar, Tasks or People run themselves while shown. */
export const isSectionsOwn = (id: string, section: SectionId) => ownPlace(id) === section

/** Runs a shortcut of the calendar's, Tasks' or People's own, as their keys do. */
export function actInSection(id: string, s: ActionScope): boolean {
  const place = ownPlace(id)
  if (place === 'calendar') return Boolean(s.calendar.calendarView.current?.act(id))
  if (place === 'tasks') return Boolean(s.tasks.tasksView.current?.act(id))
  return s.people.actContacts(id)
}

/** For an action of the mail list, the shortcut that does the same in a section with its own: ⌘A picks tasks in Tasks. */
const OWN_IN: Record<string, Partial<Record<SectionId, string>>> = {
  'select-all': { tasks: 'task-select-all', people: 'people-select-all' },
  search: { tasks: 'task-find', people: 'people-search' },
}

/** Runs action `id`, or what does the same in the section shown; returns whether it did something. */
function perform(id: string, s: ActionScope): boolean {
  const own = OWN_IN[id]?.[s.section]
  return own ? actInSection(own, s) : ACTION_BY_ID[id].run(s) !== false
}

/** The first key of shortcut `id` that runs it where the window is now, for the palette to show beside it. */
function keyHere(id: string, s: ActionScope) {
  const shown = OWN_IN[id]?.[s.section] ?? id
  const place = keyPlace(s.section, Boolean(s.list.openThread))
  // With the list beside the conversation, the list's keys work too.
  const places = place === 'reading' && s.besideList ? [place, 'list' as const] : [place]
  return s.data.keymap[shown]?.find((key) => places.some((p) => lookup(s.data.keymap, key, p) === shown))
}

const calendarMode = (id: string, label: string): Action => ({
  group: CALENDAR,
  label: () => t(label),
  available: (s) => s.section === 'calendar',
  run: (s) => actInSection(id, s),
})
const tasksMode = (mode: TaskMode): Action => ({
  group: TASKS,
  label: () => t('Tasks: {view}', { view: t(TASK_MODES.find((m) => m.mode === mode)!.label) }),
  available: (s) => s.section === 'tasks',
  run: (s) => actInSection(`tasks-${mode}`, s),
})
export const TASK_VIEWS = SHORTCUTS.map((shortcut) => shortcut.id).filter((id) => id.startsWith('tasks-'))
const goToSection = (id: string): Action => ({
  group: phrase('Go to'),
  label: (s) => t(s.sections.find((section) => section.shortcut === id)!.label),
  available: (s) => s.sections.some((section) => section.shortcut === id),
  run: (s) => s.nav.goTo(id),
})

const ACTION_BY_ID: Record<string, Action> = {
  compose: { group: ACTIONS, label: () => t('Compose'), available: always, run: (s) => s.composer.compose() },
  'forward-all': {
    group: ACTIONS,
    label: () => t('Forward the whole conversation'),
    available: (s) => s.mailOnly && Boolean(s.list.openThread),
    pressable: always,
    run: (s) => s.composer.forwardAll(),
  },
  'dictate-reply': {
    group: ACTIONS,
    label: () => t('Dictate a reply'),
    available: (s) => s.dictating && Boolean(s.list.openThread) && !isFeed(s.list.openThread!),
    run: (s) => s.composer.reply('reply', true, s.answering()),
  },
  // Without windows, ⇧C writes here.
  'compose-window': {
    group: ACTIONS,
    label: () => t('Compose in its own window'),
    available: (s) => Boolean(s.data.desktop.windows),
    pressable: always,
    run: (s) => s.composer.composeInWindow(),
  },

  'calendar-today': calendarMode('calendar-today', phrase('Today')),
  'calendar-day': calendarMode('calendar-day', phrase('Day')),
  'calendar-week': calendarMode('calendar-week', phrase('Week')),
  'calendar-month': calendarMode('calendar-month', phrase('Month')),
  'calendar-agenda': calendarMode('calendar-agenda', phrase('Agenda')),
  'day-panel': {
    group: CALENDAR,
    label: (s) => (s.calendar.dayShown ? t('Hide the day') : t('Show the day')),
    available: (s) => s.calendar.calendarOn && s.section !== 'calendar',
    pressable: always,
    run: (s) => s.calendar.toggleDay(s.list.openThread?.id),
  },
  'new-event': { group: CALENDAR, label: () => t('New event'), available: (s) => s.calendar.calendarOn, run: (s) => s.calendar.dialogs.actions.create() },
  'subscribe-calendar': { group: CALENDAR, label: () => t('Subscribe to a calendar'), available: (s) => s.calendar.calendarOn, run: (s) => s.screen.setOverlay({ name: 'subscribe-calendar' }) },
  'new-task': { group: TASKS, label: () => t('New task'), available: (s) => s.tasks.tasksOn, run: (s) => s.tasks.actions.create() },
  task: onTargets('task', TASKS),
  ...Object.fromEntries(TASK_VIEWS.map((id) => [id, tasksMode(id.slice('tasks-'.length) as TaskMode)])),
  'new-contact': { group: phrase('People'), label: () => t('New contact'), available: (s) => s.peopleOn, run: (s) => s.people.newContact() },
  // C in People writes to those checked, else to the group shown, else makes a contact.
  'people-new': {
    group: phrase('People'),
    label: (s) =>
      s.people.markedPeople.length > 1
        ? t('Write to all {n}', { n: s.people.markedPeople.length })
        : s.people.markedPeople.length
          ? named('Write to {name}', { name: displayName(s.people.markedPeople[0]) })
          : s.people.shownGroup
          ? named('Write to {group}', { group: s.people.shownGroup.name })
          : t('New contact'),
    available: (s) => s.section === 'people',
    run: (s) => actInSection('people-new', s),
  },

  search: { group: ACTIONS, label: () => t('Search'), available: always, pressable: (s) => !s.lone, run: (s) => s.nav.openSearch() },
  // ⌘S also saves what is typed and not yet searched for, and says when the search is saved already.
  'save-search': {
    group: phrase('Searches'),
    label: () => t('Save this search'),
    available: (s) => Boolean(s.looking.search) && !s.inFeeds && !s.inContacts && !s.saved.shownSaved,
    pressable: always,
    run: (s) => s.saved.saveSearch(),
  },
  undo: { group: ACTIONS, label: () => t('Undo'), available: always, run: (s) => s.screen.undoLast() },
  'select-all': { group: ACTIONS, label: () => t('Select all'), available: always, pressable: (s) => !s.list.openThread || s.besideList, run: (s) => s.list.pickAll() },

  done: onTargets('done'),
  star: onTargets('star'),
  read: onTargets('read'),
  delete: onTargets('delete'),
  reply: { group: ACTIONS, label: () => t('Reply'), available: mailOn, pressable: always, run: (s) => s.composer.reply('reply', false, s.answering()) },
  'reply-all': { group: ACTIONS, label: () => t('Reply all'), available: mailOn, pressable: always, run: (s) => s.composer.reply('all', false, s.answering()) },
  'reply-list': {
    group: ACTIONS,
    label: (s) => named('Reply to {list}', { list: s.triage.mailingListOf(s.list.current!)!.name }),
    available: (s) => mailOn(s) && Boolean(s.triage.mailingListOf(s.list.current!)?.post),
    pressable: always,
    run: (s) => s.composer.reply('list', false, s.answering()),
  },
  forward: { group: ACTIONS, label: () => t('Forward'), available: mailOn, pressable: always, run: (s) => s.composer.reply('forward', false, s.answering()) },
  move: onTargets('move'),
  label: onTargets('label'),
  snooze: onTargets('snooze'),
  unsnooze: onTargets('unsnooze'),
  unsubscribe: onTargets('unsubscribe'),
  mute: onTargets('mute'),
  'mute-list': onTargets('mute-list'),
  source: { group: ACTIONS, label: () => t('Show original'), available: mailOn, run: (s) => s.showOriginal() },
  spam: onTargets('spam'),
  browser: onTargets('browser'),

  'find-in': { group: ACTIONS, label: () => t('Find in the conversation'), available: (s) => Boolean(s.list.openThread), run: (s) => Boolean(s.reader.current?.act('find')) },
  print: { group: ACTIONS, label: () => t('Print'), available: (s) => Boolean(s.list.openThread && s.data.desktop.print), run: (s) => s.files.print() },
  'save-pdf': { group: ACTIONS, label: () => t('Save as PDF'), available: (s) => Boolean(s.list.openThread && s.data.desktop.pdf), run: (s) => s.files.savePdf() },
  'save-eml': {
    group: ACTIONS,
    label: (s) => (s.openConversationLength > 1 ? t('Save this message as .eml') : t('Save as .eml')),
    available: (s) => s.mailOnly && Boolean(s.list.openThread),
    run: (s) => s.files.saveEml(),
  },
  'save-attachments': {
    group: ACTIONS,
    label: (s) => tn(s.data.bodies.ready(s.files.withFiles()!)?.attachments.length ?? 0, 'Save the attachment', 'Save all {n} attachments'),
    available: (s) => s.mailOnly && Boolean(s.list.openThread && s.files.withFiles()),
    run: (s) => s.files.saveAttachments(),
  },
  'save-mbox': {
    group: ACTIONS,
    label: (s) => (targets(s).length > 1 ? t('Save {n} conversations as mbox', { n: targets(s).length }) : t('Save conversation as mbox')),
    available: (s) => s.mailOnly && targets(s).length > 0,
    run: (s) => s.files.saveMbox(targets(s)),
  },
  'import-mail': {
    group: phrase('Folders'),
    label: (s) => named('Import mail into {folder}', { folder: s.files.importFolder()!.name }),
    available: (s) => Boolean(s.files.importFolder()),
    run: (s) => s.files.pickImport(),
  },
  'export-folder': {
    group: phrase('Folders'),
    label: (s) => named('Export {folder} as mbox', { folder: s.files.importFolder()!.name }),
    available: (s) => Boolean(s.files.importFolder()),
    run: (s) => {
      const { account, folder } = s.files.importFolder()!
      s.files.exportFolder(account, folder)
    },
  },
  refresh: { group: ACTIONS, label: () => t('Refresh'), available: always, run: (s) => s.refresh() },
  ai: {
    group: ACTIONS,
    label: (s) => (s.list.openThread && !isFeed(s.list.openThread) ? t('Summarize this conversation') : t('Ask your mail')),
    available: (s) => Boolean(s.data.settings.ai?.ready),
    run: (s) => (s.list.openThread && !isFeed(s.list.openThread) ? Boolean(s.reader.current?.act('ai')) : s.screen.setOverlay({ name: 'ask' })),
  },

  sidebar: { group: ACTIONS, label: (s) => (s.side.sidebar.hidden ? t('Show sidebar') : t('Hide sidebar')), available: (s) => !s.lone, run: (s) => s.side.toggleSidebar() },
  'person-panel': {
    group: ACTIONS,
    label: (s) => (s.people.personVisible ? t('Hide person panel') : t('Show person panel')),
    available: (s) => Boolean(s.people.personThread),
    run: (s) => s.people.togglePerson(),
  },
  'window-new': { group: phrase('Windows'), label: () => t('New window'), available: (s) => Boolean(s.data.desktop.windows), run: (s) => s.windows.newWindow() },
  'window-open': {
    group: phrase('Windows'),
    label: (s) => s.windows.openHereLabel(),
    available: (s) => Boolean(s.data.desktop.windows && s.windows.linkHere()),
    run: (s) => s.windows.openHereInWindow(),
  },
  settings: {
    group: phrase('Settings'),
    label: () => t('Settings'),
    available: always,
    run: (s) => s.screen.setOverlay((o) => (o?.name === 'settings' ? null : { name: 'settings', section: 'general' })),
  },
  autoreply: {
    group: phrase('Settings'),
    label: () => t('Auto-reply'),
    available: always,
    run: (s) => s.folderOps.chooseAccounts(t('Auto-reply for…'), (list) => s.screen.setOverlay({ name: 'autoreply', accountIds: list.map((a) => a.id) }), { all: true }),
  },
  filters: { group: phrase('Settings'), label: () => t('Filters'), available: always, run: (s) => s.screen.setOverlay({ name: 'filters' }) },
  'new-folder': { group: phrase('Folders'), label: () => t('New folder'), available: always, run: (s) => s.folderOps.newFolder() },
  shortcuts: { group: phrase('Help'), label: () => t('Keyboard shortcuts'), available: always, run: (s) => s.screen.setOverlay({ name: 'shortcuts' }) },

  mail: goToSection('mail'),
  calendar: goToSection('calendar'),
  tasks: goToSection('tasks'),
  contacts: goToSection('contacts'),
  feeds: goToSection('feeds'),
}

/** Runs the action `id` for its key or the menu bar, when its key runs it now; returns whether it did something. */
export function runPressed(id: string, s: ActionScope): boolean {
  const action = ACTION_BY_ID[id]
  return Boolean(action && (action.pressable ?? action.available)(s)) && perform(id, s)
}

/** Action `id` as a button shows it: what it is called now, whether it can run, and running it. */
export function actionOf(id: string, s: ActionScope) {
  const action = ACTION_BY_ID[id]
  const said = action.label(s)
  return { ...(typeof said === 'string' ? { label: said } : said), available: action.available(s), run: () => void perform(id, s) }
}

/** The palette's commands for the actions `ids` that can run now, in that order, each with the key that runs it here. */
export function offer(s: ActionScope, ...ids: string[]): Command[] {
  return ids.flatMap((id) => {
    if (!ACTION_BY_ID[id].available(s)) return []
    return [{ ...actionOf(id, s), id, group: t(ACTION_BY_ID[id].group), keys: keyHere(id, s) }]
  })
}
