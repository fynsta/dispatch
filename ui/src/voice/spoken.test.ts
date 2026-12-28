import { describe, expect, it } from 'vitest'
import { commandEdit, commandOf, fitted, languageOf, namesIn, namesInQuote, withNames } from './spoken'
import { textOfHtml } from '../html'

describe('spoken commands', () => {
  it('are the words said alone', () => {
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

  it('end the line where they are said', () => {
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
  it('has a space before it unless it starts a line', () => {
    expect(fitted('Hallo Anna,', 'Donnerstag passt.')).toBe(' Donnerstag passt.')
    expect(fitted('Hallo Anna, ', 'Donnerstag passt.')).toBe('Donnerstag passt.')
    expect(fitted('Hallo\n', 'Donnerstag passt.')).toBe('Donnerstag passt.')
    expect(fitted('Thursday works', ', after four.')).toBe(', after four.')
    expect(fitted('', '  ')).toBe('')
  })

  it('starts a sentence with a capital', () => {
    expect(fitted('', 'thursday works.')).toBe('Thursday works.')
    expect(fitted('That works. ', 'see you then.')).toBe('See you then.')
    expect(fitted('Thursday works', 'but only after four.')).toBe(' but only after four.')
    expect(fitted('Ich bringe', 'Folien mit.')).toBe(' Folien mit.')
  })
})

describe('the language of a text', () => {
  it('is the one dictation hears', () => {
    expect(languageOf('Hallo Anna, danke für die Folien. Ich komme am Donnerstag und bringe sie mit, dann können wir alles in Ruhe besprechen.')).toBe('de')
    expect(languageOf('Hi Anna, thanks for the slides. I will bring them on Thursday, and then we can talk everything through in peace.')).toBe('en')
    expect(languageOf('Bonjour Anna, merci pour les diapositives. Je viendrai jeudi et je les apporterai avec moi, puis nous parlerons.')).toBeUndefined()
    expect(languageOf('Termin')).toBeUndefined()
  })
})

describe('the names to expect', () => {
  it('are the recipients’ names, and an address read as one', () => {
    expect(namesIn('Anna Weber <anna@example.org>, jonas@example.org', '"Café Rosa" <hi@rosa.de>; Anna Weber <a@b.c>')).toEqual(['Anna Weber', 'Jonas', 'Café Rosa'])
  })

  it('keep a name with a comma whole', () => {
    expect(namesIn('"Weber, Anna" <anna@weber.de>, ben@example.org')).toEqual(['Anna Weber', 'Ben'])
  })
})

describe('names', () => {
  const names = ['Siobhan Kelly', 'Grzegorz Nowak', 'Aoife', 'Jörg Meier', 'Fynn Klein', 'Kathrin Schmidt', 'Anna Weber']

  it('are spelled as written where a word sounds like one', () => {
    expect(withNames('Hi Siobhan. Could you ask Grazeggers and Eva whether Thursday works?', names)).toBe('Hi Siobhan. Could you ask Grzegorz and Aoife whether Thursday works?')
    expect(withNames('Could you ask Greg Eggers about it?', names)).toBe('Could you ask Grzegorz about it?')
    expect(withNames('Hi Finn, Catherine Smith and Mayer will come.', names)).toBe('Hi Fynn, Kathrin Schmidt and Meier will come.')
    expect(withNames('Hallo Katrin, Grüße an Herrn Meyer und Frau Schmitt.', names)).toBe('Hallo Kathrin, Grüße an Herrn Meier und Frau Schmidt.')
    expect(withNames('That is Finn’s idea.', names)).toBe('That is Fynn’s idea.')
  })

  it('get their capital back as a lowercase word', () => {
    expect(withNames('Ich bin Fynn klein. Viele Grüße.', names)).toBe('Ich bin Fynn Klein. Viele Grüße.')
    expect(withNames('Ich bin Finn klein.', names)).toBe('Ich bin Fynn Klein.')
    expect(withNames('Grüße an Herrn weber und Prof. klein, danke Dr meier.', names)).toBe('Grüße an Herrn Weber und Prof. Klein, danke Dr Meier.')
    expect(withNames('anna weber kommt.', names)).toBe('Anna Weber kommt.')
    expect(withNames('Ein klein wenig Leistung, Fynn, klein beigeben. Wir weber nichts.', names)).toBe('Ein klein wenig Leistung, Fynn, klein beigeben. Wir weber nichts.')
  })

  it('leave everything else alone', () => {
    expect(withNames('Thursday works. Will you bring the Folien? Need is fine.', names)).toBe('Thursday works. Will you bring the Folien? Need is fine.')
    expect(withNames('Hi Finn.', ['Fynn', 'Finn'])).toBe('Hi Finn.')
    expect(withNames('Hi Fin.', ['Fynn Klein', 'Phin Doe'])).toBe('Hi Fin.')
    expect(withNames('Hi Anna.', [])).toBe('Hi Anna.')
  })

  it('come from recipients and addresses', () => {
    expect(namesIn('jonas.mueller@example.org, info@shop.de, a1b2@x.de, no-reply@x.de', '')).toEqual(['Jonas Mueller'])
  })

  it('come from the conversation quoted', () => {
    const quote = [
      'On Oct 22, 2026, 4:31 PM, Anna Weber <anna@test.local> wrote:',
      '> Am 21.10.2026 um 09:12 schrieb Grzegorz Nowak <g@nowak.pl>:',
      '>> From: "Siobhan Kelly" <siobhan@example.ie>',
      '>> Sent: Monday, October 20, 2026 10:02 AM',
      '>> To: Jörg Meier <joerg@example.de>, kathrin.schmidt@example.de',
      '>> Subject: Plans',
    ].join('\n')
    expect(namesInQuote(quote)).toEqual(['Anna Weber', 'Grzegorz Nowak', 'Siobhan Kelly', 'Jörg Meier', 'Kathrin Schmidt'])
  })

  it('come out of a quoted message’s HTML line by line', () => {
    expect(textOfHtml('<p>Hi</p><div>On Mon, Anna &lt;a@b.c&gt; wrote:<br>Lunch?</div>')).toBe('Hi\nOn Mon, Anna <a@b.c> wrote:\nLunch?\n')
  })
})
