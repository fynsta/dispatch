const MOST_PLACES_PER_CELL = 10

export function gridOf(table: Element): Element[][] | null {
  if (table.querySelector('table') || table.getAttribute('role') === 'presentation') return null
  const rows = [...table.querySelectorAll('tr')]
  const grid: Element[][] = rows.map(() => [])
  const blank = (tag: string) => table.ownerDocument.createElement(tag)
  const cells = rows.map((row) => [...row.querySelectorAll('td, th')])
  const fullest = cells.reduce((most, row) => Math.max(most, row.length), 0)
  const mostPlaces = cells.flat().length * MOST_PLACES_PER_CELL
  let width = 0
  let filled = 0
  for (const [y, row] of cells.entries()) {
    let x = 0
    for (const cell of row) {
      while (grid[y][x]) x++
      const covered = grid.slice(y, y + spanOf(cell, 'rowspan'))
      const across = Math.min(spanOf(cell, 'colspan'), fullest)
      filled += covered.length * across
      if (filled > mostPlaces) return null
      for (const line of covered) for (let i = 0; i < across; i++) line[x + i] ??= blank(cell.tagName)
      grid[y][x] = cell
      width = Math.max(width, x + 1)
    }
  }
  return width > 1 && rows.length * width <= mostPlaces ? grid.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? blank('td'))) : null
}

const spanOf = (cell: Element, name: 'rowspan' | 'colspan') => Math.max(1, Number.parseInt(cell.getAttribute(name) ?? '') || 1)

export function asLine(part: Element) {
  const line = part.ownerDocument.createElement('div')
  for (const name of ['class', 'style']) if (part.hasAttribute(name)) line.setAttribute(name, part.getAttribute(name)!)
  line.append(...part.childNodes)
  return line
}

const isHeaderCell = (cell: Element) => cell.tagName.toUpperCase() === 'TH'

export const hasHeader = ([first]: Element[][]) => first.some(isHeaderCell) && first.every((cell) => isHeaderCell(cell) || !cell.textContent?.trim())
