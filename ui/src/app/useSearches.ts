import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { accountName, api, call, CONTACTS, FEEDS, query, type Cursor, type Folder, type Page, type SavedSearch, type Summary } from '../api'
import { folderName, roleName } from '../mail/folders'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { savedOf, savedShown, splitsIn, splittable, viewOf } from '../mail/searches'
import type { View } from '../mail/Sidebar'
import { threadsOf, type Thread } from '../mail/threads'
import type { Shared } from './shared'

/**
 * Saved searches: kept in the settings, under Searches in the sidebar and in ⌘K. Those that split an inbox take what they
 * find there into lists of their own (server/mail/splits.js), which count apart; `splits` are those of the inbox shown, and
 * `splitShown` the one whose list shows.
 */
export function useSearches({
  accounts,
  settings,
  setSettings,
  saveSettings,
  notify,
  setOverlay,
  k,
  folders,
  view,
  setView,
  search,
  searchText,
  settingsLoaded,
  refreshUnread,
  show,
  leave,
  searchFor,
  markDone,
}: Shared & {
  folders: Record<string, Folder[]>
  view: View
  setView: Dispatch<SetStateAction<View>>
  search: string
  searchText: string | null
  settingsLoaded: boolean
  refreshUnread: () => void
  /** A view picked, which ends a search. */
  show: (view: View) => void
  /** Makes way for a list: the conversation read, and the calendar. */
  leave: () => void
  searchFor: (text: string) => void
  markDone: (list: Thread[]) => void
}) {
  const searches = settings.searches ?? []
  const shownSaved = savedShown(searches, view, search)
  const inFeeds = view.account === FEEDS
  const inContacts = view.account === CONTACTS
  const saveSearches = (list: SavedSearch[]) => {
    setSettings((s) => ({ ...s, searches: list }))
    call('POST /api/settings', { searches: list })
      .then(refreshUnread)
      .catch((e) => notify(e.message))
  }

  // The splits of the inbox shown, and the one whose list shows; an inbox without the split asked for shows its own list.
  const inboxView: View = { account: view.account, folder: view.folder, role: view.role }
  const splits = splitsIn(searches, inboxView)
  const splitShown = splits.find((s) => s.id === view.split)
  const splitsShown = settings.splitsShown ?? 'tabs'
  useEffect(() => {
    if (settingsLoaded && view.split && !splitShown) setView(({ split, ...rest }) => rest)
  }, [settingsLoaded, view.split, splitShown])

  /** ⌘1 to ⌘9, a tab or the sidebar: the inbox's own list, or a split of it. */
  function showSplit(id?: string) {
    leave()
    show({ ...inboxView, ...(id && { split: id }) })
  }

  /** The split-off sheet: a search to take out of the inbox shown into a split, what is searched for to begin with. */
  const splitOff = (query = '') => setOverlay({ name: 'split', query })

  /** Splits the inbox by a search: a saved one with these words here, or a new one, which then shows. */
  function makeSplit({ name, query, notify: loud }: { name: string; query: string; notify: boolean }) {
    const known = searches.find((s) => s.query.trim() === query && splittable(viewOf(s)) && (s.account ?? '') === (inboxView.account ?? ''))
    const split = known ? { ...known, name: name || known.name, split: true, notify: loud } : { ...savedOf(searches, name || query, query, inboxView), split: true, notify: loud }
    saveSearches(known ? searches.map((s) => (s.id === known.id ? split : s)) : [...searches, split])
    setOverlay(null)
    showSplit(split.id)
    notify(t('Split off {name}', { name: split.name }))
  }

  /** Done with all of a split: every conversation of it, not only those loaded, marked done at once, as E would. */
  async function doneWithAll() {
    const all: Summary[] = []
    let at: Cursor | null = null
    do {
      const page: Page = await api<Page>(`messages?${query({ account: view.account, split: view.split, cursor: at ? JSON.stringify(at) : undefined })}`)
      all.push(...page.messages)
      at = page.cursor
    } while (at && all.length < 5000)
    const list = threadsOf(all)
    if (list.length) markDone(list)
  }

  /** ⌘S, or ⌘K → Save this search: what the field says, or what was searched for, by a name typed in the palette. */
  function saveSearch() {
    const query = (searchText ?? search).trim()
    if (!query) return notify(t('Search for something first, then save it.'))
    const known = savedShown(searches, view, query)
    if (known) return notify(t('This search is saved as {name}', { name: known.name }))
    setOverlay({
      name: 'palette',
      commands: [],
      text: query,
      placeholder: t('Name of the saved search…'),
      typed: (name) => ({
        id: 'name',
        ...named('Save as {name}', { name }),
        group: t('Searches'),
        run: () => {
          saveSearches([...searches, savedOf(searches, name, query, view)])
          searchFor(query)
          notify(t('Saved the search {name}', { name }))
        },
      }),
    })
  }

  /**
   * A saved search, picked in the sidebar or ⌘K: its words, in the list it was saved in, or all accounts' if that list has
   * gone; one that splits the inbox, its split.
   */
  function openSaved(saved: SavedSearch) {
    const there = viewOf(saved)
    const gone = there.account && there.account !== FEEDS && !accounts?.some((a) => a.id === there.account)
    leave()
    if (saved.split && !gone && splitsIn(searches, there).includes(saved)) return show({ ...there, split: saved.id })
    setView(gone ? {} : there)
    searchFor(saved.query)
  }

  /** Make a filter from a search: a new filter for the accounts it searches, for what of it a filter can be for. */
  function filterIn(where: { account?: string; query: string }) {
    const accountIds = where.account && where.account !== FEEDS && where.account !== CONTACTS ? [where.account] : (accounts ?? []).map((a) => a.id)
    setOverlay({ name: 'new-filter', accountIds, query: where.query })
  }

  /** Where a saved search searches, in words, as Settings → Searches lists it. */
  function whereOf(saved: SavedSearch) {
    const account = accounts?.find((a) => a.id === saved.account)
    if (!account) return saved.role ? t('{folder}, all accounts', { folder: roleName(saved.role) }) : t('All accounts')
    const folder = saved.folder && folders[account.id]?.find((f) => f.path === saved.folder)
    return folder ? `${accountName(account)}, ${folderName(folder)}` : accountName(account)
  }

  /** ⌘K's saved searches: each to open, saving the search shown, a filter from it, and the saved ones in Settings. */
  const searchCommands = (): Command[] => [
    ...(search && !inFeeds && !inContacts
      ? [
          ...(shownSaved ? [] : [{ id: 'save-search', label: t('Save this search'), group: t('Searches'), keys: k('save-search'), run: saveSearch }]),
          { id: 'filter-from-search', label: t('Make a filter from this search'), group: t('Searches'), run: () => filterIn({ ...view, query: search }) },
          ...(splittable(view) ? [{ id: 'split-search', label: t('Split the inbox by this search'), group: t('Searches'), run: () => splitOff(search) }] : []),
        ]
      : []),
    ...(splittable(view) && !inContacts ? [{ id: 'split-off', label: t('Split off a search'), group: t('Searches'), run: () => splitOff(search) }] : []),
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
    ...(settings.recentSearches?.length
      ? [{ id: 'clear-recent-searches', label: t('Clear recent searches'), group: t('Searches'), run: () => (saveSettings({ recentSearches: [] }), notify(t('Cleared recent searches'))) }]
      : []),
  ]

  return {
    searches,
    shownSaved,
    saveSearches,
    inboxView,
    splits,
    splitShown,
    splitsShown,
    showSplit,
    splitOff,
    makeSplit,
    doneWithAll,
    saveSearch,
    openSaved,
    filterIn,
    whereOf,
    commands: searchCommands,
  }
}
