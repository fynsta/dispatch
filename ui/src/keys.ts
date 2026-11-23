import { createContext, useContext } from 'react'
import { keymap, partsOf, type Keymap } from '../../server/keys.ts'
import { hasWords } from '../../server/text/fold.ts'
import { t } from './i18n'
import { mac, system } from './platform'

/**
 * The window's keyboard: turns a keydown into a key name and formats keys for display. The shortcut list and default
 * keys live in server/keys.ts, shared with the menu bar. `shown` writes a key the way the system does (Ctrl+K for ⌘K).
 */

/**
 * Keys that can't be shortcuts. Esc goes back or closes, Tab goes through the inboxes, ⌘+, ⌘− and ⌘0 zoom (in the View
 * menu, desktop/menu.ts), and the rest belong to the system.
 */
const ZOOM = ['⌘+', '⌘=', '⌘-', '⌘0']
const RESERVED = new Set(['Esc', '↵', '↑', '↓', 'Tab', '⇧Tab', ...ZOOM, '⌘Q', '⌘W', '⌘H', '⌥⌘H', '⌘M', '⌘C', '⌘V', '⌘X', '⌘Tab', '⌘`', '⌘Space', ...(mac ? [] : ['⌥F4', '⇧⌘Tab'])])

/** Why a key cannot be a shortcut, or undefined if it can. For a sequence, any of its keys may be the reserved one. */
export function refused(key: string): string | undefined {
  const first = key.split(' ').find((k) => RESERVED.has(k))
  if (!first) return
  const vars = { key: shown(first) }
  if (first === 'Esc' || first === '↵' || first === '↑' || first === '↓' || first === 'Tab' || first === '⇧Tab' || ZOOM.includes(first)) return t('{key} always does what it does', vars)
  return mac ? t('{key} is the Mac’s', vars) : t('{key} is the system’s', vars)
}

/**
 * Whether a key belongs to an input method that is composing (Japanese, Chinese): ↵ accepts the candidate, ↑/↓ choose
 * one, Esc drops it, and the field must not act on them. Chromium sets isComposing, and keyCode 229 whatever the key.
 */
export const composingKey = (e: KeyboardEvent | { nativeEvent: KeyboardEvent; keyCode: number }) => ('nativeEvent' in e ? e.nativeEvent : e).isComposing || e.keyCode === 229

/** Whether `target` is in a field the user types into, where keys are text rather than shortcuts. Works across frames. */
export const inField = (target: EventTarget | null) =>
  Boolean((target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))

/** Whether a click is a ⌘-click: Ctrl off the Mac, and never ⌃ on it, where ⌃-click is a right-click. */
export const commandHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (mac ? e.metaKey : e.ctrlKey)

/** Every shortcut's keys on this system: the defaults plus the changes in `changed`. */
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

/**
 * The shortcut key name for a keydown, or null for a lone modifier or dead key. A letter is its capital, with ⇧ when
 * shifted; another character is the character typed (⇧ included in it), so # is # on any keyboard. ⌥ plus a character
 * that keyboards type with ⌥ (such as [ on a German one) yields that character; ⌥ plus a letter yields the letter. Off
 * the Mac, Ctrl is ⌘ and the Windows or Super key is ⌃, and AltGr (reported by Windows as Ctrl and Alt) counts as ⌥.
 */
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
    // A capital means ⇧ unless Caps Lock made it: Caps Lock sends 'J' with ⇧ up, and that is still plain J.
    shift ||= e.key !== e.key.toLowerCase() && !(e.getModifierState?.('CapsLock') ?? false)
  } else if (/^F\d+$/.test(e.key)) key = e.key
  else if (alt && /^[\x21-\x7e]$/.test(e.key) && !/^[a-z\d]$/i.test(e.key)) {
    key = e.key
    alt = shift = false
    if (!onMac) command = false
  } else if (alt && letter) key = letter[1]
  else if ((alt || e.metaKey || e.ctrlKey) && digit) key = digit[1]
  // A letter of another script (Cyrillic, say) maps to the Latin letter on the same physical key.
  else if (letter && /^\p{L}$/u.test(e.key)) key = letter[1]
  else if (e.key.length === 1) {
    key = e.key
    shift = false
  } else return null
  return `${control ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${command ? '⌘' : ''}${key}`
}

