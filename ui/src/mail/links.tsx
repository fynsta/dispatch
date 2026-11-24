import { linkableTexts, URL_PATTERN } from '../../../server/text/links.ts'

const ADDRESS = new RegExp(`(${URL_PATTERN})`, 'g')

export function linkText(doc: Document) {
  for (const node of linkableTexts(doc)) {
    const parts = node.nodeValue!.split(ADDRESS)
    node.replaceWith(
      ...parts.map((part, i) => {
        if (!(i % 2)) return part
        const link = doc.createElement('a')
        link.href = part
        link.textContent = part
        return link
      }),
    )
  }
}

export function linkify(text: string) {
  return text.split(ADDRESS).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  )
}
