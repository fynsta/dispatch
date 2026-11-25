import { useLayoutEffect, useRef } from 'react'
import { commanded, lookup, type Place } from '../../../server/keys.ts'
import { asCommand, composingKey, inField, keyOf } from '../keys'
import { runsOnce } from './actions'
import { useData } from './data'
import { placesHere } from './sections'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'

const SETTLING = 600
const CONTROLS = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"]'

export function useKeyboard({ runShortcut, besideList, composing, cycleInbox, calendar, tasks, people }: UseKeyboardScope) {
  const { openThread, checked, setChecked, selectedLeftAt } = useList()
  const { keymap, accounts } = useData()
  const { overlay, setOverlay } = useScreen()
  const { section } = useView()
  const { calendarView } = calendar
  const { tasksView } = tasks
  const { personThread } = people
  const calendarOpen = section === 'calendar'
  const tasksOpen = section === 'tasks'
  const sequence = useRef<{ key: string; until: number } | null>(null)
  useLayoutEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (composingKey(e)) return
      const pressed = keyOf(e)
      if (!pressed) return
      const key = sequence.current && Date.now() < sequence.current.until ? `${sequence.current.key} ${pressed}` : pressed
      sequence.current = null
      const places = placesHere(section, Boolean(openThread), besideList)
      const [place] = places
      const ctrl = asCommand(key)
      const keyIn = (p: Place) => lookup(keymap, key, p) ?? (ctrl && lookup(keymap, ctrl, p))
      const found = places.map(keyIn).find((id) => id != null)
      const typing = inField(e.target)
      if (found === 'palette' && (commanded(key) || !(composing || typing))) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      if (composing || !accounts?.length) return
      if (found === 'settings' && commanded(key)) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      if (overlay || calendar.dialogs.open || tasks.dialogs.open) {
        if (e.key === 'Escape' || (found === 'shortcuts' && overlay?.name === 'shortcuts')) setOverlay(null)
        return
      }
      if (typing && !((found === 'sidebar' || found === 'save-search') && commanded(key))) return
      const target = e.target as HTMLElement
      if (['Tab', '⇧Tab', '↵', 'Space'].includes(key) && target?.matches?.(':focus-visible') && target.closest(CONTROLS)) return
      if (key === 'Tab' || key === '⇧Tab') {
        const handled = tasksOpen ? key === 'Tab' && tasksView.current?.act('task-step') : !openThread && !calendarOpen && cycleInbox(e.shiftKey ? -1 : 1)
        if (handled) e.preventDefault()
        return
      }
      if (found === 'sequence') {
        e.preventDefault()
        sequence.current = { key, until: Date.now() + 1500 }
        return
      }
      if (key.includes(' ')) {
        e.preventDefault()
        if (found) runShortcut(found)
        return
      }
      if (found && runsOnce(found) && (e.repeat || Date.now() - selectedLeftAt.current < SETTLING)) return e.preventDefault()
      if (calendarOpen) {
        if (key === 'Esc' ? calendarView.current?.act('calendar-close') || runShortcut('close-search') : found && runShortcut(found)) e.preventDefault()
        return
      }
      if (tasksOpen) {
        if (key === 'Esc' ? tasksView.current?.act('task-close') : found && runShortcut(found)) e.preventDefault()
        return
      }
      if (place === 'people') {
        if (key === 'Esc' ? people.actContacts('people-close') || runShortcut('back') : found && runShortcut(found)) e.preventDefault()
        return
      }
      if (personThread && people.personRow !== null && people.onPersonKey(found, key)) {
        e.preventDefault()
        return
      }
      if (personThread && people.personOver && key === 'Esc') {
        e.preventDefault()
        people.setPersonOver(false)
        return
      }
      if (key === 'Esc') {
        if (checked.size && !openThread) setChecked(new Set())
        else if (!runShortcut('back')) return
        e.preventDefault()
        return
      }
      if (found && runShortcut(found)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
}

type UseKeyboardScope = {
  runShortcut: (id: string) => boolean
  besideList: boolean
  composing: ReturnType<typeof useCompose>['composing']
  cycleInbox: (delta: number) => boolean
  calendar: Pick<ReturnType<typeof useCalendar>, 'dialogs' | 'calendarView'>
  tasks: Pick<ReturnType<typeof useTasks>, 'dialogs' | 'tasksView'>
  people: Pick<ReturnType<typeof usePeople>, 'actContacts' | 'personThread' | 'personRow' | 'onPersonKey' | 'personOver' | 'setPersonOver'>
}
