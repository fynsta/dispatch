import { createContext, useContext, useLayoutEffect } from 'react'
import { byId, holdsTwo, keymap, mayBeGlobal, spelledKey, type Keymap } from '../../server/keys.ts'
import { hasWords } from '../../server/text/fold.ts'
import { t } from './i18n'
import { mac, system } from './platform'

export const labelOf = (id: string) => t(byId.get(id)!.label)

const ZOOMS: Record<string, -1 | 0 | 1> = { '⌘+': 1, '⌘=': 1, '⌘-': -1, '⌘0': 0 }
const ZOOM = Object.keys(ZOOMS)
export const zoomOf = (e: KeyboardEvent): -1 | 0 | 1 | undefined => ZOOMS[keyOf(e) ?? '']
const RESERVED = new Set(['Esc', '↵', '↑', '↓', 'Tab', '⇧Tab', ...ZOOM, '⌘Q', '⌘W', '⌘H', '⌥⌘H', '⌘M', '⌘C', '⌘V', '⌘X', '⌘Tab', '⌘`', '⌘Space', ...(mac ? [] : ['⌥F4', '⇧⌘Tab'])])

export function refused(key: string): string | undefined {
  const first = key.split(' ').find((k) => RESERVED.has(k))
  if (!first) return
  const vars = { key: shown(first) }
  if (first === 'Esc' || first === '↵' || first === '↑' || first === '↓' || first === 'Tab' || first === '⇧Tab' || ZOOM.includes(first)) return t('{key} always does what it does', vars)
  return mac ? t('{key} is the Mac’s', vars) : t('{key} is the system’s', vars)
}

export function refusedGlobally(key: string): string | undefined {
  const why = refused(key)
  if (why || mayBeGlobal(key)) return why
  const vars = { key: spokenKey(key), command: shown('⌘'), control: shown('⌃'), option: shown('⌥') }
  return holdsTwo(key) ? t('{key} can’t work from any app', vars) : t('{key} needs two of {command}, {control} and {option} to work from any app', vars)
}

// Chromium sets isComposing, and keyCode 229 whatever the key.
export const composingKey =(e: KeyboardEvent | { nativeEvent: KeyboardEvent; keyCode: number }) => ('nativeEvent' in e ? e.nativeEvent : e).isComposing || e.keyCode === 229

// ProseMirror reads keys while composing itself, so rich text gets them still.
export const holdComposingKeys = (target: Window) =>
  target.addEventListener('keydown', (e) => composingKey(e) && !(e.target as HTMLElement).isContentEditable && e.stopPropagation(), { capture: true })

export const inField = (target: EventTarget | null) =>
  Boolean((target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))

export const commandHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (mac ? e.metaKey : e.ctrlKey)

export const keymapOf =(changed: Keymap = {}): Keymap => keymap(changed, mac)
export const DEFAULT_KEYMAP = keymapOf()

const NAMES: Record<string, string> = {
  ' ': 'Space',
  Enter: '↵',
  Escape: 'Esc',
  Backspace: '⌫',
  Delete: '⌦',
  Tab: 'Tab',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
}

export function keyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>, onMac = mac): string | null {
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')
  const digit = /^Digit(\d)$/.exec(e.code ?? '')
  // On a Mac, ⌥ with some letters starts an accent (⌥U gives ¨), and the key is then reported as Dead.
  if (!e.key || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Unidentified'].includes(e.key) || (e.key === 'Dead' && !(e.altKey && letter))) return null
  let key: string
  let shift = e.shiftKey
  let alt = e.altKey
  let command = onMac ? e.metaKey : e.ctrlKey
  const control = onMac ? e.ctrlKey : e.metaKey
  if (NAMES[e.key]) key = NAMES[e.key]
  else if (e.key === 'Dead') key = letter![1]
  else if (/^[a-z]$/i.test(e.key)) {
    key = e.key.toUpperCase()
    // Caps Lock sends 'J' with ⇧ up, and that is still plain J.
    shift ||= e.key !==e.key.toLowerCase() && !(e.getModifierState?.('CapsLock') ?? false)
  } else if (/^F\d+$/.test(e.key)) key = e.key
  else if (alt && /^[\x21-\x7e]$/.test(e.key) && !/^[a-z\d]$/i.test(e.key)) {
    key = e.key
    alt = shift = false
    if (!onMac) command = false
  } else if (alt && letter) key = letter[1]
  else if ((alt || e.metaKey || e.ctrlKey) && digit) key = digit[1]
  else if (letter && /^\p{L}$/u.test(e.key)) key = letter[1]
  else if (e.key.length === 1) {
    key = e.key
    shift = false
  } else return null
  return `${control ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${command ? '⌘' : ''}${key}`
}

export function composerKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'getModifierState'>) {
  const command = e.metaKey || e.ctrlKey
  return keyOf({ key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: mac && command, ctrlKey: !mac && command, getModifierState: (k) => e.getModifierState(k) })
}

export function shown(text: string, on = system): string {
  if (on === 'mac') return text
  const modifiers = { '⌘': 'Ctrl', '⌃': on === 'windows' ? 'Win' : 'Super', '⌥': 'Alt', '⇧': 'Shift' }
  return text.replace(/[⌃⌥⇧⌘]+(?:Space|Tab|PageUp|PageDown|Home|End|Esc|F\d+|.|$)/gu, (written) => spelledKey(written, modifiers))
}

export const spokenKey = (key: string) => {
  const [first, second] = shown(key).split(' ')
  return second ? t('{first} then {second}', { first, second }) : first
}

export function findsShortcut(query: string, text: string, keys: string[]) {
  const typed = query.trim().toLowerCase()
  return hasWords(text, typed) || keys.some((key) => key.toLowerCase() === typed || spokenKey(key).toLowerCase() === typed)
}


export function ariaKey(key: string, onMac = mac): string | undefined {
  if (/^[⌃⌥⇧⌘]*$/u.test(key) || key.includes(' ')) return
  const modifiers = { '⌃': onMac ? 'Control' : 'Meta', '⌥': 'Alt', '⇧': 'Shift', '⌘': onMac ? 'Meta' : 'Control' }
  return spelledKey(key, modifiers, { Esc: 'Escape', '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight' })
}

export function asCommand(key: string, onMac = mac): string | undefined {
  if (onMac) return
  const m =/^⌃(⌥?⇧?)([^⌘].*)$/.exec(key)
  return m && !key.includes(' ') ? `${m[1]}⌘${m[2]}` : undefined
}

// React runs passive effects after it commits, so a key pressed in between would reach the handler of the render before.
export function useWindowKeydown(onKeyDown: (e: KeyboardEvent) => void) {
  useLayoutEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
}

export const Keys = createContext<Keymap>(DEFAULT_KEYMAP)
export const useKey = () => {
  const keymap = useContext(Keys)
  return (id: string): string | undefined => {
    const key = keymap[id]?.[0]
    return key && shown(key)
  }
}

export const titled = (label: string, key: string | undefined) => (key ? `${label}  ${key}` : label)
export const untitled = (title: string) => title.split(/\s{2,}/) as [string, string | undefined]
