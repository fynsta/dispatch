import { describe, expect, it } from 'vitest'
import { plain, rank, type Fields } from './meaning'

const names = (items: Fields[], query: string) => rank(items, query, (f) => f).map((f) => f.item.name)

const COMMANDS: Fields[] = [
  { name: 'Export Inbox as mbox', group: 'Folders' },
  { name: 'Save as .eml', group: 'Actions', also: 'export download file' },
  { name: 'Save as PDF', group: 'Actions' },
  { name: 'Print', group: 'Actions', also: 'paper printer pdf' },
  { name: 'Delete folder', group: 'Folders' },
  { name: 'Snooze', group: 'Actions' },
  { name: 'Unsubscribe', group: 'Actions' },
  { name: 'Move to folder', group: 'Actions' },
  { name: 'Move folder', group: 'Folders' },
  { name: 'Settings', group: 'Settings' },
]

describe('rank', () => {
  it('finds by a word of the name, its start, or the group', () => {
    expect(names(COMMANDS, 'snoo')).toEqual(['Snooze'])
    expect(names(COMMANDS, 'eml')).toEqual(['Save as .eml'])
    expect(names(COMMANDS, 'folders delete')).toEqual(['Delete folder'])
  })

  it('finds what is meant: a word of the same group, or one the command is looked for by', () => {
    expect(names(COMMANDS, 'export')).toEqual(['Export Inbox as mbox', 'Save as .eml', 'Save as PDF'])
    expect(names(COMMANDS, 'trash')).toEqual(['Delete folder'])
    expect(names(COMMANDS, 'preferences')).toEqual(['Settings'])
    expect(names(COMMANDS, 'paper')).toEqual(['Print'])
  })

  it('finds a meaning from the start of a word of three letters or more', () => {
    expect(names(COMMANDS, 'expo')).toContain('Save as PDF')
    expect(names(COMMANDS, 'ex')).not.toContain('Save as PDF')
  })

  it('says the hidden word it found a command by', () => {
    const found = rank(COMMANDS, 'download', (f) => f)
    expect(found.find((f) => f.item.name === 'Save as .eml')?.via).toBe('download')
    expect(found.find((f) => f.item.name === 'Save as PDF')?.via).toBeUndefined()
  })

  it('finds a word in English or German alike', () => {
    const german = [{ name: 'Als .eml speichern', group: 'Aktionen' }, { name: 'Ordner löschen', group: 'Ordner' }]
    expect(names(german, 'export')).toEqual(['Als .eml speichern'])
    expect(names(german, 'delete')).toEqual(['Ordner löschen'])
    expect(names(german, 'loschen')).toEqual(['Ordner löschen'])
    expect(names(COMMANDS, 'speichern')).toEqual(['Export Inbox as mbox', 'Save as .eml', 'Save as PDF'])
  })

  it('forgives one letter wrong, missing, extra or swapped in a word of five letters or more', () => {
    expect(names(COMMANDS, 'snoze')).toEqual(['Snooze'])
    expect(names(COMMANDS, 'unsubscibe')).toEqual(['Unsubscribe'])
    expect(names(COMMANDS, 'exprot')).toContain('Export Inbox as mbox')
    expect(names(COMMANDS, 'settigns')).toEqual(['Settings'])
    expect(names(COMMANDS, 'unsybs')).toEqual(['Unsubscribe'])
    expect(names(COMMANDS, 'snze')).toEqual([])
    expect(names(COMMANDS, 'snoozzze')).toEqual([])
  })

  it('needs every word to fit', () => {
    expect(names(COMMANDS, 'save pdf')).toEqual(['Save as PDF'])
    expect(names(COMMANDS, 'save zzzz')).toEqual([])
  })

  it('ranks the name starting with what is typed, then a word of the name, then a meaning, then a near spelling', () => {
    expect(names(COMMANDS, 'move folder')).toEqual(['Move folder', 'Move to folder'])
    const items = [{ name: 'Snooze until later' }, { name: 'Remind me' }, { name: 'Later today' }]
    expect(names(items, 'later')).toEqual(['Later today', 'Snooze until later', 'Remind me'])
    expect(names([{ name: 'Lator' }, { name: 'Snooze' }], 'later')).toEqual(['Snooze', 'Lator'])
  })

  it('puts what the name says in other words before what the command is also looked for by', () => {
    const items: Fields[] = [
      { name: 'Search', group: 'Actions', also: 'find look filter' },
      { name: 'Appearance', group: 'Settings', also: 'theme font size' },
    ]
    expect(names(items, 'dark')).toEqual(['Appearance', 'Search'])
    expect(names(items, 'theme')).toEqual(['Appearance', 'Search'])
    expect(names(items, 'look')).toEqual(['Search', 'Appearance'])
    expect(names(items, 'dunkel')).toEqual(['Appearance', 'Search'])
  })

  it('puts a name that is what is typed before a longer one that starts with it', () => {
    const items = [{ name: 'Einstellungen fürs Diktieren' }, { name: 'Einstellungen' }, { name: 'Einstellungen im Detail' }]
    expect(names(items, 'einstellungen')).toEqual(['Einstellungen', 'Einstellungen fürs Diktieren', 'Einstellungen im Detail'])
  })

  it('does not take a word that means something for a hidden word with a letter wrong', () => {
    const items: Fields[] = [{ name: 'Folder color', group: 'Settings', also: 'paint' }, { name: 'Print', also: 'paper' }]
    expect(names(items.slice(0, 1), 'print')).toEqual([])
    expect(names(items, 'print')).toEqual(['Print'])
    expect(names(items.slice(0, 1), 'paynt')).toEqual(['Folder color'])
  })

  it('keeps everything, in its order, for nothing typed', () => {
    expect(names(COMMANDS, '  ')).toEqual(COMMANDS.map((c) => c.name))
  })

  it('compares in lower case without accents', () => {
    expect(plain('Löschen Straße')).toBe('loschen strasse')
    expect(plain('Ærø Łódź')).toBe('aero lodz')
  })
})
