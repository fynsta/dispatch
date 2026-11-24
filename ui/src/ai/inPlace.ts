const BLOCKS = 'address, article, aside, blockquote, body, center, dd, div, dl, dt, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, table, tbody, td, tfoot, th, thead, tr, ul'
const HOLDS = `a, button, ${BLOCKS}`
const UNREAD = 'script, style, noscript, title, template'

export type Piece = {
  text: string
  show: (translation: string) => void
  restore: () => void
  holder: Element
}

const spaced = (original: string, line: string) => original.match(/^\s*/)![0] + line.trim() + original.match(/\s*$/)![0]

function pieceOf(holder: Element, lines: Text[][]): Piece {
  const originals = lines.map((line) => line.map((node) => node.data))
  const texts = originals.map((line) => line.join(''))
  const put = (line: Text[], text: string) => line.forEach((node, i) => (node.data = i ? '' : text))
  return {
    text: texts.join('\n'),
    holder,
    show(translation) {
      const translated = translation.split('\n')
      if (translated.length === lines.length) lines.forEach((line, i) => put(line, spaced(texts[i], translated[i])))
      else {
        const first = lines.findIndex((line) => line.length)
        lines.forEach((line, i) => put(line, i === first ? spaced(texts.join(' '), translated.join(' ')) : ''))
      }
    },
    restore: () => lines.forEach((line, i) => line.forEach((node, j) => (node.data = originals[i][j]))),
  }
}

export function piecesIn(root: Element): Piece[] {
  const runs: { holder: Element; lines: Text[][] }[] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.nodeType === Node.TEXT_NODE ? node.parentElement! : (node as Element)
    if (parent.closest(UNREAD)) continue
    const holder = parent.closest(HOLDS) ?? root
    const run = runs.at(-1)
    if (node.nodeType === Node.ELEMENT_NODE) {
      if ((node as Element).tagName === 'BR' && run?.holder === holder) run.lines.push([])
      continue
    }
    if (run?.holder === holder) run.lines.at(-1)!.push(node as Text)
    else runs.push({ holder, lines: [[node as Text]] })
  }
  return runs.map(({ holder, lines }) => pieceOf(holder, lines)).filter((piece) => piece.text.trim())
}

const blockOf = (piece: Piece) => piece.holder.closest(BLOCKS) ?? piece.holder

export function showTranslations(pieces: Piece[], translations?: (string | undefined)[]) {
  const waiting = new Set<Element>()
  pieces.forEach((piece, i) => {
    const translation = translations?.[i]
    if (translation !== undefined) return piece.show(translation)
    piece.restore()
    if (translations) waiting.add(blockOf(piece))
  })
  for (const piece of pieces) blockOf(piece).toggleAttribute('data-dispatch-pending', waiting.has(blockOf(piece)))
}

export function originalAt(pieces: Piece[], element: Element) {
  const block = element.closest(BLOCKS)
  const here = pieces.filter((piece) => blockOf(piece) === block)
  return here.length ? here.map((piece) => piece.text).join('') : null
}
