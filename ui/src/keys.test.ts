import { describe, expect, it } from 'vitest'
import { asCommand, clashes, DEFAULT_KEYMAP, keymapOf, keyOf, lookup, refused, SHORTCUTS } from './keys'

const down = (key: string, init: Partial<KeyboardEvent> = {}) => keyOf({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init })

describe('a key pressed', () => {
  it('is its capital letter, with ⇧ when shifted', () => {
    expect(down('e')).toBe('E')
    expect(down('U', { shiftKey: true })).toBe('⇧U')
    // A capital is shifted, whatever the event says.
    expect(down('J')).toBe('⇧J')
  })

  it('has its modifiers in the Mac’s order', () => {
    expect(down('s', { metaKey: true, ctrlKey: true })).toBe('⌃⌘S')
    expect(down('u', { metaKey: true, altKey: true, code: 'KeyU' })).toBe('⌥⌘U')
    expect(down('Backspace', { metaKey: true })).toBe('⌘⌫')
    expect(down(' ', { shiftKey: true })).toBe('⇧Space')
  })

  it('is the character typed, its ⇧ in it, so # and ? are the same on any keyboard', () => {
    expect(down('#', { shiftKey: true })).toBe('#')
    expect(down('#')).toBe('#')
    expect(down('?', { shiftKey: true })).toBe('?')
  })

  it('is the character ⌥ types on keyboards that need it, such as [ on a German one', () => {
    expect(down('[', { altKey: true, code: 'Digit5' })).toBe('[')
    // ⌥ with a letter that starts an accent is the letter.
    expect(down('Dead', { altKey: true, code: 'KeyU' })).toBe('⌥U')
    expect(down('ø', { altKey: true, code: 'KeyO' })).toBe('⌥O')
  })

  it('is a digit with ⌘, and nothing for a modifier alone', () => {
    expect(down('1', { metaKey: true, code: 'Digit1' })).toBe('⌘1')
    expect(down('Shift', { shiftKey: true })).toBeNull()
    expect(down('Dead')).toBeNull()
  })
})

describe('the keymap', () => {
  it('has no two shortcuts on the same key in the same place by default', () => {
    for (const s of SHORTCUTS) for (const key of s.keys) expect([s.id, key, clashes(DEFAULT_KEYMAP, s.id, key)]).toEqual([s.id, key, []])
  })

  it('gives no shortcut a key it refuses', () => {
    expect(SHORTCUTS.flatMap((s) => s.keys).filter((key) => refused(key))).toEqual([])
  })

  it('finds the shortcut a key runs where it is pressed', () => {
    expect(lookup(DEFAULT_KEYMAP, 'O', 'list')).toBe('open')
    expect(lookup(DEFAULT_KEYMAP, 'O', 'reading')).toBe('open-all')
    expect(lookup(DEFAULT_KEYMAP, 'D', 'calendar')).toBe('calendar-day')
    expect(lookup(DEFAULT_KEYMAP, 'N', 'list')).toBeUndefined()
    expect(lookup(DEFAULT_KEYMAP, '↓', 'calendar')).toBe('calendar-next')
  })

  it('awaits the rest of a sequence', () => {
    expect(lookup(DEFAULT_KEYMAP, 'G', 'list')).toBe('sequence')
    expect(lookup(DEFAULT_KEYMAP, 'G I', 'calendar')).toBe('inbox')
  })

  it('takes the keys changed in place of the defaults', () => {
    const keymap = keymapOf({ done: ['Y'], delete: [] })
    expect(lookup(keymap, 'Y', 'list')).toBe('done')
    expect(lookup(keymap, 'E', 'list')).toBeUndefined()
    expect(lookup(keymap, '#', 'list')).toBeUndefined()
  })

  it('says which shortcuts a key would clash with, the start of a sequence among them', () => {
    expect(clashes(DEFAULT_KEYMAP, 'done', 'S')).toEqual(['star'])
    expect(clashes(DEFAULT_KEYMAP, 'star', 'G')).toEqual(expect.arrayContaining(['inbox', 'go-trash']))
    // The calendar's A and reply all's are never pressed in the same place.
    expect(clashes(DEFAULT_KEYMAP, 'reply-all', 'A')).toEqual([])
  })

  it('takes ⌃ for ⌘, as keyboards other than the Mac’s have it', () => {
    expect(asCommand('⌃K')).toBe('⌘K')
    expect(asCommand('⌃⇧P')).toBe('⇧⌘P')
    expect(asCommand('⌃⌘S')).toBeUndefined()
    expect(asCommand('K')).toBeUndefined()
  })

  it('refuses the keys that always do what they do, and the Mac’s', () => {
    expect(refused('Esc')).toBe('Esc always does what it does')
    expect(refused('⌘Q')).toBe('⌘Q is the Mac’s')
    expect(refused('⌘⌫')).toBeUndefined()
  })
})
