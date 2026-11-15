import { describe, expect, it } from 'vitest'
import { originalAt, piecesIn, showTranslations } from './inPlace'

const bodyOf = (html: string) => new DOMParser().parseFromString(html, 'text/html').body

describe('piecesIn', () => {
  it('takes a paragraph with its formatting as one piece, and a link in it as a piece of its own', () => {
    const body = bodyOf('<p>Bitte <b>bis Freitag</b> <a href="https://x.test">hier</a> zahlen.</p><div>Danke</div>')
    expect(piecesIn(body).map((piece) => piece.text)).toEqual(['Bitte bis Freitag ', 'hier', ' zahlen.', 'Danke'])
  })

  it('keeps a paragraph’s line breaks, and puts the translated lines back between them', () => {
    const body = bodyOf('<p>Viele Grüße<br>Anna</p>')
    const [piece] = piecesIn(body)
    expect(piece.text).toBe('Viele Grüße\nAnna')
    piece.show('Kind regards\nAnna')
    expect(body.innerHTML).toBe('<p>Kind regards<br>Anna</p>')
  })

  it('shows a translation in place of the text, keeping the layout and links, and puts the original back', () => {
    const html = '<table><tbody><tr><td>Bitte <a href="https://x.test">hier</a> zahlen.</td></tr></tbody></table>'
    const body = bodyOf(html)
    const pieces = piecesIn(body)
    pieces.forEach((piece, i) => piece.show(['Please pay', 'here', 'now.'][i]))
    expect(body.innerHTML).toBe('<table><tbody><tr><td>Please pay <a href="https://x.test">here</a> now.</td></tr></tbody></table>')
    pieces.forEach((piece) => piece.restore())
    expect(body.innerHTML).toBe(html)
  })

  it('keeps the space around a piece, which the translation leaves out', () => {
    const body = bodyOf('<p>Hallo <a href="https://x.test">Anna</a></p>')
    piecesIn(body)[0].show('Hello')
    expect(body.textContent).toBe('Hello Anna')
  })

  it('shows the translations that have arrived, marks the blocks still waiting, and gives each block’s original', () => {
    const body = bodyOf('<p>Bitte <a href="https://x.test">hier</a> zahlen.</p><p>Danke</p>')
    const pieces = piecesIn(body)
    showTranslations(pieces, [undefined, undefined, undefined, 'Thanks'])
    expect(body.innerHTML).toBe('<p data-dispatch-pending="">Bitte <a href="https://x.test">hier</a> zahlen.</p><p>Thanks</p>')
    expect(originalAt(pieces, body.querySelector('a')!)).toBe('Bitte hier zahlen.')
    expect(originalAt(pieces, body.lastElementChild!)).toBe('Danke')
    showTranslations(pieces, undefined)
    expect(body.innerHTML).toBe('<p>Bitte <a href="https://x.test">hier</a> zahlen.</p><p>Danke</p>')
  })

  it('leaves out blank text, styles and scripts', () => {
    expect(piecesIn(bodyOf('<style>p{}</style><p> </p><p>Ja</p>')).map((piece) => piece.text)).toEqual(['Ja'])
  })
})
