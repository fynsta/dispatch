export function gridOf(table: Element): Element[][] | null {
  if (table.querySelector('table') || table.getAttribute('role') === 'presentation') return null
  const rows = [...table.querySelectorAll('tr')]
  const grid: Element[][] = rows.map(() => [])
  const blank = (tag: string) => table.ownerDocument.createElement(tag)
  let width = 0
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of row.querySelectorAll('td, th')) {
      while (grid[y][x]) x++
      const covered = grid.slice(y, y + spanOf(cell, 'rowspan'))
      const across = spanOf(cell, 'colspan')
      for (const line of covered) for (let i = 0; i < across; i++) line[x + i] ??= blank(cell.tagName)
      grid[y][x] = cell
      width = Math.max(width, x + 1)
    }
  })
  return width > 1 ? grid.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? blank('td'))) : null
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
