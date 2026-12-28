import { useEffect, useState } from 'react'
import { call } from '../api'
import { blurFocused } from '../focusBack'
import { questionIn } from '../search/results'
import { recentKey, withRecent } from '../search/searches'
import { listOf } from './sections'
import { useData } from './data'
import { useList } from './listing'
import { useView } from './view'

export const blurSearch = () => document.activeElement?.closest('.search-field') && blurFocused()

export function useSearching({ besideList }: { besideList: boolean }) {
  const { settings, saveSettings, notify } = useData()
  const { section, inFeeds, inContacts, setView, search, setSearch, setSearchText } = useView()
  const { openThread, keepOpen } = useList()
  const [asking, setAsking] = useState(false)
  const [leavingSearch, setLeavingSearch] = useState(false)
  const searching = Boolean(search) && !leavingSearch

  useEffect(() => {
    if (leavingSearch && !openThread) (setLeavingSearch(false), setSearch(''))
  }, [leavingSearch, openThread])

  function showSearch(query: string) {
    setLeavingSearch(false)
    setSearch(query)
  }

  function leaveContacts() {
    if (inContacts) setView({})
  }

  function searchFor(text: string) {
    setSearchText(text)
    showSearch(text)
  }

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(listOf(section) === section ? search : '')
  }

  function showResults(query: string) {
    leaveContacts()
    searchFor(query)
    blurSearch()
  }

  async function searchAsSaid(text: string) {
    setAsking(true)
    try {
      showResults((await call('POST /api/ai/query', { text })).query)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setAsking(false)
    }
  }

  function searchTyped(query: string) {
    leaveContacts()
    showSearch(query)
    const key = recentKey(inFeeds)
    if (query) saveSettings({ [key]: withRecent(settings[key] ?? [], query) })
  }

  function submitSearch(text: string) {
    const question = questionIn(text)
    if (question) return void searchAsSaid(question)
    searchTyped(text.trim())
    blurSearch()
  }

  function closeSearch() {
    setSearchText(null)
    if (openThread && search && !besideList) return setLeavingSearch(true)
    keepOpen.current = openThread && search ? openThread.latest : null
    showSearch('')
  }

  return { asking, searching, searchFor, openSearch, showResults, submitSearch, closeSearch }
}
