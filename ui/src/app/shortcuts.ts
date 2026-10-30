// What each key does, by the shortcut’s ID (server/keys.js), in the part of the window it is pressed in, as App hands it its state.
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { Person, Settings } from '../api'
import type { CalendarHandle } from '../calendar/CalendarView'
import type { Command } from '../components/Palette'
import { t, tn } from '../i18n'
import type { Appearance } from '../mail/appearance'
import type { ReaderControl } from '../mail/Reader'
import type { Thread } from '../mail/threads'
import type { TasksHandle } from '../tasks/TasksView'
import type { Section } from './sections'
import type { Desktop, Overlay } from './shared'
import { useCalendar } from './useCalendar'
import { useCompose, type Answering } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useMailList } from './useMailList'
import { useOpenedOut } from './useOpenedOut'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'

// The folders the Go to shortcuts go to, by their role.
const GO_TO: Record<string, string> = {
  calendar: 'calendar',
  tasks: 'tasks',
  inbox: 'inbox',
  contacts: 'contacts',
  feeds: 'feeds',
  'go-starred': 'starred',
  'go-sent': 'sent',
  'go-drafts': 'drafts',
  'go-snoozed': 'snoozed',
  'go-archive': 'archive',
  'go-all': 'all',
  'go-spam': 'spam',
  'go-trash': 'trash',
}

/** Does what the shortcut `id` does where it is pressed, and says whether it did anything. */
export function shortcut(id: string, scope: ShortcutScope): boolean {
  const {
    calendarOpen, calendarView, tasksOpen, tasksView, goTo, besideList, open, closeSearch, undoLast, answering,
    appearance, dictating, isFeed, calendarOn, tasksOn, newWindow, openHereInWindow, openSearch, personThread,
    shownPerson, splits, showSplit, saveSearch, search, lone, setOverlay, desktop, searchText, settings,
    openThread, step, extend, check, index, pickAll, setReading, targets, threads, reader, commandsRef, markDone,
    remove, spam, chooseFolder, chooseLabels, star, snooze, toggleRead, toggleMute, unsubscribe, openInBrowser,
    reply, forwardAll, compose, composeInWindow, openedOut, calendar, tasks, people, print, openRowMenu, inFeeds,
    sections, openSection
  } = scope
  if (id.startsWith('calendar-') && calendarOpen) return Boolean(calendarView.current?.act(id))
  if (/^tasks?-/.test(id) && tasksOpen) return Boolean(tasksView.current?.act(id))
  if (id.startsWith('people-')) return people.actContacts(id)
  if (GO_TO[id]) return goTo(GO_TO[id]), true
  // ⌘1 on: the rail's sections, in its order.
  if (id.startsWith('section-')) {
    const section = sections[Number(id.slice('section-'.length)) - 1]
    if (section) openSection(section)
    return Boolean(section)
  }
  // ⌘1 the inbox's own list, ⌘2 on its splits, while the list of an inbox they split shows.
  if (id.startsWith('split-')) {
    const n = Number(id.slice('split-'.length))
    if (!splits.length || search || openThread || (n > 1 && !splits[n - 2])) return false
    return showSplit(splits[n - 2]?.id), true
  }
  switch (id) {
    case 'next':
    case 'previous':
      if (lone) return false
      step(id === 'next' ? 1 : -1)
      return true
    case 'select-next':
    case 'select-previous':
      if (!openThread || besideList) extend(id === 'select-next' ? 1 : -1)
      return true
    case 'select':
      if (!openThread || besideList) check(index)
      return true
    case 'select-all':
      if (!openThread || besideList) pickAll()
      return true
    case 'open':
      if (openThread) return false
      open(index)
      return true
    case 'back':
      // Esc closes find in the conversation before it leaves it.
      if (openThread && reader.current?.act('close-find')) return true
      if (lone) window.close()
      else if (openThread) setReading(false)
      else if (search || searchText !== null) closeSearch()
      else return false
      return true
    // Esc in the calendar, once no event is open: the search field open over it.
    case 'close-search':
      if (!search && searchText === null) return false
      closeSearch()
      return true
    case 'next-message':
    case 'previous-message':
    case 'page-down':
    case 'page-up':
    case 'open-all':
    case 'recipients':
      return Boolean(openThread && reader.current?.act(id))
    case 'find-in':
      return Boolean(openThread && reader.current?.act('find'))
    case 'palette':
      setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
      return true
    case 'settings':
      setOverlay((o) => (o?.name === 'settings' ? null : { name: 'settings', section: 'general' }))
      return true
    case 'done':
      markDone(targets())
      return true
    case 'delete':
      remove(targets(), tn(targets().length, 'Deleted', '{n} deleted'))
      return true
    case 'spam':
      spam(targets())
      return true
    case 'move':
      chooseFolder(targets())
      return true
    case 'label':
      chooseLabels(targets())
      return true
    case 'star':
      star(targets())
      return true
    case 'snooze':
      snooze(targets())
      return true
    case 'read':
      toggleRead(targets())
      return true
    case 'mute':
      toggleMute(targets())
      return true
    case 'unsubscribe':
      unsubscribe(targets())
      return true
    case 'browser':
      openInBrowser(targets())
      return true
    case 'undo':
      undoLast()
      return true
    case 'reply':
    case 'reply-all':
    case 'reply-list':
    case 'forward':
      reply(id === 'reply' ? 'reply' : id === 'reply-all' ? 'all' : id === 'reply-list' ? 'list' : 'forward', false, answering())
      return true
    case 'forward-all':
      forwardAll()
      return true
    // C in the feeds subscribes to one, as their head's button does.
    case 'compose':
      if (inFeeds && !openThread) setOverlay({ name: 'subscribe' })
      else compose()
      return true
    case 'open-out':
    case 'fold-in':
      if ((openThread && !besideList) || (appearance.listing ?? 'row') !== 'messages' || !threads[index]) return false
      openedOut.toggle(threads[index], id === 'open-out')
      return true
    // ⌘D, reading: a reply, already listening.
    case 'dictate-reply':
      if (!openThread || !dictating || isFeed(openThread)) return false
      reply('reply', true, answering())
      return true
    case 'new-event':
      if (calendarOn) calendar.dialogs.actions.create()
      return calendarOn
    case 'new-task':
      if (tasksOn) tasks.actions.create()
      return tasksOn
    case 'new-contact':
      if (settings.people === false) return false
      people.newContact()
      return true
    // .: the menu of the conversation picked or read, under its row, else under the head.
    case 'menu': {
      const at = openThread ? threads.findIndex((t) => t.id === openThread.id) : index
      if (!threads[at]) return false
      const box = (document.querySelector('.list-row[data-selected]') ?? document.querySelector('header.top .actions'))?.getBoundingClientRect()
      openRowMenu(at, box ? box.left + 32 : 0, box ? box.bottom : 0)
      return true
    }
    case 'task':
      return tasks.taskFrom(targets()[0])
    case 'compose-window':
      composeInWindow()
      return true
    case 'window-new':
      if (desktop.windows) newWindow()
      return desktop.windows
    case 'window-open':
      return desktop.windows && openHereInWindow()
    case 'search':
      if (lone) return false
      openSearch()
      return true
    case 'shortcuts':
      setOverlay({ name: 'shortcuts' })
      return true
    case 'about':
      setOverlay({ name: 'about' })
      return true
    case 'day-panel':
      calendar.toggleDay(openThread?.id)
      return true
    case 'person-panel':
      if (personThread) people.togglePerson()
      return Boolean(personThread)
    case 'person-into':
      return people.intoPerson()
    case 'person-previous':
    case 'person-next':
      people.stepPerson(id === 'person-next' ? 1 : -1)
      return Boolean(personThread)
    case 'person-menu':
      if (personThread) people.openPersonMenu(shownPerson)
      return Boolean(personThread)
    case 'print':
      if (openThread && desktop.print) print('print')
      return Boolean(openThread && desktop.print)
    // ⌘S, while searching: also when the search is saved already, to say so.
    case 'save-search':
      if (searchText === null && !search) return false
      saveSearch()
      return true
    // ⌘J: AI about the conversation read, or from the list, a question to all the mail; nothing while AI is off.
    case 'ai':
      if (!settings.ai?.ready) return false
      if (openThread) return Boolean(reader.current?.act('ai'))
      setOverlay({ name: 'ask' })
      return true
  }
  const command = commandsRef.current.find((c) => c.id === id)
  command?.run()
  return Boolean(command)
}

