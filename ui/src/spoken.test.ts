import { describe, expect, it } from 'vitest'
import { commandEdit, commandOf, fitted, languageOf, namesIn } from './spoken'

describe('spoken commands', () => {
  it('are the words said alone, in English or German, whatever the engine made of their case and punctuation', () => {
    expect(commandOf('New paragraph.')).toBe('paragraph')
    expect(commandOf('neuer Absatz')).toBe('paragraph')
    expect(commandOf(' Neue Zeile! ')).toBe('line')
    expect(commandOf('Aufzählung.')).toBe('bullet')
    expect(commandOf('Delete that.')).toBe('delete')
    expect(commandOf('Lösch das.')).toBe('delete')
    expect(commandOf('Stop listening.')).toBe('stop')
    expect(commandOf('Diktat beenden.')).toBe('stop')
  })

  it('are written as words inside a sentence', () => {
    expect(commandOf('Start a new paragraph about the budget.')).toBeUndefined()
    expect(commandOf('The quote was too high.')).toBeUndefined()
  })

  it('end the line where they are said, taking the space after the last phrase', () => {
    expect(commandEdit('Hallo Anna, ', 'paragraph')).toEqual({ remove: 1, insert: '\n\n' })
    expect(commandEdit('Hallo Anna,\n', 'paragraph')).toEqual({ remove: 0, insert: '\n' })
    expect(commandEdit('Hallo Anna,\n\n', 'paragraph')).toEqual({ remove: 0, insert: '' })
    expect(commandEdit('One', 'line')).toEqual({ remove: 0, insert: '\n' })
    expect(commandEdit('To bring: ', 'bullet')).toEqual({ remove: 1, insert: '\n- ' })
    expect(commandEdit('', 'bullet')).toEqual({ remove: 0, insert: '- ' })
    expect(commandEdit('She wrote:\n', 'quote')).toEqual({ remove: 0, insert: '> ' })
  })
})

describe('a phrase where it goes', () => {
  it('has a space before it, unless it starts a line or starts with punctuation', () => {
    expect(fitted('Hallo Anna,', 'Donnerstag passt.')).toBe(' Donnerstag passt.')
    expect(fitted('Hallo Anna, ', 'Donnerstag passt.')).toBe('Donnerstag passt.')
    expect(fitted('Hallo\n', 'Donnerstag passt.')).toBe('Donnerstag passt.')
    expect(fitted('Thursday works', ', after four.')).toBe(', after four.')
    expect(fitted('', '  ')).toBe('')
  })

  it('starts a sentence with a capital, and leaves the middle of one as the engine gave it', () => {
    expect(fitted('', 'thursday works.')).toBe('Thursday works.')
    expect(fitted('That works. ', 'see you then.')).toBe('See you then.')
    expect(fitted('Thursday works', 'but only after four.')).toBe(' but only after four.')
    expect(fitted('Ich bringe', 'Folien mit.')).toBe(' Folien mit.')
  })
})

describe('the language of a text', () => {
  it('is told by its commonest words', () => {
    expect(languageOf('Hallo Anna, danke für die Folien. Ich komme am Donnerstag und bringe sie mit.')).toBe('de')
    expect(languageOf('Hi Anna, thanks for the slides. I will bring them on Thursday.')).toBe('en')
    expect(languageOf('Termin')).toBeUndefined()
  })
})

describe('the names to expect', () => {
  it('are the recipients’ names, without addresses alone', () => {
    expect(namesIn('Anna Weber <anna@example.org>, jonas@example.org', '"Café Rosa" <hi@rosa.de>; Anna Weber <a@b.c>')).toEqual(['Anna Weber', 'Café Rosa'])
  })
})
