import { BARE_ADDRESS } from '../../../server/mail/markdown.ts'

const ADDRESS = new RegExp(`(${BARE_ADDRESS})`, 'g')

/** Turns URLs written as plain text in HTML mail into links, except inside links, form fields, scripts and styles. */
export function linkText(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (/https?:\/\//.test(node.nodeValue!) && !node.parentElement?.closest('a, button, textarea, select, script, style, title, [contenteditable]')) texts.push(node as Text)
  for (const node of texts) {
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

/** Splits text into strings and `<a>` elements for each URL; the links open in the browser. */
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
