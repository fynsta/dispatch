import { createContext, useContext } from 'react'
import { keymap, type Keymap } from '../../server/keys.js'
import { t } from './i18n'
import { mac, system } from './platform'

/**
 * The window's keyboard: the key a keydown is, and keys as they show. Which shortcuts there are and their keys is
 * server/keys.js's, which the menu bar's are too. `shown` writes a key as the system says it, Ctrl+K for ⌘K.
 */

/**
 * Taken by the system or by Dispatch for good: Esc goes back or closes, Tab goes through the inboxes, ⌘+, ⌘− and ⌘0 zoom
 * (in desktop/menu.js's View menu), and the rest are the system's.
 */
const ZOOM = ['⌘+', '⌘=', '⌘-', '⌘0']
const RESERVED = new Set(['Esc', '↵', '↑', '↓', 'Tab', '⇧Tab', ...ZOOM, '⌘Q', '⌘W', '⌘H', '⌥⌘H', '⌘M', '⌘C', '⌘V', '⌘X', '⌘Tab', '⌘`', '⌘Space', ...(mac ? [] : ['⌥F4', '⇧⌘Tab'])])

/** Why a key cannot be a shortcut, or undefined if it can. In a sequence, any of its keys may be the one. */
export function refused(key: string): string | undefined {
  const first = key.split(' ').find((k) => RESERVED.has(k))
  if (!first) return
  const vars = { key: shown(first) }
  if (first === 'Esc' || first === '↵' || first === '↑' || first === '↓' || first === 'Tab' || first === '⇧Tab' || ZOOM.includes(first)) return t('{key} always does what it does', vars)
  return mac ? t('{key} is the Mac’s', vars) : t('{key} is the system’s', vars)
}

/** Every shortcut's keys on this system: the defaults, and the changes in `changed`. */
/**
 * Whether a key is an input method's as it composes, for Japanese or Chinese: ↵ takes the candidate, ↑ and ↓ choose
 * one, Esc drops it, and none of them is the field's. Chromium marks them isComposing, and keyCode 229 whatever the key.
 */
export const composingKey = (e: KeyboardEvent | { nativeEvent: KeyboardEvent; keyCode: number }) => ('nativeEvent' in e ? e.nativeEvent : e).isComposing || e.keyCode === 229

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
 * The key a keydown is, written as a shortcut's are, or null for a modifier alone or a dead key. A letter is its capital,
 * with ⇧ when it was shifted; another character is what was typed, its ⇧ in it, so # is # on any keyboard. ⌥ with a
 * character keyboards type with it, such as [ on a German one, is that character; with a letter, the letter. Off the
 * Mac, Ctrl is ⌘ and the Windows or Super key ⌃, and AltGr, which Windows reports as Ctrl and Alt, types as ⌥ does.
 */
export function keyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>, onMac = mac): string | null {
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')
  const digit = /^Digit(\d)$/.exec(e.code ?? '')
  // ⌥ with some letters starts an accent on a Mac, ⌥U ¨ for one, which the key then reports as Dead.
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
    // A capital is ⇧'s, unless Caps Lock made it: that sends 'J' with ⇧ up for the J key, and J is still J.
    shift ||= e.key !== e.key.toLowerCase() && !(e.getModifierState?.('CapsLock') ?? false)
  } else if (/^F\d+$/.test(e.key)) key = e.key
  else if (alt && /^[\x21-\x7e]$/.test(e.key) && !/^[a-z\d]$/i.test(e.key)) {
    key = e.key
    alt = shift = false
    if (!onMac) command = false
  } else if (alt && letter) key = letter[1]
  else if ((alt || e.metaKey || e.ctrlKey) && digit) key = digit[1]
  // A letter of another script, such as Cyrillic, is the Latin letter its key has.
  else if (letter && /^\p{L}$/u.test(e.key)) key = letter[1]
  else if (e.key.length === 1) {
    key = e.key
    shift = false
  } else return null
  return `${control ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${command ? '⌘' : ''}${key}`
}

const WORDS: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete' }

/**
 * Keys written as this system says them, in a hint or in words such as "⌘K → New folder": on a Mac as they are, else
 * with Ctrl, Alt, Shift and the Windows or Super key before the key, "Ctrl+Shift+S" for "⇧⌘S".
 */
export function shown(text: string, on = system): string {
  if (on === 'mac') return text
  return text.replace(/([⌃⌥⇧⌘]+)(Space|Tab|PageUp|PageDown|Home|End|Esc|F\d+|.)/gu, (_, mods: string, key: string) =>
    [mods.includes('⌘') && 'Ctrl', mods.includes('⌃') && (on === 'windows' ? 'Win' : 'Super'), mods.includes('⌥') && 'Alt', mods.includes('⇧') && 'Shift', WORDS[key] ?? key]
      .filter(Boolean)
      .join('+'),
  )
}

const ARIA: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', Esc: 'Escape', '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight' }

/**
 * A key as aria-keyshortcuts has it, "Shift+U" for ⇧U and "Meta+Backspace" for ⌘⌫ (Control+Backspace off the Mac, where
 * Ctrl is ⌘). A sequence such as G I can't be said that way, so it gives undefined.
 */
export function ariaKey(key: string, onMac = mac): string | undefined {
  const m = /^([⌃⌥⇧⌘]*)(.+)$/u.exec(key)
  if (!m || key.includes(' ')) return
  const [, mods, name] = m
  const command = onMac ? 'Meta' : 'Control'
  const control = onMac ? 'Control' : 'Meta'
  return [mods.includes('⌃') && control, mods.includes('⌥') && 'Alt', mods.includes('⇧') && 'Shift', mods.includes('⌘') && command, ARIA[name] ?? name].filter(Boolean).join('+')
}

/**
 * ⌃ in place of ⌘, as keyboards other than the Mac's have it: ⌃K for ⌘K, or undefined for a key without ⌃ alone. Never on
 * a Mac, where ⌃ has the text fields' own keys (⌃K kills a line, ⌃N and ⌃P go down and up).
 */
export function asCommand(key: string, onMac = mac): string | undefined {
  if (onMac) return
  const m =/^⌃(⌥?⇧?)([^⌘].*)$/.exec(key)
  return m && !key.includes(' ') ? `${m[1]}⌘${m[2]}` : undefined
}

/** The keymap Dispatch runs with, for the hints beside buttons and in the palette. */
export const Keys = createContext<Keymap>(DEFAULT_KEYMAP)
/** A shortcut's first key, as a hint shows it, or undefined when it has none. */
export const useKey = () => {
  const keymap = useContext(Keys)
  return (id: string): string | undefined => {
    const key = keymap[id]?.[0]
    return key && shown(key)
  }
}

/** A button's title with its key, which the tooltip shows apart: "Done  E", or just "Done" with none. */
export const titled = (label: string, key: string | undefined) => (key ? `${label}  ${key}` : label)
/** The key in a title `titled` made, or undefined when it has none. */
export const untitled = (title: string): string | undefined => title.split(/\s{2,}/)[1]
