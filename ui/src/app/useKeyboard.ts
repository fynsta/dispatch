import type * as React from 'react'
import { useLayoutEffect } from 'react'
import type { Account } from '../api'
import { commanded, lookup, type Keymap, type Place } from '../../../server/keys.ts'
import { asCommand, composingKey, keyOf } from '../keys'
import type { Overlay } from './shared'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { useMailList } from './useMailList'
import { usePeople } from './usePeople'
import { useTasks } from './useTasks'

/** What keys act on conversations with, which a held key doesn't repeat. */
const ONCE = new Set(['done', 'delete', 'spam', 'mute', 'snooze', 'move', 'label', 'unsubscribe', 'star', 'read', 'undo'])
// How long after the selection moved by itself, as the conversation selected left the list, those keys do nothing.
const SETTLING = 600
const CONTROLS = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"]'

/** The keys pressed in the window, each to its shortcut where it is pressed, and sequences such as G I. */
export function useKeyboard(scope: UseKeyboardScope) {
  const {
    sequence, calendarOpen, tasksOpen, openThread, keymap, besideList, composing, runShortcut, accounts, overlay,
    calendar, tasks, setOverlay, tasksView, cycleInbox, calendarView, personThread, people, inContacts, checked,
    setChecked, movedUnder
  } = scope
  // Swapped in as the screen changes rather than just after, so a key pressed as new mail shows acts on what is shown.
  useLayoutEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (composingKey(e)) return
      const pressed = keyOf(e)
      if (!pressed) return
      // The second key of a sequence, such as I after G, finishes it, whatever it is.
      const key = sequence.current ? `${sequence.current} ${pressed}` : pressed
      sequence.current = null
      const place = calendarOpen ? 'calendar' : tasksOpen ? 'tasks' : openThread ? 'reading' : inContacts ? 'people' : 'list'
      const ctrl = asCommand(key)
      // With the list beside the conversation, the list's keys (X, ⇧J, ⌘A) work too, after those of reading.
      const keyIn = (p: Place) => lookup(keymap, key, p) ?? (ctrl && lookup(keymap, ctrl, p))
      const found = keyIn(place) ?? (place === 'reading' && besideList ? keyIn('list') : undefined)
      const inField = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
      // With ⌘ or ⌃, the palette opens over anything, settings over anything but the composer, and the sidebar from a field too.
      if (found === 'palette' && (commanded(key) || !(composing || inField))) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      // The composer and dialogs handle their own keys.
      if (composing || !accounts?.length) return
      if (found === 'settings' && commanded(key)) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      if (overlay || calendar.dialogs.open || tasks.dialogs.open) {
        if (e.key === 'Escape') setOverlay(null)
        return
      }
      // ⌘S saves the search typed, from its field too.
      if (inField && !((found === 'sidebar' || found === 'save-search') && commanded(key))) return
      // A control the keyboard went to, rather than one clicked, takes the keys that press it or move on from it.
      const target = e.target as HTMLElement
      if (['Tab', '⇧Tab', '↵', 'Space'].includes(key) && target?.matches?.(':focus-visible') && target.closest(CONTROLS)) return
      // Where Tab does nothing of Dispatch's, as in an open conversation or a folder, it moves the focus as anywhere else.
      if (key === 'Tab' || key === '⇧Tab') {
        const took = tasksOpen ? key === 'Tab' && tasksView.current?.act('task-step') : !openThread && !calendarOpen && cycleInbox(e.shiftKey ? -1 : 1)
        if (took) e.preventDefault()
        return
      }
      if (found === 'sequence') {
        e.preventDefault()
        sequence.current = key
        setTimeout(() => sequence.current === key && (sequence.current = null), 1500)
        return
      }
      if (key.includes(' ')) {
        e.preventDefault()
        if (found) runShortcut(found)
        return
      }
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
      // In the person panel, after ⇧I, its keys come first.
      const typed = e.shiftKey && /^[a-z]$/.test(e.key) ? e.key.toUpperCase() : e.key
      if (personThread && people.personRow !== null && people.onPersonKey(typed)) {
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
      if (found && ONCE.has(found) && (e.repeat || Date.now() - movedUnder.current < SETTLING)) return e.preventDefault()
      if (found && runShortcut(found)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
}

export type UseKeyboardScope = {
  sequence: React.RefObject<string | null>
  calendarOpen: ReturnType<typeof useCalendar>['calendarOpen']
  tasksOpen: ReturnType<typeof useTasks>['tasksOpen']
  openThread: ReturnType<typeof useMailList>['openThread']
  keymap: Keymap
  besideList: boolean
  composing: ReturnType<typeof useCompose>['composing']
  runShortcut: (id: string) => boolean
  accounts: Account[] | null
  overlay: Overlay
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  tasksView: ReturnType<typeof useTasks>['tasksView']
  cycleInbox: (delta: number) => boolean
  calendarView: ReturnType<typeof useCalendar>['calendarView']
  personThread: ReturnType<typeof usePeople>['personThread']
  people: ReturnType<typeof usePeople>
  inContacts: boolean
  checked: ReturnType<typeof useMailList>['checked']
  setChecked: ReturnType<typeof useMailList>['setChecked']
  movedUnder: ReturnType<typeof useMailList>['movedUnder']
}
