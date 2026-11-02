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

/** Shortcuts that act on conversations and must not auto-repeat while a key is held. */
const ONCE = new Set(['done', 'delete', 'spam', 'mute', 'snooze', 'move', 'label', 'unsubscribe', 'star', 'read', 'undo'])
// After the selection moves on its own (the selected conversation left the list), ONCE keys are ignored for this long.
const SETTLING = 600
const CONTROLS = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"]'

/** Window-wide key handling: maps key presses (and sequences like G I) to shortcuts for the current place. */
export function useKeyboard(scope: UseKeyboardScope) {
  const {
    sequence, calendarOpen, tasksOpen, openThread, keymap, besideList, composing, runShortcut, accounts, overlay,
    calendar, tasks, setOverlay, tasksView, cycleInbox, calendarView, personThread, people, inContacts, checked,
    setChecked, movedUnder
  } = scope
  // Layout effect, so the handler is replaced before paint and a key pressed as new mail appears acts on what is shown.
  useLayoutEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (composingKey(e)) return
      const pressed = keyOf(e)
      if (!pressed) return
      // The second key of a sequence (I after G) completes it, whatever it is.
      const key = sequence.current ? `${sequence.current} ${pressed}` : pressed
      sequence.current = null
      const place = calendarOpen ? 'calendar' : tasksOpen ? 'tasks' : openThread ? 'reading' : inContacts ? 'people' : 'list'
      const ctrl = asCommand(key)
      // With the list beside the conversation, the list's keys (X, ⇧J, ⌘A) also work, after the reading keys.
      const keyIn = (p: Place) => lookup(keymap, key, p) ?? (ctrl && lookup(keymap, ctrl, p))
      const found = keyIn(place) ?? (place === 'reading' && besideList ? keyIn('list') : undefined)
      const inField = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
      // With ⌘ or ⌃: the palette opens over anything, settings over anything but the composer, the sidebar toggles from a field too.
      if (found === 'palette' && (commanded(key) || !(composing || inField))) {
        e.preventDefault()
        runShortcut(found)
        return
      }
      // The composer and dialogs handle their own keys (also nothing to do before accounts exist).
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
      // ⌘S saves the typed search, even from its field.
      if (inField && !((found === 'sidebar' || found === 'save-search') && commanded(key))) return
      // A control focused by keyboard (not click) keeps the keys that press it or move on from it.
      const target = e.target as HTMLElement
      if (['Tab', '⇧Tab', '↵', 'Space'].includes(key) && target?.matches?.(':focus-visible') && target.closest(CONTROLS)) return
      // Where Dispatch has no use for Tab (an open conversation, a folder), it moves focus as usual.
      if (key === 'Tab' || key === '⇧Tab') {
        const handled = tasksOpen ? key === 'Tab' && tasksView.current?.act('task-step') : !openThread && !calendarOpen && cycleInbox(e.shiftKey ? -1 : 1)
        if (handled) e.preventDefault()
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
      // With the person panel open (⇧I), its keys take precedence.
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
