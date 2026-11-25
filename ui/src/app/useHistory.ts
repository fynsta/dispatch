import { useEffect, useRef, useState } from 'react'
import { listOf } from './sections'
import { placeAgain, placeNow } from './places'
import { useLists } from './listing'
import { listKey, useView, type View } from './view'
import type { SectionId } from '../../../server/sections.ts'

/** A place looked at: the section, where it was, its list's search and the message open in it. */
type Step = { section: SectionId; place: unknown; search: string; open: string | null }

const keyOf = (step: Step) => JSON.stringify(step)
const RETURNING_MS = 1000
const isListed = (section: SectionId) => listOf(section) === section

/**
 * Back and ahead through the places looked at, as a browser goes through pages: each section, folder, list, person or
 * conversation gone to is a step, while a search changed in place and a step's places filled in as the window starts
 * take the current step's place. Going somewhere new drops what lay ahead.
 */
export function useHistory() {
  const { section, showSection, lists: searched, setSearch, setSearchText } = useView()
  const lists = useLists()
  const [steps, setSteps] = useState<Step[]>([])
  const [at, setAt] = useState(-1)
  // Until when what changes on the way back to a step is no step of its own, in case the step can't be reached again.
  const returning = useRef<number | null>(null)

  useEffect(() => {
    const list = listOf(section)
    const shown = isListed(section) ? lists[list] : null
    const place = placeNow(section)
    if (place === undefined) return
    // A list switching to another folder still holds the conversation open in the one before until it has loaded.
    const open = shown?.reading && !shown.stale ? (shown.openThread?.messages[0].id ?? null) : null
    const here: Step = { section, place, search: searched[list].search, open }
    const current = steps[at]
    if (current && keyOf(current) === keyOf(here)) return void (returning.current = null)
    if (returning.current !== null && Date.now() < returning.current) return
    returning.current = null
    const searchedAgain = current && current.section === here.section && current.search && here.search && current.open === here.open
    if (current && searchedAgain) return setSteps((all) => all.map((s, i) => (i === at ? here : s)))
    setSteps((all) => [...all.slice(0, at + 1), here])
    setAt(at + 1)
  })

  function goTo(index: number) {
    const step = steps[index]
    if (!step) return
    returning.current = Date.now() + RETURNING_MS
    setAt(index)
    const list = listOf(step.section)
    if (isListed(step.section)) {
      const where = listKey((step.place as View | undefined) ?? {}, step.search)
      const sameList = where === listKey(searched[list].view, searched[list].search)
      // A list gone to again opens the message once it has loaded; one already shown opens it at once.
      if (step.open && !sameList) lists[list].pendingOpen.current = { id: step.open, where }
      if (step.open && sameList) lists[list].selectMessage(step.open)
      lists[list].setReading(Boolean(step.open && sameList))
    }
    if (step.place !== undefined) placeAgain(step.section, step.place)
    showSection(step.section)
    setSearch(step.search)
    setSearchText(step.search || null)
  }

  const goBack = () => goTo(at - 1)
  const goAhead = () => goTo(at + 1)
  const going = useRef({ goBack, goAhead })
  going.current = { goBack, goAhead }
  useEffect(() => {
    const sideButton = (e: MouseEvent) => {
      if (e.button === 3) going.current.goBack()
      else if (e.button === 4) going.current.goAhead()
    }
    window.addEventListener('mouseup', sideButton)
    return () => window.removeEventListener('mouseup', sideButton)
  }, [])

  return { canGoBack: at > 0, canGoAhead: at < steps.length - 1, goBack, goAhead }
}