/** What the shortcuts take of App: what its hooks give, as they give it, and its own state and doings. */
export type ShortcutScope = Pick<ReturnType<typeof useCompose>, 'compose' | 'forwardAll' | 'reply' | 'composeInWindow'> &
  Pick<ReturnType<typeof useMailList>, 'openThread' | 'targets' | 'pickAll' | 'step' | 'extend' | 'check' | 'index' | 'setReading' | 'threads'> &
  Pick<ReturnType<typeof useTriage>, 'markDone' | 'star' | 'toggleRead' | 'remove' | 'chooseFolder' | 'chooseLabels' | 'snooze' | 'unsubscribe' | 'toggleMute' | 'spam' | 'openInBrowser' | 'openRowMenu'> &
  Pick<ReturnType<typeof useMailFiles>, 'print'> &
  Pick<ReturnType<typeof useSearches>, 'splits' | 'showSplit' | 'saveSearch'> & {
  calendarOpen: boolean
  calendarView: RefObject<CalendarHandle | null>
  tasksOpen: boolean
  tasksView: RefObject<TasksHandle | null>
  goTo: (role: string) => void
  besideList: boolean
  open: (i: number, at?: string) => Promise<void> | undefined
  closeSearch: () => void
  undoLast: () => Promise<void>
  answering: () => Answering | undefined
  appearance: Appearance
  dictating: boolean
  isFeed: (t: Thread) => boolean
  calendarOn: boolean
  tasksOn: boolean
  newWindow: (link?: string) => void
  openHereInWindow: () => boolean
  openSearch: () => void
  personThread: Thread | null
  shownPerson: Person | undefined
  search: string
  lone: boolean
  setOverlay: Dispatch<SetStateAction<Overlay>>
  desktop: Desktop
  searchText: string | null
  settings: Settings
  reader: RefObject<ReaderControl | null>
  commandsRef: RefObject<Command[]>
  openedOut: ReturnType<typeof useOpenedOut>
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  people: ReturnType<typeof usePeople>
  inFeeds: boolean
  sections: Section[]
  openSection: (section: Section) => void
}
