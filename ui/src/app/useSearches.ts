import { useEffect } from 'react'
import { accountName, call, CONTACTS, FEEDS } from '../api'
import { folderName, roleName } from '../mail/folders'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { savedOf, savedShown, splitsIn, splittable, viewOf } from '../mail/searches'
import type { View } from '../mail/Sidebar'
import { threadsOf, type Thread } from '../mail/threads'
import { inOrder, moved } from '../order'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Cursor, Page, Summary } from '../../../server/api/mail.js'
import type { SavedSearch } from '../../../server/api/settings.js'

/**
 * Saved searches, stored in settings and listed under Searches in the sidebar and in ⌘K. A search that splits an inbox
 * moves its matches into a list of their own with separate counts (server/mail/splits.ts). `splits` are the splits of
 * the shown inbox; `splitShown` is the one currently displayed.
 */
export function useSearches({
  show,
  searchFor,
  markDone,
}: {
  /** Shows a view; picking a view ends any search. */
  show: (view: View) => void
  searchFor: (text: string) => void
  markDone: (list: Thread[]) => void
}) {
  const { accounts, settings, setSettings, saveSettings, notify, folders, settingsLoaded, refreshUnread } = useData()
  const { setOverlay } = useScreen()
  const { view, setView, search, searchText } = useView()
  const { setReading } = useList()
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

  /** Puts a saved search before or after another, as dragged among an inbox's splits. */
  const moveSearch = (from: string, to: string, after: boolean) =>
    saveSearches(inOrder(searches, (s) => s.id, moved(searches.map((s) => s.id), from, to, after)))

  // Splits of the shown inbox and the displayed one; if the requested split doesn't exist, the inbox's own list shows.
  const inboxView: View = { account: view.account, folder: view.folder, role: view.role }
  const splits = splitsIn(searches, inboxView)
  const splitShown = splits.find((s) => s.id === view.split)
  const splitsShown = settings.splitsShown ?? 'tabs'
  useEffect(() => {
    if (settingsLoaded && view.split && !splitShown) setView(({ split, ...rest }) => rest)
  }, [settingsLoaded, view.split, splitShown])

  /** Shows the inbox's own list, or one of its splits (⌘1 to ⌘9, tabs, sidebar). */
  function showSplit(id?: string) {
    setReading(false)
    show({ ...inboxView, ...(id && { split: id }) })
  }

  /** Opens the split-off sheet, prefilled with `query`. */
  const splitOff = (query = '') => setOverlay({ name: 'split', query })

  /** Splits the inbox by a search: converts an existing saved search with this query here, or makes a new one, then shows it. */
  function makeSplit({ name, query, notify: loud }: { name: string; query: string; notify: boolean }) {
    const known = searches.find((s) => s.query.trim() === query && splittable(viewOf(s)) && (s.account ?? '') === (inboxView.account ?? ''))
    const split = known ? { ...known, name: name || known.name, split: true, notify: loud } : { ...savedOf(searches, name || query, query, inboxView), split: true, notify: loud }
    saveSearches(known ? searches.map((s) => (s.id === known.id ? split : s)) : [...searches, split])
    setOverlay(null)
    showSplit(split.id)
    notify(t('Split off {name}', { name: split.name }))
  }

  /** Marks every conversation of the split done (up to 5000 messages), not only the loaded ones. */
  async function doneWithAll() {
    const all: Summary[] = []
    let at: Cursor | null = null
    do {
      const page: Page = await call('GET /api/messages', { account: view.account, split: view.split, cursor: at ? JSON.stringify(at) : undefined })
      all.push(...page.messages)
      at = page.cursor
    } while (at && all.length < 5000)
    const list = threadsOf(all)
    if (list.length) markDone(list)
  }

  /** ⌘S / ⌘K → Save this search: saves the field's text (or the current search) under a name typed in the palette. */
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
   * Opens a saved search from the sidebar or ⌘K: runs its query in the view it was saved in (all accounts if that
   * account is gone); a split search shows its split instead.
   */
  function openSaved(saved: SavedSearch) {
    const savedView = viewOf(saved)
    const accountGone = savedView.account && savedView.account !== FEEDS && !accounts?.some((a) => a.id === savedView.account)
    setReading(false)
    if (saved.split && !accountGone && splitsIn(searches, savedView).includes(saved)) return show({ ...savedView, split: saved.id })
    setView(accountGone ? {} : savedView)
    searchFor(saved.query)
  }

  /** Opens the new-filter sheet for the accounts a search covers, prefilled with its query. */
  function filterIn(where: { account?: string; query: string }) {
    const accountIds = where.account && where.account !== FEEDS && where.account !== CONTACTS ? [where.account] : (accounts ?? []).map((a) => a.id)
    setOverlay({ name: 'new-filter', accountIds, query: where.query })
  }

  /** Describes where a saved search looks, as listed in Settings → Searches. */
  function whereOf(saved: SavedSearch) {
    const account = accounts?.find((a) => a.id === saved.account)
    if (!account) return saved.role ? t('{folder}, all accounts', { folder: roleName(saved.role) }) : t('All accounts')
    const folder = saved.folder && folders[account.id]?.find((f) => f.path === saved.folder)
    return folder ? `${accountName(account)}, ${folderName(folder)}` : accountName(account)
  }

  /** ⌘K commands: open each saved search, make a filter or split from the current one, and clear recent searches. */
  const searchCommands = (): Command[] => [
    ...(search && !inFeeds && !inContacts
      ? [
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
    moveSearch,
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
