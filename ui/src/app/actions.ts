import { byId, shortcutFor, SHORTCUTS } from '../../../server/keys.ts'
import { named, type Command } from '../components/Palette'
import { t, tn } from '../i18n'
import { labelOf } from '../keys'
import { placesHere } from './sections'
import type { AppScope } from './scope'
import { phrase } from '../../../server/text/i18n.ts'
import { displayName } from '../../../server/text/addresses.ts'
import type { SectionId } from '../../../server/sections.ts'
import { isFeed } from '../mail/threadFacts'
import type { Thread } from '../mail/threads'
import type { Acting } from './useTriage'
import { onTasks, type TaskActionId } from '../tasks/TaskMenu'

export type ActionScope = Pick<
  AppScope,
  | 'mailOnly' | 'inFeeds' | 'inContacts' | 'answering' | 'showOriginal' | 'dictating' | 'lone'
  | 'besideList' | 'reader' | 'refresh' | 'side' | 'history' | 'peopleOn' | 'section' | 'sections'
  | 'openConversationLength'
> & {
  composer: Pick<AppScope['composer'], 'compose' | 'forward' | 'forwardAll' | 'reply' | 'composeInWindow'>
  list: Pick<AppScope['list'], 'current' | 'openThread' | 'targets' | 'targetTasks' | 'targetFiles' | 'pickAll'>
  largeFiles: Pick<AppScope['largeFiles'], 'remove'>
  triage: Pick<AppScope['triage'], 'acting' | 'mailingListOf'>
  data: Pick<AppScope['data'], 'keymap' | 'desktop' | 'settings' | 'bodies'>
  screen: Pick<AppScope['screen'], 'undoLast' | 'setOverlay'>
  looking: Pick<AppScope['looking'], 'viewRole' | 'search' | 'searchText'>
  saved: Pick<AppScope['saved'], 'saveSearch' | 'shownSaved'>
  nav: Pick<AppScope['nav'], 'openSearch' | 'goTo'>
  files: Pick<AppScope['files'], 'print' | 'prints' | 'savePdf' | 'saveEml' | 'messageWithFiles' | 'saveAttachments' | 'saveMbox' | 'folderShown' | 'pickImport' | 'exportFolder'>
  windows: Pick<AppScope['windows'], 'newWindow' | 'openHereInWindow' | 'linkHere'>
  calendar: Pick<AppScope['calendar'], 'calendarOn' | 'dayShown' | 'toggleDay' | 'dialogs' | 'calendarView' | 'eventFrom'>
  tasks: Pick<AppScope['tasks'], 'tasksOn' | 'actions' | 'tasksView' | 'taskData'>
  people: Pick<AppScope['people'], 'newContact' | 'personThread' | 'personVisible' | 'togglePerson' | 'actContacts' | 'markedPeople' | 'shownGroup' | 'peopleHere'>
  folderOps: Pick<AppScope['folderOps'], 'newFolder' | 'chooseAccounts'>
}

type Said = string | Pick<Command, 'label' | 'shown'>

type Action = {
  group: string
  label: (s: ActionScope) => Said
  available: (s: ActionScope) => boolean
  pressable?: (s: ActionScope) => boolean
  run: (s: ActionScope) => unknown
}

const labelled = (said: Said) => (typeof said === 'string' ? { label: said } : said)

const ACTIONS = phrase('Actions')
const CALENDAR = phrase('Calendar')
const TASKS = phrase('Tasks')

const mailOn = (s: ActionScope) => s.mailOnly && Boolean(s.list.current)
const mailOrFeeds = (s: ActionScope) => s.mailOnly || s.section === 'feeds'
const mailRead = (s: ActionScope) => (s.mailOnly ? s.list.openThread : null)
const targets = (s: ActionScope) => s.list.targets()
const always = () => true

type OnConversations = {
  label: (list: Thread[], a: Acting) => Said
  available: (list: Thread[], a: Acting) => boolean
  run: (list: Thread[], a: Acting) => unknown
}