/** A keydown as the composer's fixed keys (`COMPOSING`) write it, taking Ctrl for ⌘ on a Mac too. */
export function composerKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'getModifierState'>) {
  const command = e.metaKey || e.ctrlKey
  return keyOf({ key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: mac && command, ctrlKey: !mac && command, getModifierState: (k) => e.getModifierState(k) })
}

const WORDS: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete' }

/**
 * Rewrites keys in `text` (a hint, or words such as "⌘K → New folder") for this system: unchanged on a Mac, else spelled
 * out with Ctrl, Alt, Shift and Win/Super before the key, "Ctrl+Shift+S" for "⇧⌘S".
 */
export function shown(text: string, on = system): string {
  if (on === 'mac') return text
  return text.replace(/[⌃⌥⇧⌘]+(?:Space|Tab|PageUp|PageDown|Home|End|Esc|F\d+|.)/gu, (written) => {
    const { command, control, alt, shift, key } = partsOf(written)
    return [command && 'Ctrl', control && (on === 'windows' ? 'Win' : 'Super'), alt && 'Alt', shift && 'Shift', WORDS[key] ?? key].filter(Boolean).join('+')
  })
}

/** Spoken form of a key sequence: "G I" becomes "G then I", with modifiers named as the system names them. */
export const spokenKey = (key: string) => {
  const [first, second] = shown(key).split(' ')
  return second ? t('{first} then {second}', { first, second }) : first
}

/** Whether `query` finds a shortcut: every word of it in `text`, what the shortcut does as shown, or one of its `keys` typed as written or as said. */
export function findsShortcut(query: string, text: string, keys: string[]) {
  const typed = query.trim().toLowerCase()
  return hasWords(text, typed) || keys.some((key) => key.toLowerCase() === typed || spokenKey(key).toLowerCase() === typed)
}

const ARIA: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', Esc: 'Escape', '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight' }

/**
 * A key in aria-keyshortcuts format: "Shift+U" for ⇧U, "Meta+Backspace" for ⌘⌫ (Control+Backspace off the Mac, where
 * Ctrl is ⌘). Returns undefined for a sequence such as G I, which that format can't express.
 */
export function ariaKey(key: string, onMac = mac): string | undefined {
  const { control, alt, shift, command, key: name } = partsOf(key)
  if (!name || key.includes(' ')) return
  return [control && (onMac ? 'Control' : 'Meta'), alt && 'Alt', shift && 'Shift', command && (onMac ? 'Meta' : 'Control'), ARIA[name] ?? name].filter(Boolean).join('+')
}

/**
 * The ⌘ form of a ⌃ key for non-Mac keyboards (⌃K becomes ⌘K); undefined for a key that doesn't have ⌃ alone. Never
 * on a Mac, where ⌃ keeps the text fields' own keys (⌃K kills a line, ⌃N and ⌃P move down and up).
 */
export function asCommand(key: string, onMac = mac): string | undefined {
  if (onMac) return
  const m =/^⌃(⌥?⇧?)([^⌘].*)$/.exec(key)
  return m && !key.includes(' ') ? `${m[1]}⌘${m[2]}` : undefined
}

/** The keymap in use, for the hints beside buttons and in the palette. */
export const Keys = createContext<Keymap>(DEFAULT_KEYMAP)
/** Returns a function giving a shortcut's first key formatted as a hint, or undefined when it has none. */
export const useKey = () => {
  const keymap = useContext(Keys)
  return (id: string): string | undefined => {
    const key = keymap[id]?.[0]
    return key && shown(key)
  }
}

/** A button title with its key after two spaces, which the tooltip styles apart: "Done  E", or just "Done". */
export const titled = (label: string, key: string | undefined) => (key ? `${label}  ${key}` : label)
/** The key part of a title made by `titled`, or undefined when there is none. */
export const untitled = (title: string): string | undefined => title.split(/\s{2,}/)[1]
