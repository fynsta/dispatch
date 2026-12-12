import { useEffect } from 'react'
import { mailAccountOf } from './sections'
import { accountName } from '../../../server/accounts/names.ts'
import { folderAt, folderName, roleName } from '../mail/folders'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { recentKey, savedOf, savedShown, splitsIn, splittable, unreadIn, viewOf } from '../mail/searches'
import type { View } from './view'
import { threadsOf, type Thread } from '../mail/threads'
import { inOrder, moved } from '../order'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { askName, askRename } from './asking'
import { toClipboard } from '../clipboard'
import { everything } from '../mail/everything'
import type { SavedSearch } from '../../../server/api/settings.js'

export function useSearches({
  searchFor,
  markDone,
}: {
  searchFor: (text: string) => void
  markDone: (list: Thread[]) => void
}) {
  const { accounts, accountOf, settings, saveSettings, notify, folders, settingsLoaded, refreshUnread, unread, splitUnread } = useData()
  const { setOverlay } = useScreen()
  const { view, inFeeds, inContacts, setView, show, search, searchText, scope, setScope } = useView()
  const { setReading } = useList()
  const searches = settings.searches ?? []
  const shownSaved = savedShown(searches, view, search, scope)
  const saveSearches = (list: SavedSearch[]) => saveSettings({ searches: list }, refreshUnread)

  const moveSearch = (from: string, to: string, after: boolean) =>
    saveSearches(inOrder(searches, (s) => s.id, moved(searches.map((s) => s.id), from, to, after)))

  const inboxView: View = { account: view.account, folder: view.folder, role: view.role, label: view.label }
  const splits = splitsIn(searches, inboxView)
  const splitShown = splits.find((s) => s.id === view.split)
  const splitsShown = settings.splitsShown ?? 'tabs'
  useEffect(() => {
    if (settingsLoaded && view.split && !splitShown) setView(({ split, ...rest }) => rest)
  }, [settingsLoaded, view.split, splitShown])

  const splitRows = (inbox: View) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) }))
  const inboxUnread = (inbox: View) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)

  function showSplit(id?: string) {
    setReading(false)
    show({ ...inboxView, ...(id && { split: id }) })
  }

  const splitOff = (query = '') => setOverlay({ name: 'split', query })

  function makeSplit({ name, query, notify: loud }: { name: string; query: string; notify: boolean }) {
    const known = searches.find((s) => s.query.trim() === query && splittable(viewOf(s)) && (s.account ?? '') === (inboxView.account ?? ''))
    const split = known ? { ...known, name: name || known.name, split: true, notify: loud } : { ...savedOf(searches, name || query, query, inboxView), split: true, notify: loud }
    saveSearches(known ? searches.map((s) => (s.id === known.id ? split : s)) : [...searches, split])
    setOverlay(null)
    showSplit(split.id)
    notify(t('Split off {name}', { name: split.name }))
  }

  async function doneWithAll() {
    const list = threadsOf(await everything({ account: view.account, split: view.split }))
    if (list.length) markDone(list)
  }

  const saveSearch = () => saveQuery((searchText ?? search).trim())

  function saveQuery(query: string) {
    if (!query) return notify(t('Search for something first, then save it.'))
    const known = savedShown(searches, view, query, scope)
    if (known) return notify(t('This search is saved as {name}', { name: known.name }))
    askName(setOverlay, {
      initial: query,
      placeholder: t('Name of the saved search…'),
      group: t('Searches'),
      label: (name) => named('Save as {name}', { name }),
      onName: (name) => {
        saveSearches([...searches, { ...savedOf(searches, name, query, view), ...(scope !== 'all' && { scope }) }])
        searchFor(query)
        notify(t('Saved the search {name}', { name }))
      },
    })
  }

  function openSaved(saved: SavedSearch) {
    const savedView = viewOf(saved)
    const account = mailAccountOf(savedView)
    const accountGone = account && !accountOf(account)
    setReading(false)
    if (saved.split && !accountGone && splitsIn(searches, savedView).includes(saved)) return show({ ...savedView, split: saved.id })
    setView(accountGone ? {} : savedView)
    setScope(saved.scope ?? 'all')
    searchFor(saved.query)
  }

  function filterIn(where: { account?: string; query: string }) {
    const account = mailAccountOf(where)
    const accountIds = account ? [account] : (accounts ?? []).map((a) => a.id)
    setOverlay({ name: 'new-filter', accountIds, query: where.query })
  }

  function whereOf(saved: SavedSearch) {
    const account = accountOf(saved.account)
    if (!account) return saved.role ? t('{folder}, all accounts', { folder: roleName(saved.role) }) : t('All accounts')
    const folder = saved.folder && folderAt(folders, { account: account.id, folder: saved.folder })
    return folder ? `${accountName(account)}, ${folderName(folder)}` : accountName(account)
  }

  const recentIn = recentKey(inFeeds)
  const recent = settings[recentIn] ?? []
  const forgetRecent = (query: string) => saveSettings({ [recentIn]: recent.filter((q) => q !== query) })

  function removeSaved(saved: SavedSearch) {
    saveSearches(searches.filter((s) => s.id !== saved.id))
    notify(t('Removed {name}', { name: saved.name }))
  }

  const renameSaved = (saved: SavedSearch) =>
    askRename(setOverlay, saved.name, t('Searches'), (name, done) => (saveSearches(searches.map((s) => (s.id === saved.id ? { ...s, name } : s))), notify(done)))

  const madeFrom = (query: string, where: View): Command[] => [
    { id: 'menu:filter', label: t('Make a filter from this search…'), group: 'make', run: () => filterIn({ ...where, query }) },
    ...(splittable(inboxView) ? [{ id: 'menu:split', label: t('Split the inbox by this search…'), group: 'make', run: () => splitOff(query) }] : []),
    { id: 'menu:copy', label: t('Copy'), group: 'make', run: () => void toClipboard(query) },
  ]

  const recentMenu = (query: string): Command[] => [
    { id: 'menu:search', label: t('Search'), group: 'open', run: () => searchFor(query) },
    { id: 'menu:save', label: t('Save this search…'), group: 'open', run: () => saveQuery(query) },
    ...madeFrom(query, view),
    { id: 'menu:forget', label: t('Remove from recent'), group: 'remove', danger: true, run: () => forgetRecent(query) },
  ]

  const recentsMenu = (): Command[] =>
    recent.length
      ? [{ id: 'clear-recent-searches', label: t('Clear recent searches'), group: t('Searches'), run: () => (saveSettings({ [recentIn]: [] }), notify(t('Cleared recent searches'))) }]
      : []

  const savedMenu = (saved: SavedSearch): Command[] => [
    { id: 'menu:open', label: t('Open'), group: 'open', run: () => openSaved(saved) },
    { id: 'menu:rename', label: t('Rename…'), group: 'open', run: () => renameSaved(saved) },
    ...madeFrom(saved.query, viewOf(saved)),
    { id: 'menu:remove', label: t('Remove'), group: 'remove', danger: true, run: () => removeSaved(saved) },
  ]

  const searchCommands = (): Command[] => [
    ...(search && !inFeeds && !inContacts
      ? [
          { id: 'filter-from-search', label: t('Make a filter from this search…'), group: t('Searches'), run: () => filterIn({ ...view, query: search }) },
          ...(splittable(view) ? [{ id: 'split-search', label: t('Split the inbox by this search…'), group: t('Searches'), run: () => splitOff(search) }] : []),
        ]
      : []),
    ...(splittable(view) && !inContacts ? [{ id: 'split-off', label: t('Split off a search…'), group: t('Searches'), run: () => splitOff(search) }] : []),
    ...(view.split && splitShown && !search
      ? [{ id: 'split-done', ...named('Done with all of {name}', { name: splitShown.name }), group: t('Searches'), run: () => doneWithAll().catch((e) => notify(e.message)) }]
      : []),
    ...(searches.some((s) => s.split)
      ? [
          {
            id: 'splits-shown',
            label: splitsShown === 'sidebar' ? t('Show splits above the list') : t('Show splits in the sidebar'),
            group: t('Searches'),
            run: () => saveSettings({ splitsShown: splitsShown === 'sidebar' ? 'tabs' : 'sidebar' }),
          },
        ]
      : []),
    ...searches.map((s) => ({ id: `saved:${s.id}`, label: s.name, group: t('Saved searches'), run: () => openSaved(s) })),
    ...recentsMenu(),
  ]

  return {
    searches,
    shownSaved,
    saveSearches,
    moveSearch,
    inboxView,
    splits,
    splitShown,
    splitsShown,
    splitRows,
    inboxUnread,
    showSplit,
    splitOff,
    makeSplit,
    doneWithAll,
    saveSearch,
    openSaved,
    recent,
    forgetRecent,
    removeSaved,
    recentMenu,
    recentsMenu,
    savedMenu,
    filterIn,
    whereOf,
    commands: searchCommands,
  }
}
