// Runs a shortcut by its ID (server/keys.ts) for the part of the window it was pressed in: what only keys do here,
// the rest as `actions.ts` says.
import { actInSection, isSectionsOwn, runPressed, type ActionScope } from './actions'
import type { AppScope } from './scope'
import { below } from '../components/ContextMenu'
import { offNotice, turnedOffFor } from './sections'
import { isExtensionShortcut } from '../../../server/keys.ts'

// Maps each Go to shortcut ID for a folder to the role it opens; those for sections are actions.
const GO_TO: Record<string, string> = {
  inbox: 'inbox',
  'go-starred': 'starred',
  'go-sent': 'sent',
  'go-drafts': 'drafts',
  'go-snoozed': 'snoozed',
  'go-archive': 'archive',
  'go-all': 'all',
  'go-spam': 'spam',
  'go-trash': 'trash',
}

/** Runs shortcut `id` in the current place; returns whether it did anything. */
export function shortcut(id: string, scope: ShortcutScope): boolean {
  const { section, besideList, open, lone, reader, openedOut, people, sections, inFeeds } = scope
  const { goTo, closeSearch } = scope.nav
  const { splits, showSplit } = scope.saved
  const { search, searchText, showSection } = scope.looking
  const { openThread, step, extend, check, index, close, threads } = scope.list
  const { setOverlay } = scope.screen
  const { personThread, shownPerson } = people
  const off = turnedOffFor(id, scope.data.settings)
  if (off) return scope.data.notify(offNotice(off), false, 6000), true
  if (isSectionsOwn(id, section)) return actInSection(id, scope)
  if (isExtensionShortcut(id)) return scope.extensions.run(id)
  if (GO_TO[id]) return goTo(GO_TO[id]), true
  // ⌘1 and up: the rail's sections in order.
  if (id.startsWith('section-')) {
    const to = sections[Number(id.slice('section-'.length)) - 1]
    if (to) showSection(to.id)
    return Boolean(to)
  }
  // While a split inbox's list shows: ⌘1 is the inbox's own list, ⌘2 and up its splits.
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
    case 'open':
      if (openThread) return false
      open(index)
      return true
    case 'back':
      // Esc closes find-in-conversation before leaving the conversation.
      if (openThread && reader.current?.act('close-find')) return true
      if (lone) window.close()
      else if (openThread) close()
      else if (search || searchText !== null) closeSearch()
      else return false
      return true
    // Esc in the calendar with no event open: closes the search field shown over it.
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
    case 'files':
      return Boolean(openThread && reader.current?.act(id))
    case 'palette':
      setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
      return true
    // C in the feeds list subscribes to a feed (same as the head's button).
    case 'compose':
      if (!inFeeds || openThread) break
      setOverlay({ name: 'subscribe' })
      return true
    case 'open-out':
    case 'fold-in':
      if ((openThread && !besideList) || (scope.data.settings.appearance?.listing ?? 'row') !== 'messages' || !threads[index]) return false
      openedOut.toggle(threads[index], id === 'open-out')
      return true
    // .: opens the menu of the selected or open conversation under its row, else under the head.
    case 'menu': {
      const at = openThread ? threads.findIndex((thread) => thread.id === openThread.id) : index
      if (!threads[at]) return false
      const under = document.querySelector('.list-row[data-selected]') ?? document.querySelector('header.top .actions')
      const { x, y } = under ? below(under) : { x: 0, y: 0 }
      scope.triage.openRowMenu(at, x, y)
      return true
    }
    case 'person-into':
      return people.intoPerson()
    case 'person-previous':
    case 'person-next':
      people.stepPerson(id === 'person-next' ? 1 : -1)
      return Boolean(personThread)
    case 'person-menu':
      if (personThread) people.openPersonMenu(shownPerson)
      return Boolean(personThread)
  }
  return runPressed(id, scope)
}

/** What `shortcut` reads of App's scope: what the actions read, and what only keys do. */
type ShortcutScope = ActionScope &
  Pick<AppScope, 'open' | 'openedOut'> & {
    list: Pick<AppScope['list'], 'step' | 'extend' | 'check' | 'index' | 'close' | 'threads'>
    triage: Pick<AppScope['triage'], 'openRowMenu'>
    nav: Pick<AppScope['nav'], 'closeSearch'>
    looking: Pick<AppScope['looking'], 'search' | 'searchText' | 'viewRole' | 'showSection'>
    saved: Pick<AppScope['saved'], 'splits' | 'showSplit'>
    people: Pick<AppScope['people'], 'intoPerson' | 'stepPerson' | 'openPersonMenu' | 'shownPerson'>
    data: Pick<AppScope['data'], 'notify'>
    extensions: Pick<AppScope['extensions'], 'run'>
  }