const mail = (list: Thread[]) => !list.some(isFeed)
const movableMail = (list: Thread[], a: Acting) => mail(list) && a.triage.mayMove(list)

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
  done: { label: () => t('Done'), available: (list, a) => mail(list) && list.some(a.triage.mayMarkDone), run: (list, a) => a.triage.markDone(list) },
  move: { label: () => t('Move to folder…'), available: movableMail, run: (list, a) => a.triage.chooseFolder(list) },
  label: {
    label: () => t('Label…'),
    available: (list, a) => movableMail(list, a) && list.every((thread) => a.triage.hasLabels(thread.accountId)),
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
    label: (list) => (mail(list) ? t('Task from this conversation…') : t('Task from this item…')),
    available: (list, a) => Boolean(a.taskFrom) && list.length === 1,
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
    run: (list, a) => a.triage.toggleSpam(list),
  },
  delete: {
    label: () => t('Delete'),
    available: (list, a) => a.triage.mayMove(list),
    run: (list, a) => a.triage.remove(list, tn(list.length, 'Deleted', '{n} deleted')),
  },
} satisfies Record<string, OnConversations>
export type ConversationActionId = keyof typeof ON_CONVERSATIONS

const availableOn = (id: ConversationActionId, list: Thread[], a: Acting) => list.length > 0 && ON_CONVERSATIONS[id].available(list, a)

export function onConversations(id: ConversationActionId, list: Thread[], a: Acting) {
  return { ...labelled(ON_CONVERSATIONS[id].label(list, a)), available: availableOn(id, list, a), run: () => void ON_CONVERSATIONS[id].run(list, a) }
}

export const runsOnce = (id: string) => id in ON_CONVERSATIONS || ONCE_ELSEWHERE.has(id)
const ONCE_ELSEWHERE = new Set(['undo', 'task-done', 'task-important', 'task-delete', 'calendar-delete', 'people-remove'])

const ON_TASKS: Partial<Record<ConversationActionId, TaskActionId>> = { done: 'task-done', delete: 'task-delete', star: 'task-important' }

function onOtherTargets(id: ConversationActionId, s: ActionScope) {
  const files = s.list.targetFiles()
  if (files.length) return id === 'delete' ? { label: t('Delete'), available: true, run: () => s.largeFiles.remove(files) } : undefined
  const tasks = s.list.targetTasks()
  const taskId = ON_TASKS[id]
  return taskId && tasks.length ? onTasks(tasks, s.tasks.taskData?.lists ?? [], s.tasks.actions)[taskId] : undefined
}

const onTargets = (id: ConversationActionId, group: string = ACTIONS): Action => ({
  group,
  label: (s) => (targets(s).length ? ON_CONVERSATIONS[id].label(targets(s), s.triage.acting) : (onOtherTargets(id, s)?.label ?? ON_CONVERSATIONS[id].label([], s.triage.acting))),
  available: (s) => mailOrFeeds(s) && (availableOn(id, targets(s), s.triage.acting) || Boolean(onOtherTargets(id, s)?.available)),
  pressable: always,
  run: (s) => {
    const others = onOtherTargets(id, s)
    if (others?.available) others.run()
    return others && !targets(s).length ? true : ON_CONVERSATIONS[id].run(targets(s), s.triage.acting)
  },
})

function ownPlace(id: string) {
  const places = byId.get(id)?.places
  return places?.length === 1 && ['calendar', 'tasks', 'people'].includes(places[0]) ? places[0] : undefined
}

export const isSectionsOwn = (id: string, section: SectionId) => ownPlace(id) === section

export function actInSection(id: string, s: ActionScope): boolean {
  const place = ownPlace(id)
  if (place === 'calendar') return Boolean(s.calendar.calendarView.current?.act(id))
  if (place === 'tasks') return Boolean(s.tasks.tasksView.current?.act(id))
  return s.people.actContacts(id)
}

const OWN_IN: Record<string, Partial<Record<SectionId, string>>> = {
  'select-all': { tasks: 'task-select-all', people: 'people-select-all' },
}

function perform(id: string, s: ActionScope): boolean {
  const own = OWN_IN[id]?.[s.section]
  return own ? actInSection(own, s) : ACTION_BY_ID[id].run(s) !== false
}

function keyHere(id: string, s: ActionScope) {
  const shown = OWN_IN[id]?.[s.section] ?? id
  const places = placesHere(s.section, Boolean(s.list.openThread), s.besideList)
  return s.data.keymap[shown]?.find((key) => shortcutFor(s.data.keymap, key, ...places) === shown)
}

