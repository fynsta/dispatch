import { actInSection, isSectionsOwn, runPressed, type ActionScope } from './actions'
import type { AppScope } from './scope'
import { below } from '../components/ContextMenu'
import { offNotice, turnedOffFor } from './sections'
import { isExtensionShortcut } from '../../../server/keys.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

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

export function shortcut(id: string, scope: ShortcutScope): boolean {
  const { section, besideList, open, lone, reader, openedOut, people, sections, inFeeds } = scope
  const { goTo, closeSearch } = scope.nav
  const { splits, showSplit } = scope.saved
  const { search, searchText } = scope.looking
  const { openSection } = scope.history
  const { openThread, step, extend, check, index, close, threads, selected, selectNearestConversation } = scope.list
  const { setOverlay } = scope.screen
  const { personThread, shownPerson } = people
  const off = turnedOffFor(id, scope.data.settings)
  if (off) return scope.data.notify(offNotice(off), false, 6 * SECOND_MS), true
  if (isSectionsOwn(id, section)) return actInSection(id, scope)
  if (isExtensionShortcut(id)) return scope.extensions.run(id)
  if (GO_TO[id]) return goTo(GO_TO[id]), true
  if (id.startsWith('section-')) {
    const to = sections[Number(id.slice('section-'.length)) - 1]
    if (to) openSection(to.id)
    return Boolean(to)
  }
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
      if ((!openThread || besideList) && selected) check(selected.id)
      return true
    case 'open':
      if (openThread) return false
      if (selected && selected.kind !== 'mail') scope.openEntry(selected)
      else open(index)
      return true
    case 'back':
      if (openThread && reader.current?.act('close-find')) return true
      if (lone) window.close()
      else if (openThread) close()
      else if (besideList && selected && selected.kind !== 'mail' && selectNearestConversation()) return true
      else if (search || searchText !== null) closeSearch()
      else return false
      return true
    case 'close-search':
      if (!search && searchText === null) return false
      closeSearch()
      return true
    case 'next-message':
    case 'previous-message':
    case 'scroll-down':
    case 'scroll-up':
    case 'page-down':
    case 'page-up':
    case 'scroll-start':
    case 'scroll-end':
    case 'open-all':
    case 'recipients':
    case 'files':
      return Boolean(openThread && reader.current?.act(id))
    case 'palette':
      setOverlay((o) => (o?.name === 'palette' ? null : { name: 'palette' }))
      return true
    case 'compose':
      if (!inFeeds || openThread) break
      setOverlay({ name: 'subscribe' })
      return true
    case 'open-out':
    case 'fold-in':
      if ((openThread && !besideList) || scope.data.settings.appearance.listing !== 'messages' || !threads[index]) return false
      openedOut.onToggle(threads[index], id === 'open-out')
      return true
    case 'menu': {
      const at = openThread ? threads.findIndex((thread) => thread.id === openThread.id) : index
      const file = !openThread && selected?.kind === 'file' ? selected : null
      if (!threads[at] && !file) return false
      const under = document.querySelector('.list-row[data-selected]') ?? document.querySelector('header.top .actions')
      const { x, y } = under ? below(under) : { x: 0, y: 0 }
      if (file) scope.largeFiles.openMenu(file, x, y)
      else scope.triage.openRowMenu(at, x, y)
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

type ShortcutScope = ActionScope &
  Pick<AppScope, 'open' | 'openEntry' | 'openedOut'> & {
    list: Pick<AppScope['list'], 'step' | 'extend' | 'check' | 'index' | 'close' | 'threads' | 'selected' | 'selectNearestConversation'>
    triage: Pick<AppScope['triage'], 'openRowMenu'>
    largeFiles: Pick<AppScope['largeFiles'], 'openMenu'>
    nav: Pick<AppScope['nav'], 'closeSearch'>
    looking: Pick<AppScope['looking'], 'search' | 'searchText' | 'viewRole'>
    saved: Pick<AppScope['saved'], 'splits' | 'showSplit'>
    people: Pick<AppScope['people'], 'intoPerson' | 'stepPerson' | 'openPersonMenu' | 'shownPerson'>
    data: Pick<AppScope['data'], 'notify'>
    extensions: Pick<AppScope['extensions'], 'run'>
  }
