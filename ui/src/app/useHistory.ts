import { useEffect, useRef, useState } from 'react'
import { listOf } from './sections'
import { placeAgain, placeHome, placeNow } from './places'
import { useLists } from './listing'
import { listKey, useView } from './view'
import type { View } from '../mail/view'
import type { SectionId } from '../../../server/sections.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

type Step = { section: SectionId; place: unknown; search: string; open: string | null; from?: SectionId; to?: SectionId }
type Trail = { steps: Step[]; at: number }
type Trails = Partial<Record<SectionId, Trail>>

const keyOf = ({ section, place, search, open }: Step) => JSON.stringify({ section, place, search, open })
const RETURNING_MS = SECOND_MS
const NO_TRAIL: Trail = { steps: [], at: -1 }
const isListed = (section: SectionId) => listOf(section) === section

function marked(trails: Trails, section: SectionId, mark: Partial<Step>): Trails {
  const trail = trails[section]
  if (!trail) return trails
  return { ...trails, [section]: { ...trail, steps: trail.steps.map((s, i) => (i === trail.at ? { ...s, ...mark } : s)) } }
}

export function useHistory(homes: Partial<Record<SectionId, () => void>>) {
  const { section, showSection, lists: searched, setSearch, setSearchText } = useView()
  const lists = useLists()
  const [trails, setTrails] = useState<Trails>({})
  const returning = useRef<number | null>(null)
  const switching = useRef<SectionId | null>(null)
  const seen = useRef<SectionId | null>(null)
  const trail = trails[section] ?? NO_TRAIL
  const current = trail.steps[trail.at]

  useEffect(() => {
    const list = listOf(section)
    const shown = isListed(section) ? lists[list] : null
    const place = placeNow(section)
    if (place === undefined) return
    const came = seen.current
    seen.current = section
    const switched = switching.current === section
    if (switched) switching.current = null
    const followed = came && came !== section && !switched ? came : undefined
    const open = shown?.reading && !shown.stale ? (shown.openThread?.messages[0].id ?? null) : null
    const here: Step = { section, place, search: searched[list].search, open }
    const navigating = returning.current !== null && Date.now() < returning.current
    if (current && keyOf(current) === keyOf(here)) {
      returning.current = null
      if (followed && !navigating) setTrails((all) => marked(marked(all, section, { from: followed }), followed, { to: section }))
      return
    }
    if (navigating) return
    returning.current = null
    const searchedAgain = !followed && current?.search && here.search && current.open === here.open
    if (searchedAgain) return setTrails((all) => marked(all, section, here))
    const next = { steps: [...trail.steps.slice(0, trail.at + 1), { ...here, from: followed }], at: trail.at + 1 }
    setTrails((all) => (followed ? marked({ ...all, [section]: next }, followed, { to: section }) : { ...all, [section]: next }))
  })

  function goTo(section: SectionId, index: number) {
    const step = trails[section]?.steps[index]
    if (!step) return
    returning.current = Date.now() + RETURNING_MS
    setTrails((all) => ({ ...all, [section]: { ...all[section]!, at: index } }))
    show(step)
  }

  function show(step: Step) {
    const list = listOf(step.section)
    if (isListed(step.section)) {
      const where = listKey((step.place as View | undefined) ?? {}, step.search)
      const sameList = where === listKey(searched[list].view, searched[list].search)
      if (step.open && !sameList) lists[list].pendingOpen.current = { id: step.open, where }
      if (step.open && sameList) lists[list].selectMessage(step.open)
      lists[list].setReading(Boolean(step.open && sameList))
    }
    if (step.place !== undefined) placeAgain(step.section, step.place)
    showSection(step.section)
    setSearch(step.search)
    setSearchText(step.search || null)
  }

  const crossTo = (other?: SectionId) => other && goTo(other, trails[other]?.at ?? -1)
  const atEnd = trail.at === trail.steps.length - 1
  const goBack = () => (current?.from ? crossTo(current.from) : goTo(section, trail.at - 1))
  const goAhead = () => (atEnd ? crossTo(current?.to) : goTo(section, trail.at + 1))

  function goHome(home: SectionId) {
    show({ section: home, place: placeHome(home), search: '', open: null })
    homes[home]?.()
  }

  function openSection(id: SectionId) {
    if (id === section) return goHome(id)
    switching.current = id
    showSection(id)
  }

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

  return { canGoBack: Boolean(current?.from) || trail.at > 0, canGoAhead: !atEnd || Boolean(current?.to), goBack, goAhead, openSection }
}