const inSection = (section: SectionId, group: string, label: (id: string) => string) => (id: string): Action => ({
  group,
  label: () => label(id),
  available: (s) => s.section === section,
  run: (s) => actInSection(id, s),
})
const inCalendar = inSection('calendar', CALENDAR, labelOf)
const tasksMode = inSection('tasks', TASKS, (id) => t('Tasks: {view}', { view: labelOf(id) }))
export const CALENDAR_VIEWING = ['calendar-today', 'calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda', 'calendar-taller', 'calendar-shorter']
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
    available: (s) => Boolean(mailRead(s)),
    pressable: always,
    run: (s) => s.composer.forwardAll(),
  },
  'dictate-reply': {
    group: ACTIONS,
    label: () => t('Dictate a reply'),
    available: (s) => s.dictating && Boolean(s.list.openThread) && !isFeed(s.list.openThread!),
    run: (s) => s.composer.reply('reply', true, s.answering()),
  },
  'compose-window': {
    group: ACTIONS,
    label: () => t('Compose in its own window'),
    available: (s) => Boolean(s.data.desktop.windows),
    pressable: always,
    run: (s) => s.composer.composeInWindow(),
  },

  ...Object.fromEntries(CALENDAR_VIEWING.map((id) => [id, inCalendar(id)])),
  'day-panel': {
    group: CALENDAR,
    label: (s) => (s.calendar.dayShown ? t('Hide the day') : t('Show the day')),
    available: (s) => s.calendar.calendarOn && s.section !== 'calendar',
    pressable: always,
    run: (s) => s.calendar.toggleDay(s.list.openThread?.id),
  },
  'go-date': { group: CALENDAR, label: () => t('Go to date…'), available: (s) => s.calendar.calendarOn, run: (s) => s.screen.setOverlay({ name: 'go-date' }) },
  'new-event': {
    group: CALENDAR,
    label: (s) => (mailRead(s) ? t('Event from this conversation…') : t('New event…')),
    available: (s) => s.calendar.calendarOn,
    run: (s) => {
      const mail = mailRead(s)
      if (mail) s.calendar.eventFrom(mail, s.people.peopleHere)
      else s.calendar.dialogs.actions.create()
    },
  },
  'subscribe-calendar': { group: CALENDAR, label: () => t('Subscribe to a calendar…'), available: (s) => s.calendar.calendarOn, run: (s) => s.screen.setOverlay({ name: 'subscribe-calendar' }) },
  'new-task': { group: TASKS, label: () => t('New task…'), available: (s) => s.tasks.tasksOn, run: (s) => s.tasks.actions.create() },
  task: onTargets('task', TASKS),
  ...Object.fromEntries(TASK_VIEWS.map((id) => [id, tasksMode(id)])),
  'new-contact': { group: phrase('People'), label: () => t('New contact…'), available: (s) => s.peopleOn, run: (s) => s.people.newContact() },
  'people-new': {
    group: phrase('People'),
    label: (s) =>
      s.people.markedPeople.length > 1
        ? t('Write to all {n}', { n: s.people.markedPeople.length })
        : s.people.markedPeople.length
          ? named('Write to {name}', { name: displayName(s.people.markedPeople[0]) })
          : s.people.shownGroup
          ? named('Write to {group}', { group: s.people.shownGroup.name })
          : t('New contact…'),
    available: (s) => s.section === 'people',
    run: (s) => actInSection('people-new', s),
  },

  search: { group: ACTIONS, label: () => t('Search'), available: always, pressable: (s) => !s.lone, run: (s) => s.nav.openSearch() },
  'save-search': {
    group: phrase('Searches'),
    label: () => t('Save this search…'),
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
  forward: { group: ACTIONS, label: () => t('Forward'), available: (s) => mailOrFeeds(s) && Boolean(s.list.current), pressable: always, run: (s) => s.composer.forward(s.answering()) },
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
  print: { group: ACTIONS, label: () => t('Print…'), available: (s) => Boolean(s.list.openThread && s.files.prints), run: (s) => s.files.print() },
  'save-pdf': { group: ACTIONS, label: () => t('Save as PDF…'), available: (s) => Boolean(s.list.openThread && s.data.desktop.pdf), run: (s) => s.files.savePdf() },
  'save-eml': {
    group: ACTIONS,
    label: (s) => (s.openConversationLength > 1 ? t('Save this message as .eml…') : t('Save as .eml…')),
    available: (s) => Boolean(mailRead(s)),
    run: (s) => s.files.saveEml(),
  },
  'save-attachments': {
    group: ACTIONS,
    label: (s) => tn(s.data.bodies.ready(s.files.messageWithFiles()!)?.attachments.length ?? 0, 'Save the attachment…', 'Save all {n} attachments…'),
    available: (s) => Boolean(mailRead(s) && s.files.messageWithFiles()),
    run: (s) => s.files.saveAttachments(),
  },
  'save-mbox': {
    group: ACTIONS,
    label: (s) => (targets(s).length > 1 ? t('Save {n} conversations as mbox…', { n: targets(s).length }) : t('Save conversation as mbox…')),
    available: (s) => s.mailOnly && targets(s).length > 0,
    run: (s) => s.files.saveMbox(targets(s)),
  },
  'import-mail': {
    group: phrase('Folders'),
    label: (s) => named('Import mail into {folder}…', { folder: s.files.folderShown()!.name }),
    available: (s) => Boolean(s.files.folderShown()),
    run: (s) => s.files.pickImport(),
  },
  'export-folder': {
    group: phrase('Folders'),
    label: (s) => named('Export {folder} as mbox…', { folder: s.files.folderShown()!.name }),
    available: (s) => Boolean(s.files.folderShown()),
    run: (s) => {
      const { account, folder } = s.files.folderShown()!
      s.files.exportFolder(account, folder)
    },
  },
  refresh: { group: ACTIONS, label: () => t('Refresh'), available: always, run: (s) => s.refresh() },
  ai: {
    group: ACTIONS,
    label: (s) => (s.list.openThread && !isFeed(s.list.openThread) ? t('Summarize this conversation') : t('Ask your mail')),
    available: (s) => s.data.settings.ai.ready,
    run: (s) => (s.list.openThread && !isFeed(s.list.openThread) ? Boolean(s.reader.current?.act('ai')) : s.screen.setOverlay({ name: 'ask' })),
  },

  'go-back': { group: ACTIONS, label: () => t('Go back'), available: (s) => s.history.canGoBack, run: (s) => s.history.goBack() },
  'go-ahead': { group: ACTIONS, label: () => t('Go forward'), available: (s) => s.history.canGoAhead, run: (s) => s.history.goAhead() },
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
    label: () => t('Open in a new window'),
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
    label: () => t('Auto-reply…'),
    available: always,
    run: (s) => s.folderOps.chooseAccounts(t('Auto-reply for…'), (list) => s.screen.setOverlay({ name: 'autoreply', accountIds: list.map((a) => a.id) }), { all: true }),
  },
  filters: { group: phrase('Settings'), label: () => t('Filters'), available: always, run: (s) => s.screen.setOverlay({ name: 'filters' }) },
  'new-folder': { group: phrase('Folders'), label: () => t('New folder…'), available: always, run: (s) => s.folderOps.newFolder() },
  shortcuts: { group: phrase('Help'), label: () => t('Keyboard shortcuts'), available: always, run: (s) => s.screen.setOverlay({ name: 'shortcuts' }) },

  mail: goToSection('mail'),
  calendar: goToSection('calendar'),
  tasks: goToSection('tasks'),
  contacts: goToSection('contacts'),
  feeds: goToSection('feeds'),
}

export function runPressed(id: string, s: ActionScope): boolean {
  const action = ACTION_BY_ID[id]
  return Boolean(action && (action.pressable ?? action.available)(s)) && perform(id, s)
}

export function actionOf(id: string, s: ActionScope) {
  const action = ACTION_BY_ID[id]
  return { ...labelled(action.label(s)), available: action.available(s), run: () => void perform(id, s) }
}

export function offer(s: ActionScope, ...ids: string[]): Command[] {
  return ids.flatMap((id) => {
    if (!ACTION_BY_ID[id].available(s)) return []
    return [{ ...actionOf(id, s), id, group: t(ACTION_BY_ID[id].group), keys: keyHere(id, s) }]
  })
}
